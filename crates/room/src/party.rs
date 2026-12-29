use crate::protocol::{ClientMessage, Hello, Scene, ServerMessage};
use crate::wall::{MAX_SCREENS, Wall};
use onebigscreen_vision::tag::CODES;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Taps show up this much later, so that they reach every screen first.
const TAP_DELAY_MS: f64 = 80.0;
/// Remotes that can be in a room at the same time.
const MAX_REMOTES: usize = 32;

/// Everyone in a room and everything they see.
///
/// All methods take the current time in milliseconds and add what has to be sent to `out`.
#[derive(Debug, Serialize, Deserialize)]
pub struct Party {
    wall: Wall,
    /// The session with which each device is here.
    guests: BTreeMap<u32, u64>,
    sessions: u64,
    #[serde(skip)]
    changed: bool,
}

/// Proof of having joined. The session tells a device apart from an earlier connection of the
/// same device that has not noticed yet that it is dead.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seat {
    pub id: u32,
    pub session: u64,
}

/// A message on its way out.
#[derive(Debug, Serialize)]
pub struct Outgoing {
    pub to: Recipient,
    pub text: String,
}

/// Written as nothing or as an id.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum Recipient {
    Everyone,
    Only(u32),
}

impl Party {
    pub fn new(now: f64) -> Self {
        Self { wall: Wall::new(now), guests: BTreeMap::new(), sessions: 0, changed: true }
    }

    /// Lets a device in, or returns `None` if there is no space.
    pub fn join(&mut self, hello: Hello, out: &mut Vec<Outgoing>) -> Option<Seat> {
        self.sessions += 1;
        let (id, tags) = match hello {
            Hello::Screen { key, w, h, name } => {
                let id = self.wall.join(key, &name, w, h)?;
                let first = id as usize * 2;
                (id, &CODES[first..first + 2])
            }
            Hello::Remote => {
                if self.guests.range(MAX_SCREENS..).count() >= MAX_REMOTES {
                    return None;
                }
                // Remotes have no tags, and ids that no screen can have.
                (MAX_SCREENS + self.sessions as u32, &CODES[..0])
            }
        };
        self.guests.insert(id, self.sessions);
        send(out, Recipient::Only(id), &ServerMessage::Welcome { id, tags });
        self.announce(out);
        Some(Seat { id, session: self.sessions })
    }

    /// Says goodbye to a connection. If the same device is already back on a new one, that one
    /// stays.
    pub fn leave(&mut self, seat: Seat, now: f64, out: &mut Vec<Outgoing>) {
        if self.guests.get(&seat.id) == Some(&seat.session) {
            self.guests.remove(&seat.id);
            self.wall.leave(seat.id, now);
            self.wall.stop_share(seat.id, now);
            self.announce(out);
        }
    }

    /// Takes in what a device says.
    pub fn hear(&mut self, id: u32, message: ClientMessage, now: f64, out: &mut Vec<Outgoing>) {
        match message {
            ClientMessage::Size { w, h } => self.wall.resize(id, w, h),
            ClientMessage::Photo => self.wall.ask_for_photo(),
            ClientMessage::Layout { width, screens } => self.wall.place(width, &screens),
            ClientMessage::Show { mut scene } => {
                if let Scene::Share { from } = &mut scene {
                    *from = id;
                }
                self.wall.show(scene, now);
            }
            ClientMessage::Ready { since } => self.wall.ready(id, since, now),
            ClientMessage::Fit { fill } => self.wall.fit(fill),
            ClientMessage::Tap { x, y } => {
                let tap = ServerMessage::Tap { x, y, at: now + TAP_DELAY_MS };
                return send(out, Recipient::Everyone, &tap);
            }
            ClientMessage::Signal { to, data } => {
                let signal = ServerMessage::Signal { from: id, data };
                return send(out, Recipient::Only(to), &signal);
            }
            ClientMessage::Ping { sent } => {
                let pong = ServerMessage::Pong { sent, at: now };
                return send(out, Recipient::Only(id), &pong);
            }
            ClientMessage::Hello(_) => return, // Only counts as the first message.
        }
        self.announce(out);
    }

    /// Whether nobody is here.
    pub fn is_empty(&self) -> bool {
        self.guests.is_empty()
    }

    /// Whether anything has changed since the last call, for those who save parties.
    pub fn take_changed(&mut self) -> bool {
        std::mem::take(&mut self.changed)
    }

    fn announce(&mut self, out: &mut Vec<Outgoing>) {
        self.changed = true;
        send(out, Recipient::Everyone, &ServerMessage::Room(self.wall.view()));
    }
}

fn send(out: &mut Vec<Outgoing>, to: Recipient, message: &ServerMessage) {
    let text = serde_json::to_string(message).expect("messages are plain data");
    out.push(Outgoing { to, text });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(key: &str) -> Hello {
        Hello::Screen { key: key.into(), w: 390.0, h: 844.0, name: "Phone".into() }
    }

    #[test]
    fn a_new_connection_outlives_the_old_one() {
        let (mut party, mut out) = (Party::new(0.0), Vec::new());
        let old = party.join(screen("a"), &mut out).unwrap();
        let new = party.join(screen("a"), &mut out).unwrap();
        assert_eq!(old.id, new.id);
        out.clear();
        party.leave(old, 1.0, &mut out);
        assert!(out.is_empty() && !party.is_empty());
        party.leave(new, 2.0, &mut out);
        assert!(party.is_empty());
    }

    #[test]
    fn only_changes_need_saving() {
        let (mut party, mut out) = (Party::new(0.0), Vec::new());
        let seat = party.join(screen("a"), &mut out).unwrap();
        assert!(party.take_changed());
        party.hear(seat.id, ClientMessage::Tap { x: 1.0, y: 2.0 }, 0.0, &mut out);
        assert!(!party.take_changed());
        party.hear(seat.id, ClientMessage::Photo, 0.0, &mut out);
        assert!(party.take_changed());
    }

    #[test]
    fn a_saved_party_goes_on_where_it_stopped() {
        let (mut party, mut out) = (Party::new(0.0), Vec::new());
        party.join(screen("a"), &mut out).unwrap();
        let saved = serde_json::to_string(&party).unwrap();
        let mut restored: Party = serde_json::from_str(&saved).unwrap();
        // The key is what a phone is recognised by, so it has to survive as well.
        assert_eq!(restored.join(screen("a"), &mut out).unwrap(), Seat { id: 0, session: 2 });
    }

    #[test]
    fn keys_stay_secret() {
        let (mut party, mut out) = (Party::new(0.0), Vec::new());
        party.join(screen("very-secret"), &mut out).unwrap();
        assert!(out.iter().all(|message| !message.text.contains("secret")));
    }

    #[test]
    fn remotes_are_limited() {
        let (mut party, mut out) = (Party::new(0.0), Vec::new());
        let seats: Vec<_> =
            (0..MAX_REMOTES).map(|_| party.join(Hello::Remote, &mut out).unwrap()).collect();
        assert!(party.join(Hello::Remote, &mut out).is_none());
        party.leave(seats[0], 0.0, &mut out);
        assert!(party.join(Hello::Remote, &mut out).is_some());
    }
}
