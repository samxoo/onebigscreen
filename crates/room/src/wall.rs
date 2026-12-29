//! The state of a room and the rules for changing it.

use crate::protocol::{Placed, Playback, Scene};
use onebigscreen_vision::tag::CODES;
use serde::{Deserialize, Serialize};

/// Every screen needs two tags of its own.
pub const MAX_SCREENS: u32 = CODES.len() as u32 / 2;

/// Longest wait for every screen to load a new video, or another part of the same one.
const LOAD_MS: f64 = 15_000.0;
const JUMP_MS: f64 = 6_000.0;
/// How soon it starts once they all have, so that the news reaches everyone in time.
const START_MS: f64 = 500.0;
/// Jumps shorter than this many seconds need no loading.
const SMALL_JUMP: f64 = 0.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    /// Every screen shows its tags and waits for the photo.
    Photo,
    /// The screens that were in the photo show the scene.
    Show,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Wall {
    phase: Phase,
    screens: Vec<Screen>,
    /// Width of the wall, once there is a layout. Its height is always 1000.
    width: Option<f64>,
    scene: Scene,
    /// When the scene began, or will begin, on the server's clock.
    since: f64,
    /// Whether a video is waiting for all screens to load it. It starts at `since` in any case.
    loading: bool,
    /// Whether pictures fill the wall or fit inside it.
    fill: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct Screen {
    /// Also says which tags it shows: `2 * id` and `2 * id + 1`.
    id: u32,
    /// What it is recognised by when it comes back.
    key: String,
    name: String,
    w: f64,
    h: f64,
    online: bool,
    /// Whether it has loaded the video that is about to start.
    ready: bool,
    /// Takes the screen's own pixels to the wall. Missing until the screen has been in a photo.
    map: Option<[f64; 9]>,
}

/// Everything there is to know about a wall, except for the keys of its screens.
#[derive(Debug, Serialize)]
pub struct View<'a> {
    phase: Phase,
    screens: Vec<ScreenView<'a>>,
    width: Option<f64>,
    scene: &'a Scene,
    since: f64,
    loading: bool,
    fill: bool,
}

#[derive(Debug, Serialize)]
struct ScreenView<'a> {
    id: u32,
    name: &'a str,
    w: f64,
    h: f64,
    online: bool,
    ready: bool,
    map: Option<[f64; 9]>,
}

impl Wall {
    pub fn new(now: f64) -> Self {
        Self {
            phase: Phase::Photo,
            screens: Vec::new(),
            width: None,
            scene: Scene::Aquarium,
            since: now,
            loading: false,
            fill: true,
        }
    }

    /// What everyone gets to see.
    pub fn view(&self) -> View<'_> {
        let Self { phase, ref screens, width, ref scene, since, loading, fill } = *self;
        let screens = screens.iter().map(|screen| {
            let Screen { id, ref name, w, h, online, ready, map, .. } = *screen;
            ScreenView { id, name, w, h, online, ready, map }
        });
        View { phase, screens: screens.collect(), width, scene, since, loading, fill }
    }

    /// Adds a screen and returns its id, or `None` if the wall is full. A screen that comes back
    /// unchanged takes its old place, so a phone that locked itself needs no new photo.
    pub fn join(&mut self, key: String, name: &str, w: f64, h: f64) -> Option<u32> {
        let usable = 16.0..=16_384.0;
        if !(usable.contains(&w) && usable.contains(&h)) {
            return None;
        }
        if let Some(screen) = self.screens.iter_mut().find(|s| s.key == key) {
            screen.online = true;
            screen.resize(w, h);
            return Some(screen.id);
        }
        let id = (0..MAX_SCREENS).find(|id| self.screens.iter().all(|s| s.id != *id))?;
        let name = name.chars().take(40).collect();
        self.screens.push(Screen { id, key, name, w, h, online: true, ready: false, map: None });
        Some(id)
    }

    /// Marks a screen as gone. Its place is kept until the next photo.
    pub fn leave(&mut self, id: u32, now: f64) {
        self.screens.retain_mut(|s| {
            s.online &= s.id != id;
            s.online || s.map.is_some()
        });
        self.start_if_loaded(now);
    }

    pub fn resize(&mut self, id: u32, w: f64, h: f64) {
        if let Some(screen) = self.screens.iter_mut().find(|s| s.id == id) {
            screen.resize(w, h);
        }
    }

    /// Puts the tags back on every screen.
    pub fn ask_for_photo(&mut self) {
        self.phase = Phase::Photo;
        self.screens.retain(|s| s.online);
    }

    /// Takes over what the photo showed. Screens that were not in it lose their place.
    pub fn place(&mut self, width: f64, placed: &[Placed]) {
        let sane = |p: &Placed| p.map.iter().all(|v| v.is_finite());
        if !(width.is_finite() && width > 0.0 && placed.iter().all(sane)) {
            return;
        }
        for screen in &mut self.screens {
            screen.map = placed.iter().find(|p| p.id == screen.id).map(|p| p.map);
        }
        self.width = Some(width);
        self.phase = Phase::Show;
    }

    pub fn show(&mut self, scene: Scene, now: f64) {
        if !scene.is_sane() {
            return;
        }
        if scene != self.scene {
            self.loading = false;
            self.since = now + START_MS;
            if let Some(next) = scene.playback().filter(|next| next.playing) {
                let same_media = scene.same_media(&self.scene);
                let jump = self.position(now).map_or(f64::MAX, |at| (next.position - at).abs());
                if !same_media || jump > SMALL_JUMP {
                    self.loading = true;
                    self.since = now + if same_media { JUMP_MS } else { LOAD_MS };
                    self.screens.iter_mut().for_each(|s| s.ready = false);
                }
            }
            self.scene = scene;
        }
        if self.width.is_some() {
            self.phase = Phase::Show;
        }
    }

    /// Where the current video is, in seconds.
    fn position(&self, now: f64) -> Option<f64> {
        let Playback { position, playing } = self.scene.playback()?;
        let passed = if playing { f64::max(now - self.since, 0.0) / 1000.0 } else { 0.0 };
        Some(position + passed)
    }

    /// Notes that a screen has loaded the video that was to start at `since`.
    pub fn ready(&mut self, id: u32, since: f64, now: f64) {
        // Not an exact comparison: the number has been through JSON twice.
        if (since - self.since).abs() < 1.0
            && let Some(screen) = self.screens.iter_mut().find(|s| s.id == id)
        {
            screen.ready = true;
            self.start_if_loaded(now);
        }
    }

    /// Starts a video early if every screen on the wall has it.
    fn start_if_loaded(&mut self, now: f64) {
        let mut on_wall = self.screens.iter().filter(|s| s.online && s.map.is_some());
        if self.loading && on_wall.all(|s| s.ready) {
            self.loading = false;
            self.since = f64::min(self.since, now + START_MS);
        }
    }

    pub fn fit(&mut self, fill: bool) {
        self.fill = fill;
    }

    /// Goes back to the fish when the device that was sharing its screen leaves.
    pub fn stop_share(&mut self, id: u32, now: f64) {
        if self.scene == (Scene::Share { from: id }) {
            (self.scene, self.since) = (Scene::Aquarium, now);
        }
    }
}

