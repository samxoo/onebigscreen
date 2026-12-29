//! Finds tags in a photo.
//!
//! The approach follows Wang and Olson, "AprilTag 2: Efficient and robust fiducial detection"
//! (IROS 2016): split the photo into black and white regions, collect the borders between them,
//! fit a quad to each border, sharpen its sides on the original photo, and read the cells inside.

use crate::geometry::{Homography, Point};
use crate::linalg::LeastSquares;
use crate::tag::{self, CELLS, GRID};

/// Side of the tiles used to judge local contrast, in pixels.
const TILE: usize = 4;
/// Smallest brightness step that can be the edge of a tag. Lit screens are far above it, while
/// wood grain and fabric mostly stay below.
const MIN_CONTRAST: u8 = 40;
/// Regions with fewer pixels than this are noise.
const MIN_REGION: u32 = 24;
/// Shortest side of a readable tag in pixels, which leaves 1.5 pixels per cell.
const MIN_SIDE: f64 = 12.0;
/// Largest photo side. Positions are kept in half pixels in a `u16`.
const MAX_SIDE: usize = 16_384;

const BLACK: u8 = 0;
const WHITE: u8 = 1;
const UNSURE: u8 = 2;

/// A grayscale photo, one byte per pixel, row by row.
#[derive(Clone, Copy, Debug)]
pub struct Gray<'a> {
    pixels: &'a [u8],
    width: usize,
    height: usize,
}

impl<'a> Gray<'a> {
    /// Wraps `pixels`, or returns `None` if they do not match the size or the size is unusable.
    pub fn new(pixels: &'a [u8], width: usize, height: usize) -> Option<Self> {
        let usable = TILE * 4..=MAX_SIDE;
        let fits = usable.contains(&width) && usable.contains(&height);
        (fits && pixels.len() == width * height).then_some(Self { pixels, width, height })
    }

    /// Brightness at any position, by bilinear interpolation. Pixel centres sit at half units.
    fn at(&self, p: Point) -> f64 {
        let x = (p.x - 0.5).clamp(0.0, (self.width - 1) as f64);
        let y = (p.y - 0.5).clamp(0.0, (self.height - 1) as f64);
        let (col, row) = (x as usize, y as usize);
        let (right, below) = ((col + 1).min(self.width - 1), (row + 1).min(self.height - 1));
        let pixel = |col: usize, row: usize| f64::from(self.pixels[row * self.width + col]);
        let (fx, fy) = (x - col as f64, y - row as f64);
        let top = pixel(col, row) * (1.0 - fx) + pixel(right, row) * fx;
        let bottom = pixel(col, below) * (1.0 - fx) + pixel(right, below) * fx;
        top * (1.0 - fy) + bottom * fy
    }
}

/// A tag found in a photo.
#[derive(Clone, Debug, PartialEq)]
pub struct Detection {
    /// Which tag it is: an index into [`tag::CODES`].
    pub tag: u16,
    /// Corners of the black square in the photo, clockwise from the tag's own top left.
    pub corners: [Point; 4],
    /// Cells that were misread and corrected.
    pub errors: u32,
}

/// Finds every readable tag, sorted by tag number. If a tag shows up twice, for example in a
/// reflection, the larger one is kept.
pub fn detect(photo: &Gray) -> Vec<Detection> {
    let smooth = smooth(photo);
    let photo = &Gray { pixels: &smooth, ..*photo };
    let mask = binarize(photo);
    let mut regions = Regions::label(&mask, photo.width);
    let edges = edges(&mask, photo.width, &mut regions);
    let mut walk = Walk::default();
    let mut found: Vec<Detection> = edges
        .chunk_by(|a, b| a.regions == b.regions)
        .filter_map(|border| read(photo, sharpen(photo, walk.quad(border)?)?))
        .collect();
    found.sort_by(|a, b| a.tag.cmp(&b.tag).then(area(&b.corners).total_cmp(&area(&a.corners))));
    found.dedup_by_key(|d| d.tag);
    found
}

