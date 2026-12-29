//! Turns tag corners into a map of the wall.
//!
//! Screens that lie on the same table are seen by the same camera, which makes this a small bundle
//! adjustment: one homography for the camera, and for each screen only a rotation, a scale and a
//! shift. With so few unknowns the noise of single corners averages out, and lines stay straight
//! from one screen to the next. A screen that does not fit in, such as a laptop with its lid up,
//! gets a homography of its own.

use crate::geometry::{Homography, Point, Similarity};
use crate::linalg::{Cholesky, LeastSquares};
use std::f64::consts::FRAC_PI_2;

/// Height of the wall in its own units. The width follows from its shape.
pub const WALL_HEIGHT: f64 = 1000.0;

/// Brings on-screen pixels to about one, where the solver is most accurate.
const SCREEN_UNIT: f64 = 1e-3;
/// Largest average error, in photo pixels and as a share of the screen's size in the photo, before
/// a screen no longer counts as lying flat with the others.
const FLAT_ERROR: (f64, f64) = (1.5, 0.012);
/// Error in photo pixels beyond which a corner loses influence on the fit.
const TRUSTED_ERROR: f64 = 1.5;

/// Size of a screen in its own pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Size {
    /// Pixels from left to right.
    pub width: f64,
    /// Pixels from top to bottom.
    pub height: f64,
}

/// One tag corner: where a screen drew it, and where it turned up in the photo.
#[derive(Clone, Copy, Debug)]
pub struct Observation {
    /// Index of the screen in the list of sizes.
    pub screen: usize,
    /// Position in the screen's own pixels.
    pub on_screen: Point,
    /// Position in photo pixels.
    pub in_photo: Point,
}

/// Where a screen sits on the wall.
#[derive(Clone, Debug)]
pub struct Placement {
    /// Takes the screen's own pixels to wall units.
    pub to_wall: Homography,
    /// Average distance in photo pixels between the corners as seen and as this placement
    /// predicts them.
    pub error: f64,
    /// Whether the screen lies in the same plane as the others.
    pub flat: bool,
}

/// The wall: an upright rectangle around all screens, [`WALL_HEIGHT`] units tall.
#[derive(Clone, Debug)]
pub struct Layout {
    /// Width of the wall.
    pub width: f64,
    /// One entry per screen, `None` for screens that were not in the photo.
    pub placements: Vec<Option<Placement>>,
}

/// Works out where every screen sits, or `None` if no screen has four usable corners.
pub fn solve(sizes: &[Size], observations: &[Observation]) -> Option<Layout> {
    let photo = Similarity::normalizing(observations.iter().map(|o| o.in_photo))?;
    let photo_unit = photo.a.hypot(photo.b);
    let mut views: Vec<View> = (0..sizes.len())
        .filter_map(|screen| {
            let seen = observations.iter().filter(|o| o.screen == screen);
            View::new(screen, seen.map(|o| (o.on_screen * SCREEN_UNIT, photo.apply(o.in_photo))))
        })
        .collect();

    let mut model = Model::fit(&views, photo_unit)?;
    while let Some(tilted) = model.worst_misfit(&views, photo_unit) {
        views[tilted].flat = false;
        model = Model::fit(&views, photo_unit)?;
    }
    model.arrange(&views, sizes, photo_unit)
}

/// One screen as seen in the photo, with both sides of every pair scaled to about one.
struct View {
    screen: usize,
    pairs: Vec<(Point, Point)>,
    /// The screen's own map to the photo, ignoring all other screens.
    direct: Homography,
    /// Distance between its farthest corners in the photo.
    extent: f64,
    flat: bool,
}

impl View {
    fn new(screen: usize, pairs: impl Iterator<Item = (Point, Point)>) -> Option<Self> {
        let pairs: Vec<_> = pairs.collect();
        let direct = Homography::fit(&pairs)?;
        let apart = pairs.iter().flat_map(|a| pairs.iter().map(|b| (a.1 - b.1).length()));
        let extent = apart.fold(0.0, f64::max);
        Some(Self { screen, pairs, direct, extent, flat: true })
    }

    fn error(&self, to_photo: impl Fn(Point) -> Point) -> f64 {
        let squares =
            self.pairs.iter().map(|&(from, seen)| (to_photo(from) - seen).length().powi(2));
        (squares.sum::<f64>() / self.pairs.len() as f64).sqrt()
    }
}

/// The camera, as a map from the wall to the photo, and the pose of every screen on the wall.
/// Until [`Model::arrange`], the wall uses the coordinates of the anchor screen.
struct Model {
    camera: Homography,
    poses: Vec<Similarity>,
    anchor: usize,
}

