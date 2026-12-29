//! The time that all screens agree on.

use std::time::{Instant, SystemTime, UNIX_EPOCH};

/// Milliseconds since the Unix epoch that never jump, not even when the computer's own clock is
/// corrected.
#[derive(Clone, Copy, Debug)]
pub struct Clock {
    started: Instant,
    started_at: f64,
}

impl Clock {
    pub fn start() -> Self {
        let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
        Self { started: Instant::now(), started_at: since_epoch.as_secs_f64() * 1e3 }
    }

    pub fn now(&self) -> f64 {
        self.started_at + self.started.elapsed().as_secs_f64() * 1e3
    }
}