impl Screen {
    fn resize(&mut self, w: f64, h: f64) {
        if (self.w, self.h) != (w, h) {
            (self.w, self.h, self.map) = (w, h, None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAP: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

    fn wall(screens: u32) -> Wall {
        let mut wall = Wall::new(0.0);
        for id in 0..screens {
            assert_eq!(wall.join(format!("key {id}"), "Phone", 390.0, 844.0), Some(id));
        }
        wall
    }

    fn place_all(wall: &mut Wall) {
        let placed: Vec<_> = wall.screens.iter().map(|s| Placed { id: s.id, map: MAP }).collect();
        wall.place(1500.0, &placed);
    }

    #[test]
    fn a_screen_that_comes_back_keeps_its_place() {
        let mut wall = wall(2);
        place_all(&mut wall);
        wall.leave(1, 0.0);
        assert!(!wall.screens[1].online);
        assert_eq!(wall.join("key 1".into(), "Phone", 390.0, 844.0), Some(1));
        assert_eq!(wall.screens[1].map, Some(MAP));
    }

    #[test]
    fn a_turned_screen_needs_a_new_photo() {
        let mut wall = wall(1);
        place_all(&mut wall);
        wall.resize(0, 844.0, 390.0);
        assert_eq!(wall.screens[0].map, None);
    }

    #[test]
    fn ids_are_reused_only_when_free() {
        let mut wall = wall(3);
        wall.leave(1, 0.0);
        assert_eq!(wall.join("new".into(), "", 390.0, 844.0), Some(1));
        place_all(&mut wall);
        wall.leave(0, 0.0);
        assert_eq!(wall.join("newer".into(), "", 390.0, 844.0), Some(3), "0 may still come back");
        wall.ask_for_photo();
        assert_eq!(wall.join("newest".into(), "", 390.0, 844.0), Some(0));
    }

    #[test]
    fn a_full_wall_turns_screens_away() {
        let mut wall = wall(MAX_SCREENS);
        assert_eq!(wall.join("one too many".into(), "", 390.0, 844.0), None);
    }

    fn youtube(position: f64, playing: bool) -> Scene {
        Scene::Youtube { video: "aqz-KE-bpKQ".into(), playback: Playback { position, playing } }
    }

    #[test]
    fn a_video_starts_when_the_last_screen_has_it() {
        let mut wall = wall(3);
        place_all(&mut wall);
        wall.show(youtube(0.0, true), 1000.0);
        let deadline = 1000.0 + LOAD_MS;
        assert_eq!(wall.since, deadline);
        wall.ready(0, deadline, 2000.0);
        wall.ready(1, 123.0, 2100.0); // Meant for an earlier video.
        wall.ready(1, deadline, 3000.0);
        assert_eq!(wall.since, deadline, "screen 2 is still loading");
        wall.leave(2, 4000.0);
        assert_eq!((wall.since, wall.loading), (4000.0 + START_MS, false));
    }

    #[test]
    fn only_jumps_need_loading() {
        let mut wall = wall(1);
        place_all(&mut wall);
        wall.show(youtube(0.0, true), 0.0);
        wall.ready(0, LOAD_MS, 1500.0);
        assert_eq!(wall.since, 2000.0);
        wall.show(youtube(8.0, false), 10_000.0);
        assert_eq!((wall.since, wall.loading), (10_000.0 + START_MS, false), "a pause");
        wall.show(youtube(8.0, true), 60_000.0);
        assert_eq!((wall.since, wall.loading), (60_000.0 + START_MS, false), "going on");
        wall.show(youtube(8.0, true), 61_000.0);
        assert_eq!(wall.since, 60_000.0 + START_MS, "repeating a scene changes nothing");
        wall.show(youtube(90.0, true), 70_000.0);
        assert_eq!((wall.since, wall.loading), (70_000.0 + JUMP_MS, true), "a jump");
    }

    #[test]
    fn nonsense_is_ignored() {
        let mut wall = wall(1);
        wall.place(f64::NAN, &[]);
        assert_eq!(wall.width, None);
        wall.show(Scene::Image { media: "../../etc/passwd".into() }, 0.0);
        assert_eq!(wall.scene, Scene::Aquarium);
        assert_eq!(wall.join("tiny".into(), "", 0.0, f64::INFINITY), None);
    }
}
