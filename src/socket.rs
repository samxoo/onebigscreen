//! One client's WebSocket.

use crate::clock::Clock;
use crate::room::Room;
use axum::extract::ws::{Message, WebSocket};
use onebigscreen_room::ClientMessage;
use serde_json::json;
use std::time::Duration;
use tokio::time::{Instant, sleep_until, timeout};

/// Devices give a sign of life every few seconds. One that is silent for this long is gone.
const PATIENCE: Duration = Duration::from_secs(20);

enum Heard {
    /// `ping`, which only means that the device is still there.
    SignOfLife,
    Message(ClientMessage),
}

/// Connects a socket to a room until either side goes away.
pub async fn serve(mut socket: WebSocket, room: Room, clock: Clock) {
    let Ok(Some(Heard::Message(ClientMessage::Hello(hello)))) =
        timeout(PATIENCE, receive(&mut socket)).await
    else {
        return;
    };
    let Some((seat, mut inbox)) = room.join(hello).await else { return };
    let mut heard_at = Instant::now();
    loop {
        let outgoing = tokio::select! {
            heard = receive(&mut socket) => {
                heard_at = Instant::now();
                match heard {
                    Some(Heard::SignOfLife) => Message::Text("pong".into()),
                    // Answered right here: any detour would make clocks less accurate.
                    Some(Heard::Message(ClientMessage::Ping { sent })) => {
                        let pong = json!({ "t": "pong", "sent": sent, "at": clock.now() });
                        Message::Text(pong.to_string().into())
                    }
                    Some(Heard::Message(message)) => {
                        room.say(seat, message).await;
                        continue;
                    }
                    None => break,
                }
            }
            message = inbox.recv() => match message {
                Some(message) => message,
                None => break, // The room hung up.
            },
            () = sleep_until(heard_at + PATIENCE) => break,
        };
        if socket.send(outgoing).await.is_err() {
            break;
        }
    }
    room.leave(seat).await;
}

/// The next message that makes sense, or `None` once the connection is over.
async fn receive(socket: &mut WebSocket) -> Option<Heard> {
    loop {
        let Message::Text(text) = socket.recv().await?.ok()? else { continue };
        if text == "ping" {
            return Some(Heard::SignOfLife);
        }
        if let Ok(message) = serde_json::from_str(&text) {
            return Some(Heard::Message(message));
        }
    }
}
