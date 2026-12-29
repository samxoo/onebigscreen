//! What clients and the server say to each other, as JSON over a WebSocket.
//!
//! `web/js/room.js` is the other side.

use crate::wall::View;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Anything a client can say.
#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum ClientMessage {
    /// Always the first message.
    Hello(Hello),
    /// Asks for the time. `sent` comes back unchanged.
    Ping { sent: f64 },
    /// The screen was turned or its window changed size.
    Size { w: f64, h: f64 },
    /// Somebody is about to take a photo, so every screen has to show its tags.
    Photo,
    /// The photo is in, and this is where the screens are.
    Layout { width: f64, screens: Vec<Placed> },
    /// Puts something on the wall.
    Show { scene: Scene },
    /// This screen has loaded the video that is to start at `since`.
    Ready { since: f64 },
    /// Whether pictures fill the wall, and lose their edges, or fit inside it.
    Fit { fill: bool },
    /// Somebody touched the wall.
    Tap { x: f64, y: f64 },
    /// Passes `data` on to another client. Used to set up WebRTC connections.
    Signal { to: u32, data: Value },
}

/// Who is connecting.
#[derive(Debug, Deserialize)]
#[serde(tag = "role", rename_all = "lowercase")]
pub enum Hello {
    /// A part of the wall. The `key` lets a phone that lost its connection take its place again.
    Screen {
        key: String,
        w: f64,
        h: f64,
        #[serde(default)]
        name: String,
    },
    /// A device that takes the photo and picks what to show.
    Remote,
}

/// Where a screen sits: a 3×3 matrix from its own pixels to the wall, row by row.
#[derive(Debug, Deserialize)]
pub struct Placed {
    pub id: u32,
    pub map: [f64; 9],
}

/// What the wall can show.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Scene {
    /// Fish that swim from screen to screen.
    Aquarium,
    /// A YouTube video, by its id. Every screen streams it from YouTube on its own.
    Youtube {
        video: String,
        #[serde(flatten)]
        playback: Playback,
    },
    /// An uploaded video.
    Video {
        media: String,
        #[serde(flatten)]
        playback: Playback,
    },
    /// An uploaded photo.
    Image { media: String },
    /// Large letters.
    Text { text: String },
    /// Counts down to a moment, then sets off fireworks around a few words.
    Countdown { until: f64, text: String },
    /// The live screen of a remote, sent from device to device.
    Share {
        #[serde(default)]
        from: u32,
    },
}

/// Where a video is: at `position` seconds when the scene began, and moving on from there if it
/// is `playing`.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
pub struct Playback {
    pub position: f64,
    pub playing: bool,
}

impl Scene {
    /// Rejects what no honest client would send.
    pub fn is_sane(&self) -> bool {
        let id = |id: &str| {
            let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
            (1..=64).contains(&id.len()) && id.chars().all(plain)
        };
        let time = |p: &Playback| p.position.is_finite() && p.position >= 0.0;
        match self {
            Self::Aquarium | Self::Share { .. } => true,
            Self::Youtube { video, playback } => id(video) && time(playback),
            Self::Video { media, playback } => id(media) && time(playback),
            Self::Image { media } => id(media),
            Self::Text { text } => text.chars().count() <= 500,
            Self::Countdown { until, text } => until.is_finite() && text.chars().count() <= 60,
        }
    }

    /// Whether both show the same thing, even if at another position.
    pub fn same_media(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Youtube { video: a, .. }, Self::Youtube { video: b, .. })
            | (Self::Video { media: a, .. }, Self::Video { media: b, .. }) => a == b,
            _ => self == other,
        }
    }

    pub fn playback(&self) -> Option<Playback> {
        match self {
            Self::Youtube { playback, .. } | Self::Video { playback, .. } => Some(*playback),
            _ => None,
        }
    }
}

/// Anything the server can say.
#[derive(Debug, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum ServerMessage<'a> {
    /// The answer to [`ClientMessage::Hello`]. Screens also get the cells of their two tags.
    Welcome {
        id: u32,
        tags: &'a [u64],
    },
    Pong {
        sent: f64,
        at: f64,
    },
    /// Everything there is to know about the room. Sent whole after every change, which leaves
    /// nothing to get out of step.
    Room(View<'a>),
    Tap {
        x: f64,
        y: f64,
        at: f64,
    },
    Signal {
        from: u32,
        data: Value,
    },
}
