//! Talks to the server the way browsers do.

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use futures_util::{SinkExt, StreamExt};
use http_body_util::BodyExt;
use onebigscreen::{Config, app};
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};
use tower::ServiceExt;

const IDENTITY: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

fn router(public: bool) -> Router {
    let lan_url = Some("http://192.168.1.5:4321".to_owned());
    app(Config { public, lan_url, web_dir: None, max_upload: 1000 }).unwrap()
}

async fn start() -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router(false)).await });
    address
}

struct Client {
    socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
    id: u64,
    welcome: Value,
}

impl Client {
    async fn join(server: SocketAddr, hello: Value) -> Self {
        let (socket, _) = connect_async(format!("ws://{server}/ws/home")).await.unwrap();
        let mut client = Self { socket, id: 0, welcome: Value::Null };
        client.say(hello).await;
        client.welcome = client.hear("welcome", |_| true).await;
        client.id = client.welcome["id"].as_u64().unwrap();
        client
    }

    async fn screen(server: SocketAddr, key: &str) -> Self {
        let hello = json!({ "t": "hello", "role": "screen", "key": key, "w": 390, "h": 844 });
        Self::join(server, hello).await
    }

    async fn remote(server: SocketAddr) -> Self {
        Self::join(server, json!({ "t": "hello", "role": "remote" })).await
    }

    async fn say(&mut self, message: Value) {
        self.socket.send(Message::text(message.to_string())).await.unwrap();
    }

    /// Waits for a message of this kind that also passes the test.
    async fn hear(&mut self, kind: &str, wanted: impl Fn(&Value) -> bool) -> Value {
        let search = async {
            loop {
                let message = self.socket.next().await.expect("still connected").unwrap();
                let Message::Text(text) = message else { continue };
                let message: Value = serde_json::from_str(&text).unwrap();
                if message["t"] == kind && wanted(&message) {
                    return message;
                }
            }
        };
        timeout(Duration::from_secs(3), search).await.unwrap_or_else(|_| panic!("no {kind}"))
    }
}

fn online(room: &Value) -> usize {
    room["screens"].as_array().unwrap().iter().filter(|s| s["online"] == true).count()
}

#[tokio::test]
async fn a_party_from_joining_to_showing() {
    let server = start().await;
    let mut remote = Client::remote(server).await;
    let mut first = Client::screen(server, "a").await;
    let second = Client::screen(server, "b").await;
    assert_eq!((first.id, second.id), (0, 1));
    assert_eq!(first.welcome["tags"].as_array().unwrap().len(), 2);
    assert_ne!(first.welcome["tags"], second.welcome["tags"]);

    let room = remote.hear("room", |room| online(room) == 2).await;
    assert_eq!(room["phase"], "photo");

    let screens = json!([{ "id": 0, "map": IDENTITY }]);
    remote.say(json!({ "t": "layout", "width": 1500, "screens": screens })).await;
    let room = first.hear("room", |room| room["phase"] == "show").await;
    assert_eq!(room["screens"][0]["map"], json!(IDENTITY));
    assert_eq!(room["screens"][1]["map"], Value::Null, "it was not in the photo");

    let video =
        json!({ "kind": "youtube", "video": "aqz-KE-bpKQ", "position": 3, "playing": true });
    remote.say(json!({ "t": "show", "scene": video })).await;
    let room = first.hear("room", |room| room["scene"]["kind"] == "youtube").await;
    assert_eq!((&room["scene"]["position"], &room["loading"]), (&json!(3.0), &json!(true)));

    // The only screen on the wall has the video, so there is nothing left to wait for.
    first.say(json!({ "t": "ready", "since": room["since"] })).await;
    let started = remote.hear("room", |room| room["loading"] == false).await;
    assert!(started["since"].as_f64() < room["since"].as_f64());

    remote.say(json!({ "t": "tap", "x": 10, "y": 20 })).await;
    assert_eq!(first.hear("tap", |_| true).await["x"], 10.0);

    remote.say(json!({ "t": "photo" })).await;
    first.hear("room", |room| room["phase"] == "photo").await;
}

#[tokio::test]
async fn a_phone_that_reconnects_takes_its_old_place() {
    let server = start().await;
    let mut remote = Client::remote(server).await;
    let first = Client::screen(server, "a").await;
    let screens = json!([{ "id": first.id, "map": IDENTITY }]);
    remote.say(json!({ "t": "layout", "width": 1500, "screens": screens })).await;
    remote.hear("room", |room| room["phase"] == "show").await;

    // The new connection arrives while the old one still looks alive.
    let mut again = Client::screen(server, "a").await;
    assert_eq!(again.id, first.id);
    drop(first);
    again.say(json!({ "t": "tap", "x": 1, "y": 1 })).await;
    again.hear("tap", |_| true).await;
    let room = remote.hear("room", |room| online(room) == 1).await;
    assert_eq!(room["screens"][0]["map"], json!(IDENTITY));
}