impl Model {
    fn fit(views: &[View], photo_unit: f64) -> Option<Self> {
        // The screen that looks largest gives the best first guess of the camera.
        let anchor = (0..views.len())
            .filter(|&i| views[i].flat)
            .max_by(|&a, &b| views[a].extent.total_cmp(&views[b].extent))?;
        let camera = views[anchor].direct;
        let to_wall = camera.inverse()?;
        let mut poses = Vec::with_capacity(views.len());
        for view in views {
            let on_wall: Vec<_> =
                view.pairs.iter().map(|&(from, seen)| (from, to_wall.apply(seen))).collect();
            poses.push(Similarity::fit(&on_wall)?);
        }
        poses[anchor] = Similarity::IDENTITY;
        let mut model = Self { camera, poses, anchor };

        // Levenberg–Marquardt.
        let trusted = TRUSTED_ERROR * photo_unit;
        let mut cost = model.cost(views, trusted);
        let mut damping = 1e-3;
        for _ in 0..50 {
            let better = model.step(views, trusted, damping).map(|next| {
                let cost = next.cost(views, trusted);
                (next, cost)
            });
            match better {
                Some((next, next_cost)) if next_cost < cost => {
                    let settled = cost - next_cost < 1e-10 * cost;
                    (model, cost) = (next, next_cost);
                    damping = f64::max(damping * 0.2, 1e-12);
                    if settled {
                        break;
                    }
                }
                _ if damping > 1e6 => break,
                _ => damping *= 10.0,
            }
        }
        Some(model)
    }

    /// Sum of squared errors, growing only linearly for corners that are off by a lot (Huber).
    fn cost(&self, views: &[View], trusted: f64) -> f64 {
        let flat = views.iter().zip(&self.poses).filter(|(view, _)| view.flat);
        flat.flat_map(|(view, pose)| {
            view.pairs.iter().map(|&(from, seen)| {
                let error = (self.camera.apply(pose.apply(from)) - seen).length();
                if error <= trusted { error * error } else { trusted * (2.0 * error - trusted) }
            })
        })
        .sum()
    }

    /// One damped Gauss–Newton step. Each pose only interacts with the camera, so poses are
    /// eliminated one at a time (Schur complement) and the cost grows linearly with the number of
    /// screens.
    fn step(&self, views: &[View], trusted: f64, damping: f64) -> Option<Self> {
        let h = &self.camera.0;
        let mut camera = LeastSquares::<8>::new();
        let mut eliminated = Vec::with_capacity(views.len());
        for (i, view) in views.iter().enumerate().filter(|(_, view)| view.flat) {
            let mut pose = LeastSquares::<4>::new();
            let mut link = [[0.0; 4]; 8];
            for &(from, seen) in &view.pairs {
                let wall = self.poses[i].apply(from);
                let w = h[6] * wall.x + h[7] * wall.y + h[8];
                let at = self.camera.apply(wall);
                let off = seen - at;
                let weight = f64::min(1.0, trusted / off.length().max(f64::MIN_POSITIVE));
                let (x, y) = (wall.x / w, wall.y / w);
                let rows = [
                    (
                        [x, y, 1.0 / w, 0.0, 0.0, 0.0, -at.x * x, -at.x * y],
                        [h[0], h[1]],
                        at.x,
                        off.x,
                    ),
                    (
                        [0.0, 0.0, 0.0, x, y, 1.0 / w, -at.y * x, -at.y * y],
                        [h[3], h[4]],
                        at.y,
                        off.y,
                    ),
                ];
                for (by_camera, [hx, hy], at, off) in rows {
                    let (gx, gy) = ((hx - at * h[6]) / w, (hy - at * h[7]) / w);
                    let by_pose = [gx * from.x + gy * from.y, gy * from.x - gx * from.y, gx, gy];
                    camera.add(&by_camera, off, weight);
                    pose.add(&by_pose, off, weight);
                    for (row, c) in link.iter_mut().zip(by_camera) {
                        for (cell, p) in row.iter_mut().zip(by_pose) {
                            *cell += weight * c * p;
                        }
                    }
                }
            }
            if i != self.anchor {
                (0..4).for_each(|k| pose.matrix[k][k] *= 1.0 + damping);
                eliminated.push((i, Cholesky::new(pose.matrix)?, pose.vector, link));
            }
        }
        (0..8).for_each(|k| camera.matrix[k][k] *= 1.0 + damping);
        for (_, factor, vector, link) in &eliminated {
            for row in 0..8 {
                let weights = factor.solve(link[row]);
                for (k, weight) in weights.iter().enumerate() {
                    for col in 0..8 {
                        camera.matrix[row][col] -= weight * link[col][k];
                    }
                    camera.vector[row] -= weight * vector[k];
                }
            }
        }

        let change = camera.solve()?;
        let mut next = Self { camera: self.camera, poses: self.poses.clone(), anchor: self.anchor };
        (0..8).for_each(|k| next.camera.0[k] += change[k]);
        for (i, factor, vector, link) in &eliminated {
            let rest = std::array::from_fn(|k| {
                vector[k] - (0..8).map(|row| link[row][k] * change[row]).sum::<f64>()
            });
            let [a, b, tx, ty] = factor.solve(rest);
            let pose = &mut next.poses[*i];
            (pose.a, pose.b, pose.tx, pose.ty) =
                (pose.a + a, pose.b + b, pose.tx + tx, pose.ty + ty);
        }
        Some(next)
    }

