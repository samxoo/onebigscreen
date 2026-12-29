//! The small dense solver that every least-squares fit in this crate is built on.

/// Cholesky factorisation of a symmetric positive definite matrix.
pub(crate) struct Cholesky<const N: usize>([[f64; N]; N]);

impl<const N: usize> Cholesky<N> {
    /// Returns `None` when the matrix is singular or not positive definite.
    pub fn new(mut m: [[f64; N]; N]) -> Option<Self> {
        for col in 0..N {
            let scale = m[col][col];
            let pivot = (0..col).fold(scale, |sum, k| sum - m[col][k] * m[col][k]);
            let usable = pivot > scale * 1e-14; // False for NaN too.
            if !usable {
                return None;
            }
            let pivot = pivot.sqrt();
            m[col][col] = pivot;
            for row in col + 1..N {
                let value = (0..col).fold(m[row][col], |sum, k| sum - m[row][k] * m[col][k]);
                m[row][col] = value / pivot;
            }
        }
        Some(Self(m))
    }

    /// Solves `m · x = b`.
    pub fn solve(&self, mut b: [f64; N]) -> [f64; N] {
        let l = &self.0;
        for row in 0..N {
            for k in 0..row {
                b[row] -= l[row][k] * b[k];
            }
            b[row] /= l[row][row];
        }
        for row in (0..N).rev() {
            for k in row + 1..N {
                b[row] -= l[k][row] * b[k];
            }
            b[row] /= l[row][row];
        }
        b
    }
}

/// Normal equations of a linear least-squares problem, filled in one row at a time.
pub(crate) struct LeastSquares<const N: usize> {
    pub matrix: [[f64; N]; N],
    pub vector: [f64; N],
}

impl<const N: usize> LeastSquares<N> {
    pub fn new() -> Self {
        Self { matrix: [[0.0; N]; N], vector: [0.0; N] }
    }

    /// Adds the equation `row · x = value`.
    pub fn add(&mut self, row: &[f64; N], value: f64, weight: f64) {
        for i in 0..N {
            for j in 0..N {
                self.matrix[i][j] += weight * row[i] * row[j];
            }
            self.vector[i] += weight * row[i] * value;
        }
    }

    pub fn solve(self) -> Option<[f64; N]> {
        Some(Cholesky::new(self.matrix)?.solve(self.vector))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solves_a_known_system() {
        let m = [[4.0, 2.0, 0.6], [2.0, 5.0, 1.0], [0.6, 1.0, 3.0]];
        let x = Cholesky::new(m).unwrap().solve([1.0, -2.0, 3.0]);
        for (row, expected) in m.iter().zip([1.0, -2.0, 3.0]) {
            let got: f64 = row.iter().zip(x).map(|(a, b)| a * b).sum();
            assert!((got - expected).abs() < 1e-12);
        }
    }

    #[test]
    fn rejects_singular_and_nan() {
        assert!(Cholesky::new([[1.0, 1.0], [1.0, 1.0]]).is_none());
        assert!(Cholesky::new([[f64::NAN]]).is_none());
        assert!(Cholesky::new([[0.0]]).is_none());
    }
}
