//! How long a photo takes: `cargo run --release -p onebigscreen-vision --example bench`.

#[path = "../tests/scene/mod.rs"]
mod scene;

use onebigscreen_vision::{Gray, detect, solve};
use std::time::Instant;

fn main() {
    let mut seed = 7;
    let (width, height) = (2560, 1920);
    for (columns, rows) in [(4, 3), (8, 6)] {
        let screens = scene::table(columns, rows, &mut seed);
        let shot = scene::Shot {
            width,
            height,
            camera: scene::camera(columns, rows, width, height),
            blur: 1,
            noise: 10.0,
            levels: (12.0, 120.0),
        };
        let pixels = shot.take(&screens, &mut seed);
        let photo = Gray::new(&pixels, width, height).unwrap();
        let sizes: Vec<_> = screens.iter().map(|s| s.size).collect();
        let best = |mut job: Box<dyn FnMut() + '_>| {
            let times = (0..15).map(|_| {
                let start = Instant::now();
                job();
                start.elapsed()
            });
            times.min().unwrap()
        };
        let found = scene::observe(&photo, &screens);
        let detecting = best(Box::new(|| drop(detect(&photo))));
        let solving = best(Box::new(|| drop(solve(&sizes, &found))));
        println!(
            "{} screens in {width}x{height}: detect {detecting:.1?}, solve {solving:.1?}, {} tags",
            screens.len(),
            found.len() / 4,
        );
    }
}
