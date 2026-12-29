//! Points and the two kinds of plane-to-plane maps the solver works with.

use crate::linalg::LeastSquares;
use std::ops::{Add, Mul, Sub};

/// A point or a direction in the plane, with `y` pointing down as on a screen.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Point {
    /// Distance from the left.
    pub x: f64,
    /// Distance from the top.
    pub y: f64,
}

impl Point {
    /// Creates a point.
    pub const fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }

    pub(crate) fn dot(self, other: Self) -> f64 {
        self.x * other.x + self.y * other.y
    }

    pub(crate) fn cross(self, other: Self) -> f64 {
        self.x * other.y - self.y * other.x
    }

    /// Length of the vector from the origin to this point.
    pub fn length(self) -> f64 {
        self.x.hypot(self.y)
    }

    pub(crate) fn mean(points: impl Iterator<Item = Self>) -> Self {
        let (sum, count) = points.fold((Self::default(), 0.0), |(s, n), p| (s + p, n + 1.0));
        sum * (1.0 / f64::max(count, 1.0))
    }
}

impl Add for Point {
    type Output = Self;
    fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y)
    }
}

impl Sub for Point {
    type Output = Self;
    fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y)
    }
}

impl Mul<f64> for Point {
    type Output = Self;
    fn mul(self, k: f64) -> Self {
        Self::new(self.x * k, self.y * k)
    }
}

/// A projective map of the plane: how a flat thing looks to a camera. Stored row by row.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Homography(pub [f64; 9]);

impl Homography {
    /// The map that changes nothing.
    pub const IDENTITY: Self = Self([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);

    /// Maps a point.
    pub fn apply(&self, p: Point) -> Point {
        let m = &self.0;
        let w = m[6] * p.x + m[7] * p.y + m[8];
        Point::new((m[0] * p.x + m[1] * p.y + m[2]) / w, (m[3] * p.x + m[4] * p.y + m[5]) / w)
    }

    /// The map that applies `self` first and `next` second.
    pub fn then(&self, next: &Self) -> Self {
        let (a, b) = (&next.0, &self.0);
        Self(std::array::from_fn(|i| {
            let (row, col) = (i / 3, i % 3);
            (0..3).map(|k| a[row * 3 + k] * b[k * 3 + col]).sum()
        }))
        .normalized()
    }

    /// The opposite map, or `None` if this one flattens the plane.
    pub fn inverse(&self) -> Option<Self> {
        let m = &self.0;
        let minor = |a: usize, b: usize, c: usize, d: usize| m[a] * m[d] - m[b] * m[c];
        let adjugate = [
            minor(4, 5, 7, 8),
            minor(2, 1, 8, 7),
            minor(1, 2, 4, 5),
            minor(5, 3, 8, 6),
            minor(0, 2, 6, 8),
            minor(2, 0, 5, 3),
            minor(3, 4, 6, 7),
            minor(1, 0, 7, 6),
            minor(0, 1, 3, 4),
        ];
        let det = m[0] * adjugate[0] + m[1] * adjugate[3] + m[2] * adjugate[6];
        (det.is_finite() && det.abs() > f64::MIN_POSITIVE)
            .then(|| Self(adjugate.map(|v| v / det)).normalized())
    }

    /// Least-squares fit through four or more `(from, to)` pairs.
    pub fn fit(pairs: &[(Point, Point)]) -> Option<Self> {
        if pairs.len() < 4 {
            return None;
        }
        // Hartley normalisation keeps the normal equations well conditioned.
        let from = Similarity::normalizing(pairs.iter().map(|p| p.0))?;
        let to = Similarity::normalizing(pairs.iter().map(|p| p.1))?;
        let mut system = LeastSquares::<8>::new();
        for &(a, b) in pairs {
            let (a, b) = (from.apply(a), to.apply(b));
            system.add(&[a.x, a.y, 1.0, 0.0, 0.0, 0.0, -b.x * a.x, -b.x * a.y], b.x, 1.0);
            system.add(&[0.0, 0.0, 0.0, a.x, a.y, 1.0, -b.y * a.x, -b.y * a.y], b.y, 1.0);
        }
        let h = system.solve()?;
        let fitted = Self([h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1.0]);
        let back = to.to_homography().inverse()?;
        Some(from.to_homography().then(&fitted).then(&back))
    }

    fn normalized(self) -> Self {
        let scale = self.0[8];
        if scale.abs() > 1e-12 { Self(self.0.map(|v| v / scale)) } else { self }
    }
}

/// Rotation, uniform scale and translation: all that can happen to a screen lying flat on the wall.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Similarity {
    /// Scale times the cosine of the rotation.
    pub a: f64,
    /// Scale times the sine of the rotation.
    pub b: f64,
    /// Horizontal shift, applied last.
    pub tx: f64,
    /// Vertical shift, applied last.
    pub ty: f64,
}