    /// The flat screen that fits the shared plane worst, if it fits too badly to belong to it.
    fn worst_misfit(&self, views: &[View], photo_unit: f64) -> Option<usize> {
        let flat = views.iter().filter(|view| view.flat).count();
        let (pixels, share) = FLAT_ERROR;
        (0..views.len())
            .filter(|&i| flat > 1 && views[i].flat)
            .map(|i| {
                let error = views[i].error(|p| self.camera.apply(self.poses[i].apply(p)));
                (error / f64::max(pixels * photo_unit, share * views[i].extent), i)
            })
            .max_by(|a, b| a.0.total_cmp(&b.0))
            .filter(|(excess, _)| *excess > 1.0)
            .map(|(_, i)| i)
    }

    /// Turns the wall upright and scales it to its final units.
    fn arrange(&self, views: &[View], sizes: &[Size], photo_unit: f64) -> Option<Layout> {
        let from_photo = self.camera.inverse()?;
        // The photographer's up is the wall's up...
        let up = from_photo.apply(Point::new(0.0, -0.01)) - from_photo.apply(Point::default());
        let mut turn = -FRAC_PI_2 - up.y.atan2(up.x);
        // ...unless the screens are lined up with each other. Then the picture follows them, and a
        // photo taken at a slight angle does not make it look crooked.
        let angles = views.iter().zip(&self.poses).filter(|(view, _)| view.flat);
        let (sin, cos, count) = angles.fold((0.0, 0.0, 0.0), |(sin, cos, count), (_, pose)| {
            let quarter = 4.0 * (pose.angle() + turn);
            (sin + quarter.sin(), cos + quarter.cos(), count + 1.0)
        });
        if sin.hypot(cos) > 0.85 * count {
            turn -= sin.atan2(cos) / 4.0;
        }

        let shrink = Similarity::new(0.0, SCREEN_UNIT, Point::default()).to_homography();
        let upright = Similarity::new(turn, 1.0, Point::default()).to_homography();
        let on_wall = |i: usize| {
            let flat = self.poses[i].to_homography();
            let map = if views[i].flat { flat } else { views[i].direct.then(&from_photo) };
            shrink.then(&map).then(&upright)
        };
        let maps: Vec<Homography> = (0..views.len()).map(on_wall).collect();

        let (mut low, mut high) = (Point::new(f64::MAX, f64::MAX), Point::new(f64::MIN, f64::MIN));
        for (view, map) in views.iter().zip(&maps) {
            let Size { width, height } = sizes[view.screen];
            for (x, y) in [(0.0, 0.0), (width, 0.0), (width, height), (0.0, height)] {
                let p = map.apply(Point::new(x, y));
                low = Point::new(low.x.min(p.x), low.y.min(p.y));
                high = Point::new(high.x.max(p.x), high.y.max(p.y));
            }
        }
        let scale = WALL_HEIGHT / (high.y - low.y);
        let width = (high.x - low.x) * scale;
        if !(width.is_finite() && width > 0.0) {
            return None;
        }

        let finish = Similarity::new(0.0, scale, low * -scale).to_homography();
        let mut placements = vec![None; sizes.len()];
        for (i, (view, map)) in views.iter().zip(&maps).enumerate() {
            let error = if view.flat {
                view.error(|p| self.camera.apply(self.poses[i].apply(p)))
            } else {
                view.error(|p| view.direct.apply(p))
            };
            placements[view.screen] = Some(Placement {
                to_wall: map.then(&finish),
                error: error / photo_unit,
                flat: view.flat,
            });
        }
        Some(Layout { width, placements })
    }
}