fn area(quad: &[Point; 4]) -> f64 {
    (quad[2] - quad[0]).cross(quad[3] - quad[1]) / 2.0
}

/// Blurs by about a pixel. That hides sensor noise and the moiré that appears when a camera's
/// pixels meet a screen's, and costs no accuracy: a side is measured in many places anyway.
fn smooth(photo: &Gray) -> Vec<u8> {
    let (width, height) = (photo.width, photo.height);
    let mut out = vec![0; photo.pixels.len()];
    let mut columns = vec![0_u16; width];
    for (y, out) in out.chunks_exact_mut(width).enumerate() {
        let line = |y: usize| &photo.pixels[y * width..][..width];
        let (above, here, below) =
            (line(y.saturating_sub(1)), line(y), line((y + 1).min(height - 1)));
        for (sum, ((&a, &b), &c)) in columns.iter_mut().zip(above.iter().zip(here).zip(below)) {
            *sum = u16::from(a) + 2 * u16::from(b) + u16::from(c);
        }
        let weigh = |a: u16, b: u16, c: u16| ((a + 2 * b + c + 8) / 16) as u8;
        out[0] = weigh(columns[0], columns[0], columns[1]);
        out[width - 1] = weigh(columns[width - 2], columns[width - 1], columns[width - 1]);
        for (out, near) in out[1..].iter_mut().zip(columns.windows(3)) {
            *out = weigh(near[0], near[1], near[2]);
        }
    }
    out
}

/// Sorts pixels into black, white and unsure. Only places with enough contrast nearby get a
/// colour, so plain areas cost nothing later on.
fn binarize(photo: &Gray) -> Vec<u8> {
    let columns = photo.width.div_ceil(TILE);
    let tiles = columns * photo.height.div_ceil(TILE);
    let (mut dark, mut bright) = (vec![u8::MAX; tiles], vec![0; tiles]);
    for (y, line) in photo.pixels.chunks_exact(photo.width).enumerate() {
        let first = y / TILE * columns;
        for (tile, pixels) in line.chunks(TILE).enumerate() {
            for &pixel in pixels {
                dark[first + tile] = pixel.min(dark[first + tile]);
                bright[first + tile] = pixel.max(bright[first + tile]);
            }
        }
    }
    let dark = spread(&dark, columns, u8::min);
    let bright = spread(&bright, columns, u8::max);

    let mut mask = vec![UNSURE; photo.pixels.len()];
    let lines = photo.pixels.chunks_exact(photo.width).zip(mask.chunks_exact_mut(photo.width));
    for (y, (line, out)) in lines.enumerate() {
        let first = y / TILE * columns;
        for (tile, (pixels, out)) in line.chunks(TILE).zip(out.chunks_mut(TILE)).enumerate() {
            let (low, high) = (dark[first + tile], bright[first + tile]);
            if high - low >= MIN_CONTRAST {
                let middle = low + (high - low) / 2;
                for (&pixel, out) in pixels.iter().zip(out) {
                    *out = u8::from(pixel > middle);
                }
            }
        }
    }
    mask
}

/// Replaces every tile with the darkest or brightest of its 3×3 neighbourhood.
fn spread(tiles: &[u8], columns: usize, pick: fn(u8, u8) -> u8) -> Vec<u8> {
    let mut wide = tiles.to_vec();
    for (line, out) in tiles.chunks_exact(columns).zip(wide.chunks_exact_mut(columns)) {
        for x in 1..columns {
            out[x] = pick(out[x], line[x - 1]);
            out[x - 1] = pick(out[x - 1], line[x]);
        }
    }
    let mut out = wide.clone();
    for i in columns..tiles.len() {
        out[i] = pick(out[i], wide[i - columns]);
        out[i - columns] = pick(out[i - columns], wide[i]);
    }
    out
}

/// Connected areas of one colour, as a disjoint-set forest over the pixels.
///
/// A negative link marks a root and holds minus the size of its region. Any other link points
/// one step closer to the root.
struct Regions(Vec<i32>);

