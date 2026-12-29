//! Runs the rooms of [`onebigscreen_room`], one task each.
//!
//! A room handles one command at a time and never waits for a device, so a slow phone cannot hold
//! up the others.

use crate::clock::Clock;
use axum::extract::ws::Message;
use onebigscreen_room::{ClientMessage, Hello, Outgoing, Party, Recipient, Seat};
use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio::time::timeout;

/// How long an empty room remembers its wall.
const EMPTY_ROOM: Duration = Duration::from_secs(30 * 60);
const MAX_ROOMS: usize = 10_000;
/// Messages that may wait for one device.
const OUTBOX: usize = 64;

/// All rooms, by name.
pub struct Rooms {
    clock: Clock,
    open: Mutex<HashMap<String, Room>>,
}

impl Rooms {
    pub fn new(clock: Clock) -> Self {
        Self { clock, open: Mutex::default() }
    }

    /// Finds a room or opens it. Returns `None` if there are too many already.
    pub fn get(&self, name: &str) -> Option<Room> {
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(room) = open.get(name).filter(|room| !room.0.is_closed()) {
            return Some(room.clone());
        }
        open.retain(|_, room| !room.0.is_closed());
        if open.len() >= MAX_ROOMS {
            return None;
        }
        let (commands, inbox) = mpsc::channel(256);
        tokio::spawn(run(self.clock, inbox));
        let room = Room(commands);
        open.insert(name.to_owned(), room.clone());
        Some(room)
    }
}

/// A connection to one room.
#[derive(Clone)]
pub struct Room(mpsc::Sender<Command>);

enum Command {
    Join { hello: Hello, outbox: mpsc::Sender<Message>, seat: oneshot::Sender<Seat> },
    Say { id: u32, message: ClientMessage },
    Leave(Seat),
}

impl Room {
    /// Joins, and returns a seat and the messages for this client. `None` if there is no space.
    pub async fn join(&self, hello: Hello) -> Option<(Seat, mpsc::Receiver<Message>)> {
        let (outbox, inbox) = mpsc::channel(OUTBOX);
        let (seat, reply) = oneshot::channel();
        self.0.send(Command::Join { hello, outbox, seat }).await.ok()?;
        Some((reply.await.ok()?, inbox))
    }

    pub async fn say(&self, seat: Seat, message: ClientMessage) {
        let _ = self.0.send(Command::Say { id: seat.id, message }).await;
    }

    pub async fn leave(&self, seat: Seat) {
        let _ = self.0.send(Command::Leave(seat)).await;
    }
}

async fn run(clock: Clock, mut commands: mpsc::Receiver<Command>) {
    let mut party = Party::new(clock.now());
    let mut outboxes: HashMap<u32, mpsc::Sender<Message>> = HashMap::new();
    let mut out = Vec::new();
    loop {
        let command = if party.is_empty() {
            timeout(EMPTY_ROOM, commands.recv()).await.unwrap_or(None)
        } else {
            commands.recv().await
        };
        match command {
            Some(Command::Join { hello, outbox, seat }) => {
                // Dropping `seat` tells the device that there was no space.
                if let Some(taken) = party.join(hello, &mut out) {
                    outboxes.insert(taken.id, outbox);
                    let _ = seat.send(taken);
                }
            }
            Some(Command::Say { id, message }) => party.hear(id, message, clock.now(), &mut out),
            Some(Command::Leave(seat)) => party.leave(seat, clock.now(), &mut out),
            None => return,
        }
        out.drain(..).for_each(|message| deliver(&mut outboxes, message));
    }
}

/// Puts a message into outboxes. A full one belongs to a device that has stopped reading. Hanging
/// up is safe: it will connect again and get the current state of the room.
fn deliver(outboxes: &mut HashMap<u32, mpsc::Sender<Message>>, Outgoing { to, text }: Outgoing) {
    let message = Message::Text(text.into());
    outboxes.retain(|id, outbox| match to {
        Recipient::Only(only) if only != *id => true,
        _ => outbox.try_send(message.clone()).is_ok(),
    });
}
