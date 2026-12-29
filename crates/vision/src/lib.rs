//! Finds phones, tablets and laptops in a photo and works out how they fit together.
//!
//! Every screen shows one or two square [`tag`]s. [`detect`] finds those tags in a photo, and
//! [`solve`] turns their corners into a flat map of the wall: for each screen, the transform from
//! its own pixels to coordinates that all screens share.
//!
//! The crate has no dependencies and no `unsafe`, so the same code runs natively and as
//! WebAssembly inside a phone's browser.
#![forbid(unsafe_code)]
#![warn(missing_docs)]

mod detect;
mod geometry;
mod layout;
mod linalg;
pub mod tag;

pub use detect::{Detection, Gray, detect};
pub use geometry::{Homography, Point, Similarity};
pub use layout::{Layout, Observation, Placement, Size, WALL_HEIGHT, solve};