impl Regions {
    fn label(mask: &[u8], width: usize) -> Self {
        let mut regions = Self(vec![-1; mask.len()]);
        for (y, line) in mask.chunks_exact(width).enumerate() {
            for (x, &color) in line.iter().enumerate() {
                if color == UNSURE {
                    continue;
                }
                let here = y * width + x;
                let same = |dx: usize| y > 0 && mask.get(here + dx - width - 1) == Some(&color);
                let left = x > 0 && line[x - 1] == color;
                let above_left = x > 0 && same(0);
                let above = same(1);
                if left {
                    regions.join(here, here - 1);
                }
                // With all three neighbours alike, `above` is already joined through `left`.
                if above && !(left && above_left) {
                    regions.join(here, here - width);
                }
                // White also spreads diagonally. Black does not, or the two could cross.
                if color == WHITE && !above {
                    if above_left && !left {
                        regions.join(here, here - width - 1);
                    }
                    if x + 1 < width && same(2) {
                        regions.join(here, here - width + 1);
                    }
                }
            }
        }
        regions
    }

    /// The root of a pixel's region and the size of that region.
    fn root(&mut self, mut pixel: usize) -> (usize, u32) {
        loop {
            let up = self.0[pixel];
            if up < 0 {
                return (pixel, up.unsigned_abs());
            }
            let above = self.0[up as usize];
            if above >= 0 {
                self.0[pixel] = above;
            }
            pixel = up as usize;
        }
    }

    fn join(&mut self, a: usize, b: usize) {
        let ((a, size_a), (b, size_b)) = (self.root(a), self.root(b));
        if a != b {
            let (large, small) = if size_a >= size_b { (a, b) } else { (b, a) };
            self.0[large] += self.0[small];
            self.0[small] = large as i32;
        }
    }
}

/// A spot where a black and a white pixel meet.
struct Edge {
    /// The black region and the white region on either side.
    regions: (u32, u32),
    /// Position in half pixels.
    x: u16,
    y: u16,
    /// Direction from black to white.
    dx: i8,
    dy: i8,
}

impl Edge {
    fn position(&self) -> Point {
        Point::new(f64::from(self.x) / 2.0, f64::from(self.y) / 2.0)
    }
}

/// Collects the borders between black and white regions, grouped by region pair.
fn edges(mask: &[u8], width: usize, regions: &mut Regions) -> Vec<Edge> {
    let mut edges = Vec::new();
    let height = mask.len() / width;
    for y in 0..height - 1 {
        for x in 1..width - 1 {
            let here = y * width + x;
            let color = mask[here];
            if color == UNSURE {
                continue;
            }
            for (dx, dy) in [(1_i8, 0_i8), (0, 1), (1, 1), (-1, 1)] {
                let there = (here + dy as usize * width).wrapping_add_signed(isize::from(dx));
                if mask[there] + color != BLACK + WHITE {
                    continue;
                }
                let ((here, here_size), (there, there_size)) =
                    (regions.root(here), regions.root(there));
                if here_size.min(there_size) < MIN_REGION {
                    continue;
                }
                let (black, white, sign) =
                    if color == BLACK { (here, there, 1) } else { (there, here, -1) };
                edges.push(Edge {
                    regions: (black as u32, white as u32),
                    x: (2 * x as i32 + 1 + i32::from(dx)) as u16,
                    y: (2 * y as i32 + 1 + i32::from(dy)) as u16,
                    dx: dx * sign,
                    dy: dy * sign,
                });
            }
        }
    }
    edges.sort_unstable_by_key(|e| e.regions);
    edges
}

/// A straight line, as a point on it and its unit normal.
#[derive(Clone, Copy)]
struct Line {
    through: Point,
    normal: Point,
}

impl Line {
    fn meet(&self, other: &Self) -> Option<Point> {
        let det = self.normal.cross(other.normal);
        if det.abs() < 1e-6 {
            return None;
        }
        let (a, b) = (self.normal.dot(self.through), other.normal.dot(other.through));
        let (p, q) = (self.normal, other.normal);
        Some(Point::new((a * q.y - b * p.y) / det, (b * p.x - a * q.x) / det))
    }
}

