//! `onebigscreen`: starts the server and shows how to join.

use onebigscreen::{Config, app};
use qrcode::QrCode;
use qrcode::render::unicode::Dense1x2;
use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::path::PathBuf;
use std::process::{Command, ExitCode, Stdio};
use std::{env, io};
use tokio::net::TcpListener;

const HELP: &str = "\
Turns every phone, tablet and laptop in the room into one big screen.

Usage: onebigscreen [options]

  --port <number>       Port to listen on [default: $PORT, or the first free one from 4321]
  --public              For servers on the internet: every visitor gets a wall of their own
  --max-upload <MB>     Largest photo or video [default: 1024, or 50 with --public]
  --web <directory>     Serve the web app from a directory, for development
  --no-open             Do not open a browser
  --help                Show this help
";

struct Options {
    port: Option<u16>,
    public: bool,
    max_upload: Option<u64>,
    web_dir: Option<PathBuf>,
    open: bool,
}

impl Options {
    fn parse(mut args: impl Iterator<Item = String>) -> Result<Self, String> {
        let port = env::var("PORT").ok().and_then(|port| port.parse().ok());
        let mut options =
            Self { port, public: false, max_upload: None, web_dir: None, open: port.is_none() };
        while let Some(arg) = args.next() {
            let mut value = || args.next().ok_or(format!("{arg} needs a value"));
            let number = |text: String| text.parse().map_err(|_| format!("{text} is not a number"));
            match arg.as_str() {
                "--port" => {
                    let port = value()?;
                    options.port = Some(port.parse().map_err(|_| format!("{port} is not a port"))?);
                }
                "--public" => (options.public, options.open) = (true, false),
                "--max-upload" => options.max_upload = Some(number(value()?)?),
                "--web" => options.web_dir = Some(value()?.into()),
                "--no-open" => options.open = false,
                _ => return Err(format!("Unknown option {arg}")),
            }
        }
        Ok(options)
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    if env::args().skip(1).any(|arg| arg == "--help" || arg == "-h") {
        print!("{HELP}");
        return ExitCode::SUCCESS;
    }
    let options = match Options::parse(env::args().skip(1)) {
        Ok(options) => options,
        Err(problem) => {
            eprintln!("{problem}\n\n{HELP}");
            return ExitCode::from(2);
        }
    };
    match run(options).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("OneBigScreen could not start: {error}");
            ExitCode::FAILURE
        }
    }
}

async fn run(options: Options) -> io::Result<()> {
    let listener = listen(options.port).await?;
    let port = listener.local_addr()?.port();
    let lan_url = lan_address().map(|ip| format!("http://{ip}:{port}"));
    let megabytes = options.max_upload.unwrap_or(if options.public { 50 } else { 1024 });
    let app = app(Config {
        public: options.public,
        lan_url: lan_url.clone(),
        web_dir: options.web_dir,
        max_upload: megabytes * 1024 * 1024,
    })?;

    if options.public {
        println!("OneBigScreen is running on port {port}.");
    } else {
        welcome(port, lan_url.as_deref());
    }
    if options.open {
        open_browser(&format!("http://localhost:{port}"));
    }
    // Leaving through here drops the app, and with it the uploaded files.
    tokio::select! {
        served = axum::serve(listener, app) => served,
        () = stopped() => Ok(()),
    }
}

/// Listens on the given port, or on the first free one.
async fn listen(port: Option<u16>) -> io::Result<TcpListener> {
    const FIRST: u16 = 4321;
    if let Some(port) = port {
        return TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await;
    }
    for port in FIRST..FIRST + 20 {
        match TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await {
            Err(error) if error.kind() == io::ErrorKind::AddrInUse => {}
            done => return done,
        }
    }
    TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).await
}

/// This computer's address on the local network. Connecting a UDP socket sends nothing. It only
/// makes the system choose the address it would send from.
fn lan_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    let address = socket.local_addr().ok()?.ip();
    (!address.is_loopback() && !address.is_unspecified()).then_some(address)
}

fn welcome(port: u16, lan_url: Option<&str>) {
    println!("\n  OneBigScreen is running.\n");
    match lan_url.and_then(|url| Some((url, QrCode::new(url).ok()?))) {
        Some((url, code)) => {
            let picture = code.render::<Dense1x2>().build();
            println!("  1. Connect every phone, tablet and laptop to the same Wi-Fi.");
            println!("  2. Scan this code with them, or open {url}\n");
            picture.lines().for_each(|line| println!("  {line}"));
        }
        None => println!("  Not on a network. Open http://localhost:{port} on this computer."),
    }
    println!("\n  Try it without any phones: http://localhost:{port}/table");
    println!("  Press Ctrl+C to stop.\n");
}

fn open_browser(url: &str) {
    let mut command = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(target_os = "windows") {
        Command::new("explorer")
    } else {
        Command::new("xdg-open")
    };
    // Not worth an error: the address is on the screen anyway.
    let _ = command.arg(url).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}

/// Waits for Ctrl+C, or for the signal with which hosting services stop a program.
async fn stopped() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut terminate) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = terminate.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}
