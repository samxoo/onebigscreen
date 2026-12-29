/** Cells along one side of a tag, including its black border. */
const CELLS = 8;
const INK = '#000';
/** Not pure white: a screen at full brightness outshines everything around it in a photo. */
const PAPER = '#e4e4e4';

/**
 * Where a screen shows its two tags. The remote uses the same function to know where they were.
 * @returns {{ x: number, y: number, side: number }[]}
 */
export function tagSpots(width, height) {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const cell = Math.floor((0.8 * Math.min(short, long / 2)) / CELLS);
  const side = cell * CELLS;
  return [0.25, 0.75].map((share) => {
    const [x, y] = width > height ? [long * share, short / 2] : [short / 2, long * share];
    return { x: Math.round(x - side / 2), y: Math.round(y - side / 2), side };
  });
}

/** Fills a canvas with the tags of a screen that is `width` × `height` CSS pixels large. */
export function drawTags(canvas, width, height, tags) {
  const density = Math.min(globalThis.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const pen = canvas.getContext('2d');
  pen.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  pen.fillStyle = PAPER;
  pen.fillRect(0, 0, width, height);
  tagSpots(width, height).forEach(({ x, y, side }, slot) => {
    const cell = side / CELLS;
    // 36 bits, more than bit operations on numbers can handle.
    const bits = (tags[slot] ?? 0).toString(2).padStart(36, '0');
    pen.fillStyle = INK;
    pen.fillRect(x, y, side, side);
    pen.fillStyle = PAPER;
    for (let row = 0; row < 6; row++) {
      // Neighbouring cells are drawn in one go, which leaves no seams between them.
      for (const run of bits.slice(row * 6, row * 6 + 6).matchAll(/1+/g)) {
        pen.fillRect(x + (run.index + 1) * cell, y + (row + 1) * cell, run[0].length * cell, cell);
      }
    }
  });
}