/// Running sums that make fitting a line to any stretch of points a constant-time job.
#[derive(Clone, Copy, Default)]
struct Sums {
    n: f64,
    x: f64,
    y: f64,
    xx: f64,
    xy: f64,
    yy: f64,
}

impl Sums {
    fn of(p: Point) -> Self {
        Self { n: 1.0, x: p.x, y: p.y, xx: p.x * p.x, xy: p.x * p.y, yy: p.y * p.y }
    }

    /// Adds `sign` times `other`.
    fn plus(self, other: Self, sign: f64) -> Self {
        Self {
            n: self.n + sign * other.n,
            x: self.x + sign * other.x,
            y: self.y + sign * other.y,
            xx: self.xx + sign * other.xx,
            xy: self.xy + sign * other.xy,
            yy: self.yy + sign * other.yy,
        }
    }

    /// The best line through the points and their mean squared distance from it.
    fn line(&self) -> (Line, f64) {
        let mean = Point::new(self.x / self.n, self.y / self.n);
        let xx = self.xx / self.n - mean.x * mean.x;
        let xy = self.xy / self.n - mean.x * mean.y;
        let yy = self.yy / self.n - mean.y * mean.y;
        // The normal is the direction in which the points vary least.
        let split = (xx - yy).hypot(2.0 * xy);
        let angle = 0.5 * (2.0 * xy).atan2(xx - yy);
        let line = Line { through: mean, normal: Point::new(-angle.sin(), angle.cos()) };
        (line, f64::max(0.5 * (xx + yy - split), 0.0))
    }
}

/// One trip around a border, reused between borders to avoid allocating.
#[derive(Default)]
struct Walk {
    points: Vec<(f64, Point)>,
    /// `sums[i]` covers the first `i` points.
    sums: Vec<Sums>,
    bends: Vec<f64>,
    peaks: Vec<(f64, usize)>,
}

impl Walk {
    /// Fits four corners to a border, clockwise, if it is a black quad on white.
    fn quad(&mut self, border: &[Edge]) -> Option<[Point; 4]> {
        // Even the smallest readable tag has more border points than this.
        if border.len() < 4 * MIN_SIDE as usize {
            return None;
        }
        let range = |value: fn(&Edge) -> u16| {
            let (low, high) = border.iter().fold((u16::MAX, 0), |(low, high), edge| {
                (low.min(value(edge)), high.max(value(edge)))
            });
            (f64::from(low) / 2.0, f64::from(high) / 2.0)
        };
        let ((left, right), (top, bottom)) = (range(|e| e.x), range(|e| e.y));
        if (right - left).max(bottom - top) < MIN_SIDE {
            return None;
        }
        let center = Point::new((left + right) / 2.0, (top + bottom) / 2.0);
        let outward: f64 = border
            .iter()
            .map(|e| (e.position() - center).dot(Point::new(e.dx.into(), e.dy.into())))
            .sum();
        if outward <= 0.0 {
            return None; // White inside black.
        }

        self.points.clear();
        self.points.extend(border.iter().map(|e| {
            let p = e.position() - center;
            (around(p), p)
        }));
        self.points.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        self.sums.clear();
        self.sums.push(Sums::default());
        for &(_, p) in &self.points {
            self.sums.push(self.sums[self.sums.len() - 1].plus(Sums::of(p), 1.0));
        }

        let corners = self.corners()?;
        let quad = corners.map(|p| p + center);
        let sides: [Point; 4] = std::array::from_fn(|i| quad[(i + 1) % 4] - quad[i]);
        let sound = (0..4)
            .all(|i| sides[i].length() >= MIN_SIDE && sides[i].cross(sides[(i + 1) % 4]) > 0.0);
        sound.then_some(quad)
    }

    /// Fits a line to the points from `first` to `last`, going past the end if needed.
    fn line(&self, first: usize, last: usize) -> (Line, f64) {
        let all = self.points.len();
        let stretch = self.sums[last + 1].plus(self.sums[first], -1.0);
        let stretch = if first <= last { stretch } else { stretch.plus(self.sums[all], 1.0) };
        stretch.line()
    }

