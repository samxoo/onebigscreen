//! Fake photos of screens on a table, with everything about them known exactly.

use onebigscreen_vision::tag::{CELLS, CODES, GRID, is_white};
use onebigscreen_vision::{Gray, Homography, Observation, Point, Similarity, Size, detect};

/// A screen lying on the table.
pub struct Screen {
    pub size: Size,
    /// Takes the screen's own pixels to the table.
    pub pose: Similarity,
}

/// Where a screen draws its two tags: top left corner and side. The same as in
/// `web/js/markers.js`, apart from the rounding to whole pixels there.
pub fn tag_spots(size: Size) -> [(Point, f64); 2] {
    let (long, short) = (size.width.max(size.height), size.width.min(size.height));
    let side = 0.8 * short.min(long / 2.0);
    [0.25, 0.75].map(|share| {
        let (x, y) = if size.width > size.height {
            (long * share, short / 2.0)
        } else {
            (short / 2.0, long * share)
        };
        (Point::new(x - side / 2.0, y - side / 2.0), side)
    })
}

fn corners(size: Size, slot: usize) -> [Point; 4] {
    let (at, side) = tag_spots(size)[slot];
    [(0.0, 0.0), (side, 0.0), (side, side), (0.0, side)].map(|(x, y)| at + Point::new(x, y))
}

/// A photo that never was, plus the settings that make it hard to read.
pub struct Shot {
    pub width: usize,
    pub height: usize,
    /// Takes the table to the photo.
    pub camera: Homography,
    /// Radius of the blur in pixels.
    pub blur: usize,
    /// Largest change a pixel can get, in brightness levels.
    pub noise: f64,
    /// Brightness of black and white on the darkest screen; others are up to twice as bright.
    pub levels: (f64, f64),
}

impl Shot {
    pub fn take(&self, screens: &[Screen], seed: &mut u64) -> Vec<u8> {
        let to_table = self.camera.inverse().unwrap();
        let mut light: Vec<f64> = (0..self.width * self.height)
            .map(|i| {
                let p =
                    to_table.apply(Point::new((i % self.width) as f64, (i / self.width) as f64));
                95.0 + 18.0 * (p.y * 0.05 + (p.x * 0.004).sin() * 3.0).sin() // Wood grain.
            })
            .collect();
        for (id, screen) in screens.iter().enumerate() {
            let to_photo = screen.pose.to_homography().then(&self.camera);
            let to_screen = to_photo.inverse().unwrap();
            let Size { width, height } = screen.size;
            let glow = 1.0 + random(seed);
            let (black, white) = (self.levels.0 * glow, self.levels.1 * glow);
            let spots = tag_spots(screen.size);
            let shade = |p: Point| {
                let outside = (-p.x).max(p.x - width).max(-p.y).max(p.y - height);
                if outside > 0.04 * width.min(height) {
                    return None; // The table.
                }
                if outside > 0.0 {
                    return Some(12.0); // The bezel.
                }
                for (slot, (at, side)) in spots.iter().enumerate() {
                    let cell = (p - *at) * (CELLS as f64 / side);
                    let (col, row) = (cell.x.floor(), cell.y.floor());
                    let inside = 0.0..CELLS as f64;
                    if inside.contains(&col) && inside.contains(&row) {
                        let (col, row) = (col as usize, row as usize);
                        let data = 1..=GRID;
                        let lit = data.contains(&col)
                            && data.contains(&row)
                            && is_white(CODES[id * 2 + slot], row - 1, col - 1);
                        return Some(if lit { white } else { black });
                    }
                }
                Some(white)
            };
            let margin = 0.05 * width.min(height);
            let outline = [
                (-margin, -margin),
                (width + margin, -margin),
                (width + margin, height + margin),
                (-margin, height + margin),
            ]
            .map(|(x, y)| to_photo.apply(Point::new(x, y)));
            let span = |value: fn(&Point) -> f64, limit: usize| {
                let low = outline.iter().map(value).fold(f64::MAX, f64::min).max(0.0) as usize;
                let high = outline.iter().map(value).fold(0.0, f64::max).ceil() as usize;
                low..high.min(limit)
            };
            for y in span(|p| p.y, self.height) {
                for x in span(|p| p.x, self.width) {
                    let pixel = &mut light[y * self.width + x];
                    let table = *pixel;
                    let samples = (0..9).map(|k| {
                        let (dx, dy) = (f64::from(k % 3), f64::from(k / 3));
                        let p =
                            Point::new(x as f64 + (dx + 0.5) / 3.0, y as f64 + (dy + 0.5) / 3.0);
                        shade(to_screen.apply(p)).unwrap_or(table)
                    });
                    *pixel = samples.sum::<f64>() / 9.0;
                }
            }
        }
        for _ in 0..2 {
            light = blur(&light, self.width, 1, self.blur);
            light = blur(&light, self.width, self.width, self.blur);
        }
        light
            .iter()
            .map(|v| (v + self.noise * (2.0 * random(seed) - 1.0)).clamp(0.0, 255.0) as u8)
            .collect()
    }
}

