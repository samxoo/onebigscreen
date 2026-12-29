//! What happens in a room, without any networking.
//!
//! A room is a group of devices that share a wall. [`Party`] takes in what they say and answers
//! with what to send to whom. It neither waits nor looks at a clock, so the same code runs in the
//! server of this repository and, as WebAssembly, on Cloudflare.
#![forbid(unsafe_code)]

mod party;
mod protocol;
mod wall;

pub use party::{Outgoing, Party, Recipient, Seat};
pub use protocol::{ClientMessage, Hello, Placed, Playback, Scene};
