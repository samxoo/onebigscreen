/**
 * Maps between flat things seen from different angles, as 3×3 matrices stored row by row.
 *
 * @typedef {number[]} Matrix
 * @typedef {{ x: number, y: number }} Point
 */

/** @returns {Matrix} */
export const scaling = (x, y = x) => [x, 0, 0, 0, y, 0, 0, 0, 1];

/** @returns {Matrix} */
export const shifting = (x, y) => [1, 0, x, 0, 1, y, 0, 0, 1];

/** Combines maps. As in written maths, the last one is applied first. */
export const multiply = (...maps) =>
  maps.reduce((a, b) =>
    Array.from({ length: 9 }, (_, i) => {
      const row = i - (i % 3);
      const col = i % 3;
      return a[row] * b[col] + a[row + 1] * b[col + 3] + a[row + 2] * b[col + 6];
    }),
  );

/** @returns {Point} */
export function apply(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

/** @returns {Matrix} */
export function invert(m) {
  const inverse = [
    m[4] * m[8] - m[5] * m[7],
    m[2] * m[7] - m[1] * m[8],
    m[1] * m[5] - m[2] * m[4],
    m[5] * m[6] - m[3] * m[8],
    m[0] * m[8] - m[2] * m[6],
    m[2] * m[3] - m[0] * m[5],
    m[3] * m[7] - m[4] * m[6],
    m[1] * m[6] - m[0] * m[7],
    m[0] * m[4] - m[1] * m[3],
  ];
  const scale = inverse[8] || 1;
  return inverse.map((v) => v / scale);
}

/** The map as a CSS transform, for an element whose `transform-origin` is its top left corner. */
export const toCss = (m) =>
  `matrix3d(${[m[0], m[3], 0, m[6], m[1], m[4], 0, m[7], 0, 0, 1, 0, m[2], m[5], 0, m[8]]})`;

/**
 * The closest map without perspective around a point, in the order `setTransform` wants it.
 * @returns {[number, number, number, number, number, number]}
 */
export function flatten(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  const at = apply(m, x, y);
  const a = (m[0] - at.x * m[6]) / w;
  const b = (m[3] - at.y * m[6]) / w;
  const c = (m[1] - at.x * m[7]) / w;
  const d = (m[4] - at.y * m[7]) / w;
  return [a, b, c, d, at.x - a * x - c * y, at.y - b * x - d * y];
}