impl Similarity {
    /// The map that changes nothing.
    pub const IDENTITY: Self = Self { a: 1.0, b: 0.0, tx: 0.0, ty: 0.0 };

    /// Rotates by `angle` radians and scales around the origin, then shifts.
    pub fn new(angle: f64, scale: f64, shift: Point) -> Self {
        Self { a: scale * angle.cos(), b: scale * angle.sin(), tx: shift.x, ty: shift.y }
    }

    /// Maps a point.
    pub fn apply(&self, p: Point) -> Point {
        Point::new(self.a * p.x - self.b * p.y + self.tx, self.b * p.x + self.a * p.y + self.ty)
    }

    /// The map that applies `self` first and `next` second.
    pub fn then(&self, next: &Self) -> Self {
        let shift = next.apply(Point::new(self.tx, self.ty));
        Self {
            a: next.a * self.a - next.b * self.b,
            b: next.b * self.a + next.a * self.b,
            tx: shift.x,
            ty: shift.y,
        }
    }

    /// Rotation in radians.
    pub fn angle(&self) -> f64 {
        self.b.atan2(self.a)
    }

    /// The same map as a [`Homography`].
    pub fn to_homography(&self) -> Homography {
        Homography([self.a, -self.b, self.tx, self.b, self.a, self.ty, 0.0, 0.0, 1.0])
    }

    /// Least-squares fit through two or more `(from, to)` pairs.
    pub fn fit(pairs: &[(Point, Point)]) -> Option<Self> {
        let from = Point::mean(pairs.iter().map(|p| p.0));
        let to = Point::mean(pairs.iter().map(|p| p.1));
        let (mut a, mut b, mut spread) = (0.0, 0.0, 0.0);
        for &(p, q) in pairs {
            let (p, q) = (p - from, q - to);
            a += p.dot(q);
            b += p.cross(q);
            spread += p.dot(p);
        }
        if spread <= 0.0 {
            return None;
        }
        let turn = Self { a: a / spread, b: b / spread, tx: 0.0, ty: 0.0 };
        let shift = to - turn.apply(from);
        Some(Self { tx: shift.x, ty: shift.y, ..turn })
    }

    /// Moves points to the origin and scales their average distance from it to one.
    pub(crate) fn normalizing(points: impl Iterator<Item = Point> + Clone) -> Option<Self> {
        let center = Point::mean(points.clone());
        let spread = Point::mean(points.map(|p| Point::new((p - center).length(), 0.0))).x;
        (spread > 0.0).then(|| Self::new(0.0, 1.0 / spread, center * (-1.0 / spread)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: Point, b: Point) -> bool {
        (a - b).length() < 1e-9
    }

    #[test]
    fn homography_fits_inverts_and_composes() {
        let truth = Homography([0.9, 0.2, 30.0, -0.1, 1.1, 12.0, 2e-4, -1e-4, 1.0]);
        let points = [(0.0, 0.0), (400.0, 0.0), (400.0, 300.0), (0.0, 300.0), (150.0, 80.0)];
        let pairs: Vec<_> = points
            .iter()
            .map(|&(x, y)| (Point::new(x, y), truth.apply(Point::new(x, y))))
            .collect();
        let fitted = Homography::fit(&pairs).unwrap();
        let round_trip = fitted.then(&fitted.inverse().unwrap());
        for (from, to) in pairs {
            assert!(close(fitted.apply(from), to));
            assert!(close(round_trip.apply(from), from));
        }
    }

    #[test]
    fn similarity_fits_and_composes() {
        let first = Similarity::new(0.7, 1.4, Point::new(5.0, -3.0));
        let second = Similarity::new(-2.0, 0.6, Point::new(-9.0, 40.0));
        let points = [Point::new(0.0, 0.0), Point::new(10.0, 2.0), Point::new(-4.0, 7.0)];
        let pairs = points.map(|p| (p, second.apply(first.apply(p))));
        let fitted = Similarity::fit(&pairs).unwrap();
        for (from, to) in pairs {
            assert!(close(fitted.apply(from), to));
            assert!(close(first.then(&second).apply(from), to));
            assert!(close(first.then(&second).to_homography().apply(from), to));
        }
    }
}
