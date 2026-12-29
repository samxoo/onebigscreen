//! The server behind OneBigScreen.
//!
//! It does very little, on purpose. The phone that takes the photo works out where the screens
//! are, and every screen draws its own part of the picture. What is left for the server is to
//! keep everyone agreeing on who is here, what is showing, and what time it is.
//!
//! `worker/` does the same on Cloudflare. Both leave the rules of a room to `crates/room`.

mod assets;
mod clock;
mod media;
mod room;
mod socket;

use axum::body::Body;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Json, Redirect, Response};
use axum::routing::{any, get, put};
use axum::{Router, middleware};
use clock::Clock;
use media::{Media, UploadError};
use room::Rooms;
use serde_json::json;
use std::collections::HashMap;
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock};
use tower_http::services::{ServeDir, ServeFile};

/// How the server behaves.
#[derive(Clone, Debug)]
pub struct Config {
    /// Many separate walls, each behind its own link, instead of one for the whole network.
    pub public: bool,
    /// Where other devices on the network can reach this server.
    pub lan_url: Option<String>,
    /// Serves the web app from this directory instead of the binary, for development.
    pub web_dir: Option<PathBuf>,
    /// Largest upload, in bytes.
    pub max_upload: u64,
}

struct App {
    config: Config,
    clock: Clock,
    rooms: Rooms,
    media: Media,
}

type Shared = State<Arc<App>>;

/// Builds the whole server.
///
/// # Errors
/// Fails if there is no place for uploaded files.
pub fn app(config: Config) -> io::Result<Router> {
    let clock = Clock::start();
    let media = Media::new(config.max_upload)?;
    let files = config.web_dir.clone();
    let app = Arc::new(App { config, clock, rooms: Rooms::new(clock), media });
    let router = Router::new()
        .route("/", get(front_door))
        .route("/r/{room}", get(page))
        .route("/table", get(page))
        .route("/ws/{room}", any(connect))
        .route("/api/lan", get(lan))
        .route("/api/media", put(upload))
        .route("/media/{id}", get(download))
        .route("/healthz", get(|| async { "ok" }));
    let router = match files {
        Some(dir) => router.fallback_service(ServeDir::new(dir)),
        None => router.fallback(|uri: Uri, headers: HeaderMap| async move {
            assets::serve(uri.path(), &headers)
        }),
    };
    Ok(router.layer(middleware::map_response(harden)).with_state(app))
}

/// On a home network this is the wall itself. In public, everyone who comes in gets a new wall.
async fn front_door(state: Shared, uri: Uri, headers: HeaderMap) -> Response {
    /// No vowels, so no words, and nothing that is easily mistaken for something else.
    const LETTERS: &[u8] = b"bcdfghjkmnpqrstvwxz";

    if state.config.public {
        let code = random::<6>().map(|byte| char::from(LETTERS[usize::from(byte) % LETTERS.len()]));
        return Redirect::to(&format!("/r/{}?as=remote", String::from_iter(code))).into_response();
    }
    page(state, uri, headers).await
}

/// Random bytes from the operating system.
fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("every operating system has random numbers");
    bytes
}

async fn page(State(app): Shared, uri: Uri, headers: HeaderMap) -> Response {
    let file = if uri.path() == "/table" { "/table.html" } else { "/index.html" };
    match &app.config.web_dir {
        Some(dir) => match tokio::fs::read(dir.join(&file[1..])).await {
            Ok(html) => {
                ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
            }
            Err(_) => StatusCode::NOT_FOUND.into_response(),
        },
        None => assets::serve(file, &headers),
    }
}

async fn connect(
    State(app): Shared,
    Path(room): Path<String>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !same_origin(&headers) || room.len() > 32 {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(room) = app.rooms.get(&room) else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let clock = app.clock;
    upgrade.max_message_size(256 * 1024).on_upgrade(move |ws| socket::serve(ws, room, clock))
}

/// Browsers let any website open a WebSocket to a server on the home network. This keeps other
/// websites from putting things on the wall.
fn same_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN) else { return true }; // Not a browser.
    let authority = origin.to_str().ok().and_then(|origin| origin.split_once("://"));
    authority.is_some_and(|(_, authority)| {
        headers.get(header::HOST).is_some_and(|host| host.as_bytes() == authority.as_bytes())
    })
}

/// Tells a page that was opened as `localhost` which link to show to others.
async fn lan(State(app): Shared) -> Response {
    let url = app.config.lan_url.as_ref().filter(|_| !app.config.public);
    Json(json!({ "url": url })).into_response()
}

async fn upload(State(app): Shared, headers: HeaderMap, body: Body) -> Response {
    let mime = headers.get(header::CONTENT_TYPE).and_then(|mime| mime.to_str().ok());
    match app.media.save(mime.unwrap_or_default(), body).await {
        Ok(id) => Json(json!({ "id": id })).into_response(),
        Err(UploadError::WrongType) => StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response(),
        Err(UploadError::TooLarge) => StatusCode::PAYLOAD_TOO_LARGE.into_response(),
        Err(UploadError::Interrupted) => StatusCode::BAD_REQUEST.into_response(),
        Err(UploadError::Disk(error)) => {
            eprintln!("Could not store an upload: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn download(State(app): Shared, Path(id): Path<String>, request: Request) -> Response {
    let Some((path, mime)) = app.media.find(&id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Handles range requests, without which Safari refuses to play a video.
    match ServeFile::new(path).try_call(request).await {
        Ok(response) => {
            let mut response = response.map(Body::new);
            let headers = response.headers_mut();
            if headers.contains_key(header::CONTENT_TYPE) {
                headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            }
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, max-age=86400, immutable"),
            );
            response
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Limits what the page may load and who may embed it. YouTube insists on the referrer: it only
/// plays for pages that say where they are.
async fn harden(mut response: Response) -> Response {
    static HEADERS: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("headers.json")).expect("a flat JSON object")
    });
    let headers = response.headers_mut();
    for (name, value) in &*HEADERS {
        headers.insert(*name, HeaderValue::from_static(value));
    }
    headers.entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-cache"));
    response
}
