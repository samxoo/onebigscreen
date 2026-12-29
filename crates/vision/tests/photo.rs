//! From photo to wall, end to end, on photos whose true answer is known.

mod scene;

use onebigscreen_vision::{Gray, Homography, Point, Similarity, solve};
use scene::{Screen, Shot, camera, observe, random, table};

/// Checks a layout against the truth. Returns the largest and the average distance between where
/// screen corners are and where they should be, in table units (a phone is 150 units tall).
fn misplacement(screens: &[Screen], maps: &[Option<Homography>]) -> (f64, f64) {
    let pairs: Vec<(Point, Point)> = screens
        .iter()
        .zip(maps)
        .filter_map(|(screen, map)| Some((screen, map.as_ref()?)))
        .flat_map(|(screen, map)| {
            let (w, h) = (screen.size.width, screen.size.height);
            [(0.0, 0.0), (w, 0.0), (w, h), (0.0, h)]
                .map(|(x, y)| Point::new(x, y))
                .map(|p| (map.apply(p), screen.pose.apply(p)))
        })
        .collect();
    // The wall may be turned, moved and scaled as a whole. Only relative positions matter.
    let same = Similarity::fit(&pairs).unwrap();
    let off = pairs.iter().map(|&(got, truth)| (same.apply(got) - truth).length());
    (off.clone().fold(0.0, f64::max), off.sum::<f64>() / pairs.len() as f64)
}

fn check(shot: &Shot, screens: &[Screen], seed: &mut u64, max: f64, mean: f64) {
    let pixels = shot.take(screens, seed);
    let photo = Gray::new(&pixels, shot.width, shot.height).unwrap();
    let observations = observe(&photo, screens);
    let sizes: Vec<_> = screens.iter().map(|s| s.size).collect();
    let layout = solve(&sizes, &observations).unwrap();
    let missing = layout.placements.iter().filter(|p| p.is_none()).count();
    assert_eq!(missing, 0, "every screen must be found");
    assert!(layout.placements.iter().flatten().all(|p| p.flat));
    let maps: Vec<_> = layout.placements.into_iter().map(|p| p.map(|p| p.to_wall)).collect();
    let (worst, average) = misplacement(screens, &maps);
    println!("worst {worst:.3}, average {average:.3}, tags {}", observations.len() / 4);
    assert!(worst < max && average < mean, "worst {worst:.3}, average {average:.3}");
}

#[test]
fn twelve_screens_in_good_light() {
    let mut seed = 11;
    let screens = table(4, 3, &mut seed);
    let shot = Shot {
        width: 2000,
        height: 1500,
        camera: camera(4, 3, 2000, 1500),
        blur: 1,
        noise: 8.0,
        levels: (12.0, 120.0),
    };
    check(&shot, &screens, &mut seed, 0.2, 0.08);
}

#[test]
fn dim_blurry_and_noisy() {
    let mut seed = 23;
    let screens = table(4, 3, &mut seed);
    let shot = Shot {
        width: 1600,
        height: 1200,
        camera: camera(4, 3, 1600, 1200),
        blur: 2,
        noise: 25.0,
        levels: (20.0, 95.0),
    };
    check(&shot, &screens, &mut seed, 0.6, 0.25);
}

#[test]
fn sixty_small_screens() {
    let mut seed = 37;
    let screens = table(10, 6, &mut seed);
    let shot = Shot {
        width: 2560,
        height: 1600,
        camera: camera(10, 6, 2560, 1600),
        blur: 0,
        noise: 10.0,
        levels: (12.0, 120.0),
    };
    check(&shot, &screens, &mut seed, 0.8, 0.3);
}

#[test]
fn any_direction_of_the_camera() {
    for quarter in 0..8 {
        let mut seed = 5 + quarter;
        let screens = table(3, 2, &mut seed);
        let (width, height) = (1400, 1400);
        let turn = Similarity::new(quarter as f64 * 0.8, 0.8, Point::default());
        let middle = turn.apply(Point::new(700.0, 700.0));
        let turn = Similarity { tx: 700.0 - middle.x, ty: 700.0 - middle.y, ..turn };
        let shot = Shot {
            width,
            height,
            camera: camera(3, 2, width, height).then(&turn.to_homography()),
            blur: 1,
            noise: 8.0,
            levels: (12.0, 120.0),
        };
        check(&shot, &screens, &mut seed, 0.3, 0.12);
    }
}

#[test]
fn a_laptop_with_its_lid_up_does_not_bend_the_rest() {
    let mut seed = 51;
    let screens = table(4, 2, &mut seed);
    let sizes: Vec<_> = screens.iter().map(|s| s.size).collect();
    let camera = camera(4, 2, 2000, 1100);
    // Screen 2 leans towards the camera: seen through a different homography than the table.
    let lean = Homography([1.0, 0.08, 0.0, 0.0, 0.8, 0.0, 0.0, 4e-4, 1.0]);
    let mut observations = Vec::new();
    for (screen, s) in screens.iter().enumerate() {
        for (at, side) in scene::tag_spots(s.size) {
            for (x, y) in [(0.0, 0.0), (side, 0.0), (side, side), (0.0, side)] {
                let on_screen = at + Point::new(x, y);
                let from = if screen == 2 { lean.apply(on_screen) } else { on_screen };
                let jitter = Point::new(random(&mut seed) - 0.5, random(&mut seed) - 0.5) * 0.3;
                let in_photo = camera.apply(s.pose.apply(from)) + jitter;
                observations.push(onebigscreen_vision::Observation { screen, on_screen, in_photo });
            }
        }
    }
    let layout = solve(&sizes, &observations).unwrap();
    let flat: Vec<_> = layout.placements.iter().flatten().map(|p| p.flat).collect();
    assert_eq!(flat, [true, true, false, true, true, true, true, true]);
    let maps: Vec<_> = layout
        .placements
        .into_iter()
        .enumerate()
        .map(|(i, p)| p.filter(|_| i != 2).map(|p| p.to_wall))
        .collect();
    let (worst, _) = misplacement(&screens, &maps);
    assert!(worst < 0.25, "worst {worst:.3}");
}

#[test]
fn a_photo_without_screens() {
    let mut seed = 3;
    let pixels: Vec<u8> = (0..640 * 480).map(|_| (random(&mut seed) * 255.0) as u8).collect();
    let photo = Gray::new(&pixels, 640, 480).unwrap();
    assert!(onebigscreen_vision::detect(&photo).is_empty());
    assert!(solve(&[], &[]).is_none());
}