#[tokio::test]
async fn the_clock_answers_at_once_and_moves_forward() {
    let mut client = Client::remote(start().await).await;
    let mut before = 0.0;
    for sent in 0..5 {
        client.say(json!({ "t": "ping", "sent": sent })).await;
        let pong = client.hear("pong", |pong| pong["sent"] == f64::from(sent)).await;
        let at = pong["at"].as_f64().unwrap();
        assert!(at > before);
        before = at;
    }
}

#[tokio::test]
async fn sharing_a_screen_connects_devices_and_ends_with_the_sharer() {
    let server = start().await;
    let mut screen = Client::screen(server, "a").await;
    let mut sharer = Client::remote(server).await;
    sharer.say(json!({ "t": "show", "scene": { "kind": "share" } })).await;
    let room = screen.hear("room", |room| room["scene"]["kind"] == "share").await;
    assert_eq!(room["scene"]["from"], sharer.id);

    sharer.say(json!({ "t": "signal", "to": screen.id, "data": { "sdp": "offer" } })).await;
    let signal = screen.hear("signal", |_| true).await;
    assert_eq!((&signal["from"], &signal["data"]["sdp"]), (&json!(sharer.id), &json!("offer")));

    drop(sharer);
    screen.hear("room", |room| room["scene"]["kind"] == "aquarium").await;
}

#[tokio::test]
async fn other_websites_cannot_connect() {
    let server = start().await;
    let connect = |origin: String| async move {
        let mut request = format!("ws://{server}/ws/home").into_client_request().unwrap();
        request.headers_mut().insert(header::ORIGIN, origin.parse().unwrap());
        connect_async(request).await
    };
    assert!(connect(format!("http://{server}")).await.is_ok());
    let Err(Error::Http(refusal)) = connect("https://evil.example".to_owned()).await else {
        panic!("a foreign website got in");
    };
    assert_eq!(refusal.status(), StatusCode::FORBIDDEN);
}

async fn fetch(app: &Router, request: Request<Body>) -> (StatusCode, header::HeaderMap, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    (status, headers, response.into_body().collect().await.unwrap().to_bytes().to_vec())
}

fn put(mime: &str, bytes: usize) -> Request<Body> {
    let request = Request::put("/api/media").header(header::CONTENT_TYPE, mime);
    request.body(Body::from(vec![7_u8; bytes])).unwrap()
}

#[tokio::test]
async fn uploads_come_back_whole_and_in_parts() {
    let app = router(false);
    let (status, _, body) = fetch(&app, put("video/mp4", 600)).await;
    assert_eq!(status, StatusCode::OK);
    let id = serde_json::from_slice::<Value>(&body).unwrap()["id"].as_str().unwrap().to_owned();
    let get = || Request::get(format!("/media/{id}"));

    let (_, headers, body) = fetch(&app, get().body(Body::empty()).unwrap()).await;
    assert_eq!((&headers[header::CONTENT_TYPE], body.len()), (&"video/mp4".parse().unwrap(), 600));

    let part = get().header(header::RANGE, "bytes=100-199").body(Body::empty()).unwrap();
    let (status, headers, body) = fetch(&app, part).await;
    assert_eq!((status, body.len()), (StatusCode::PARTIAL_CONTENT, 100));
    assert_eq!(headers[header::CONTENT_RANGE], "bytes 100-199/600");
}

#[tokio::test]
async fn uploads_are_limited() {
    let app = router(false);
    assert_eq!(fetch(&app, put("video/mp4", 1001)).await.0, StatusCode::PAYLOAD_TOO_LARGE);
    for mime in ["text/html", "image/svg+xml", ""] {
        assert_eq!(fetch(&app, put(mime, 10)).await.0, StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let missing = Request::get("/media/..%2f..%2fetc%2fpasswd").body(Body::empty()).unwrap();
    assert_eq!(fetch(&app, missing).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn pages_are_cached_and_locked_down() {
    let app = router(false);
    let (status, headers, _) = fetch(&app, Request::get("/").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(headers.contains_key(header::CONTENT_SECURITY_POLICY));
    let again = Request::get("/").header(header::IF_NONE_MATCH, &headers[header::ETAG]);
    let (status, _, body) = fetch(&app, again.body(Body::empty()).unwrap()).await;
    assert_eq!((status, body.len()), (StatusCode::NOT_MODIFIED, 0));

    let (_, headers, _) =
        fetch(&app, Request::get("/vision.wasm").body(Body::empty()).unwrap()).await;
    assert_eq!(headers[header::CONTENT_TYPE], "application/wasm");
}

#[tokio::test]
async fn a_public_server_gives_everyone_a_wall_of_their_own() {
    let app = router(true);
    let door = || Request::get("/").body(Body::empty()).unwrap();
    let (status, first, _) = fetch(&app, door()).await;
    let (_, second, _) = fetch(&app, door()).await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    assert_ne!(first[header::LOCATION], second[header::LOCATION]);
    let (_, _, lan) = fetch(&app, Request::get("/api/lan").body(Body::empty()).unwrap()).await;
    assert_eq!(serde_json::from_slice::<Value>(&lan).unwrap()["url"], Value::Null);
}