    /// Tries every set of four sharp bends and keeps the one whose sides are straightest.
    fn corners(&mut self) -> Option<[Point; 4]> {
        /// Mean squared distance, in square pixels, at which a side stops being straight.
        const MAX_BEND: f64 = 10.0;
        /// Cosine of the smallest angle between two sides.
        const MAX_ALIGNED: f64 = 0.985;

        self.find_peaks();
        let at: Vec<usize> = self.peaks.iter().map(|p| p.1).collect();
        let straight = |a: usize, b: usize| {
            let (line, bend) = self.line(at[a], at[b]);
            (bend <= MAX_BEND).then_some((line, bend))
        };
        let mut best = (f64::INFINITY, None);
        for a in 0..at.len() {
            for b in a + 1..at.len() {
                let Some((ab, bend_ab)) = straight(a, b) else { continue };
                for c in b + 1..at.len() {
                    let Some((bc, bend_bc)) = straight(b, c) else { continue };
                    if ab.normal.dot(bc.normal).abs() > MAX_ALIGNED {
                        continue;
                    }
                    for d in c + 1..at.len() {
                        let (Some((cd, bend_cd)), Some((da, bend_da))) =
                            (straight(c, d), straight(d, a))
                        else {
                            continue;
                        };
                        let total = bend_ab + bend_bc + bend_cd + bend_da;
                        if total < best.0 {
                            best = (total, Some([da, ab, bc, cd]));
                        }
                    }
                }
            }
        }
        meet_all(&best.1?)
    }

    /// Marks the points around which a straight line fits worst: the possible corners.
    fn find_peaks(&mut self) {
        /// Gaussian weights that keep pixel steps from looking like corners.
        const SMOOTH: [f64; 7] = [0.011, 0.135, 0.607, 1.0, 0.607, 0.135, 0.011];
        const MAX_PEAKS: usize = 10;

        let count = self.points.len();
        let reach = (count / 12).min(20);
        self.bends.clear();
        for i in 0..count {
            let bend = self.line((i + count - reach) % count, (i + reach) % count).1;
            self.bends.push(bend);
        }
        let smooth = |i: usize| -> f64 {
            let around = SMOOTH.iter().enumerate();
            around.map(|(k, weight)| weight * self.bends[(i + count + k - 3) % count]).sum()
        };
        self.peaks.clear();
        let (mut before, mut here) = (smooth(count - 1), smooth(0));
        for i in 0..count {
            let after = smooth((i + 1) % count);
            if here > before && here > after {
                self.peaks.push((here, i));
            }
            (before, here) = (here, after);
        }
        self.peaks.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
        self.peaks.truncate(MAX_PEAKS);
        self.peaks.sort_unstable_by_key(|p| p.1);
    }
}

/// Grows with the clockwise angle of `p` from 0 to 4, without any trigonometry.
fn around(p: Point) -> f64 {
    let t = p.x / (p.x.abs() + p.y.abs());
    if p.y >= 0.0 { 1.0 - t } else { 3.0 + t }
}

/// The corners between consecutive sides.
fn meet_all(sides: &[Line; 4]) -> Option<[Point; 4]> {
    let mut corners = [Point::default(); 4];
    for (i, corner) in corners.iter_mut().enumerate() {
        *corner = sides[i].meet(&sides[(i + 1) % 4])?;
    }
    Some(corners)
}

