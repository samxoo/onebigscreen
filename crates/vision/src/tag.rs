//! The square markers that screens show while they wait for the photo.
//!
//! A tag is an 8×8 grid: a black border around [`GRID`]×[`GRID`] data cells. Any two tags, in any
//! rotation, differ in at least [`MIN_DISTANCE`] cells, so a tag stays readable and its direction
//! stays certain even when glare hides a few of them.

mod codes;

pub use codes::CODES;

/// Data cells along one side.
pub const GRID: usize = 6;
/// Cells along one side, including the black border.
pub const CELLS: usize = GRID + 2;
/// Fewest cells in which two tags differ, over all rotations.
pub const MIN_DISTANCE: u32 = 11;
/// Misread cells that are still corrected. The code could take five; stopping at three keeps
/// random texture in a photo from ever passing for a tag.
pub const MAX_ERRORS: u32 = 3;

/// A tag that matched the cells read from a photo.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Match {
    /// Index into [`CODES`].
    pub tag: u16,
    /// Clockwise quarter turns between the tag as drawn and the tag as read.
    pub turns: usize,
    /// Cells that were misread.
    pub errors: u32,
}

/// Whether a data cell is white. Cells are stored row by row from the most significant bit.
pub const fn is_white(code: u64, row: usize, col: usize) -> bool {
    code >> (GRID * GRID - 1 - (row * GRID + col)) & 1 == 1
}

/// The code as it reads after turning the tag a quarter turn clockwise.
pub const fn turned(code: u64) -> u64 {
    let mut out = 0;
    let mut cell = 0;
    while cell < GRID * GRID {
        let (row, col) = (cell / GRID, cell % GRID);
        out = out << 1 | is_white(code, GRID - 1 - col, row) as u64;
        cell += 1;
    }
    out
}

/// Finds the tag closest to the cells that were read, if any is close enough.
pub fn decode(cells: u64) -> Option<Match> {
    // Turn what was read back, instead of turning every code forward.
    let mut upright = [cells; 4];
    for turns in (1..4).rev() {
        upright[turns] = turned(upright[(turns + 1) % 4]);
    }
    let matches = CODES.iter().enumerate().flat_map(|(tag, code)| {
        upright.iter().enumerate().map(move |(turns, cells)| Match {
            tag: tag as u16,
            turns,
            errors: (cells ^ code).count_ones(),
        })
    });
    matches.min_by_key(|m| m.errors).filter(|m| m.errors <= MAX_ERRORS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_turns_bring_a_tag_back() {
        for &code in &CODES {
            assert_eq!(turned(turned(turned(turned(code)))), code);
        }
    }

    #[test]
    fn tags_keep_their_distance_in_every_rotation() {
        for (i, &a) in CODES.iter().enumerate() {
            let mut b = a;
            for _ in 0..3 {
                b = turned(b);
                assert!((a ^ b).count_ones() >= MIN_DISTANCE, "tag {i} looks like itself turned");
                for &other in &CODES[..i] {
                    assert!((other ^ b).count_ones() >= MIN_DISTANCE);
                }
            }
            for &other in &CODES[..i] {
                assert!((other ^ a).count_ones() >= MIN_DISTANCE);
            }
        }
    }

    #[test]
    fn reads_every_tag_turned_and_damaged() {
        for (tag, &code) in CODES.iter().enumerate() {
            let mut cells = code;
            for turns in 0..4 {
                let damaged = cells ^ (1 << (tag % 36)) ^ (1 << ((tag * 7 + 5) % 36));
                let found = decode(damaged).expect("two bad cells must not matter");
                assert_eq!((found.tag as usize, found.turns), (tag, turns));
                cells = turned(cells);
            }
        }
    }

    #[test]
    fn ignores_plain_patterns() {
        assert_eq!(decode(0), None);
        assert_eq!(decode((1 << 36) - 1), None);
        assert_eq!(decode(0x5_5555_5555), None);
    }
}