/// Box blur along rows (`step` 1) or columns (`step` = width).
fn blur(image: &[f64], width: usize, step: usize, radius: usize) -> Vec<f64> {
    let across = step == 1;
    let line = |i: usize| if across { i / width } else { i % width };
    (0..image.len())
        .map(|i| {
            let near = (0..=2 * radius).filter_map(|k| {
                let j = (i + k * step).checked_sub(radius * step)?;
                (j < image.len() && line(j) == line(i)).then(|| image[j])
            });
            let (sum, count) = near.fold((0.0, 0.0), |(s, n), v| (s + v, n + 1.0));
            sum / count
        })
        .collect()
}

/// A number from 0 to 1 that is the same in every run.
pub fn random(seed: &mut u64) -> f64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    (*seed >> 11) as f64 / (1_u64 << 53) as f64
}

/// `columns` × `rows` phones and tablets, each a little crooked and with its own pixel density.
pub fn table(columns: usize, rows: usize, seed: &mut u64) -> Vec<Screen> {
    (0..columns * rows)
        .map(|i| {
            let size = match i % 5 {
                0 => Size { width: 820.0, height: 1180.0 },
                1 => Size { width: 412.0, height: 915.0 },
                2 => Size { width: 844.0, height: 390.0 },
                _ => Size { width: 390.0, height: 844.0 },
            };
            let scale = 150.0 / size.width.max(size.height);
            let angle = (random(seed) - 0.5) * 1.2;
            let slot = Point::new((i % columns) as f64 * 185.0, (i / columns) as f64 * 185.0);
            let pose = Similarity::new(angle, scale, Point::default());
            let middle = pose.apply(Point::new(size.width / 2.0, size.height / 2.0));
            let shift = slot + Point::new(100.0, 100.0) - middle;
            Screen { size, pose: Similarity { tx: shift.x, ty: shift.y, ..pose } }
        })
        .collect()
}

/// A camera that sees the whole table from an angle.
pub fn camera(columns: usize, rows: usize, width: usize, height: usize) -> Homography {
    let (w, h) = (width as f64, height as f64);
    let (right, bottom) = (columns as f64 * 185.0 + 15.0, rows as f64 * 185.0 + 15.0);
    let pairs = [
        ((0.0, 0.0), (0.14 * w, 0.10 * h)),
        ((right, 0.0), (0.88 * w, 0.05 * h)),
        ((right, bottom), (0.97 * w, 0.95 * h)),
        ((0.0, bottom), (0.03 * w, 0.91 * h)),
    ]
    .map(|((a, b), (c, d))| (Point::new(a, b), Point::new(c, d)));
    Homography::fit(&pairs).unwrap()
}

/// Detects tags and pairs their corners with the places where the screens drew them.
pub fn observe(photo: &Gray, screens: &[Screen]) -> Vec<Observation> {
    detect(photo)
        .iter()
        .flat_map(|found| {
            let (screen, slot) = (usize::from(found.tag) / 2, usize::from(found.tag) % 2);
            let drawn = corners(screens[screen].size, slot);
            (0..4).map(move |i| Observation {
                screen,
                on_screen: drawn[i],
                in_photo: found.corners[i],
            })
        })
        .collect()
}