/// Moves the sides of a quad onto the strongest brightness step nearby. This is what makes the
/// corners accurate to a small fraction of a pixel.
fn sharpen(photo: &Gray, corners: [Point; 4]) -> Option<[Point; 4]> {
    const STEPS: i32 = 8;

    let mut sides = [Line { through: Point::default(), normal: Point::default() }; 4];
    for (i, side) in sides.iter_mut().enumerate() {
        // Starting one corner back makes `meet_all` return the corners in the same order.
        let (from, to) = (corners[(i + 3) % 4], corners[i]);
        let along = to - from;
        let length = along.length();
        let outward = Point::new(along.y, -along.x) * (1.0 / length);
        let reach = (0.35 * length / CELLS as f64).clamp(1.5, 8.0);
        let samples = (length / 2.0).clamp(16.0, 96.0) as usize;
        let mut sums = Sums::default();
        for sample in 0..samples {
            // The corners themselves are where a photo is least reliable, so stay clear of them.
            let t = 0.05 + 0.9 * (sample as f64 + 0.5) / samples as f64;
            let base = from + along * t;
            let (mut shift, mut weight) = (0.0, 0.0);
            for step in -STEPS..=STEPS {
                let n = reach * f64::from(step) / f64::from(STEPS);
                let rise =
                    photo.at(base + outward * (n + 1.0)) - photo.at(base + outward * (n - 1.0));
                if rise > 0.0 {
                    shift += rise * rise * n;
                    weight += rise * rise;
                }
            }
            if weight > 0.0 {
                sums = sums.plus(Sums::of(base + outward * (shift / weight)), 1.0);
            }
        }
        if sums.n < 8.0 {
            return None;
        }
        *side = sums.line().0;
    }
    meet_all(&sides)
}

/// Reads the cells inside a quad and looks them up.
fn read(photo: &Gray, corners: [Point; 4]) -> Option<Detection> {
    const SIDE: f64 = CELLS as f64;
    /// Cells of the border and the margin that may have the wrong colour, out of 64.
    const MAX_STRAY: usize = 6;

    let grid = [(0.0, 0.0), (SIDE, 0.0), (SIDE, SIDE), (0.0, SIDE)];
    let pairs: [_; 4] = std::array::from_fn(|i| (Point::new(grid[i].0, grid[i].1), corners[i]));
    let to_photo = Homography::fit(&pairs)?;
    let sample = |x: f64, y: f64| photo.at(to_photo.apply(Point::new(x, y)));

    // Light falls off across a screen seen at an angle, so black and white are planes, not
    // constants: white is measured in the margin around the tag, black in its border.
    let ring = |inset: f64| {
        (0..CELLS).flat_map(move |i| {
            let t = i as f64 + 0.5;
            [(t, inset), (t, SIDE - inset), (inset, t), (SIDE - inset, t)]
        })
    };
    let level = |inset: f64| {
        let mut plane = LeastSquares::<3>::new();
        ring(inset).for_each(|(x, y)| plane.add(&[x, y, 1.0], sample(x, y), 1.0));
        plane.solve()
    };
    let (white, black) = (level(-0.5)?, level(0.5)?);
    let on = |plane: &[f64; 3], x: f64, y: f64| plane[0] * x + plane[1] * y + plane[2];
    let contrast = |&(x, y): &(f64, f64)| on(&white, x, y) - on(&black, x, y);
    if grid.iter().any(|corner| contrast(corner) < f64::from(MIN_CONTRAST) / 2.0) {
        return None;
    }
    let middle = |x: f64, y: f64| (on(&white, x, y) + on(&black, x, y)) / 2.0;
    let stray = ring(-0.5).filter(|&(x, y)| sample(x, y) < middle(x, y)).count()
        + ring(0.5).filter(|&(x, y)| sample(x, y) > middle(x, y)).count();
    if stray > MAX_STRAY {
        return None;
    }

    let mut cells = 0;
    for cell in 0..GRID * GRID {
        let (x, y) = ((cell % GRID) as f64 + 1.5, (cell / GRID) as f64 + 1.5);
        // Several samples per cell average out noise and the pattern of the screen's own pixels.
        let spots = [(0.0, 0.0), (-0.2, -0.2), (0.2, -0.2), (-0.2, 0.2), (0.2, 0.2)];
        let mean = spots.iter().map(|(dx, dy)| sample(x + dx, y + dy)).sum::<f64>() / 5.0;
        cells = cells << 1 | u64::from(mean > middle(x, y));
    }
    let found = tag::decode(cells)?;
    Some(Detection {
        tag: found.tag,
        corners: std::array::from_fn(|i| corners[(i + found.turns) % 4]),
        errors: found.errors,
    })
}
