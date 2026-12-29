import { tagSpots } from './markers.js';

/** Photos are analysed at this size first, and at the larger one if a screen is missing. */
const SIZES = [2560, 4096];

let loading;
/** The Rust code in `crates/wasm`, compiled for the browser. */
async function load() {
  loading ??= WebAssembly.instantiateStreaming(fetch('/vision.wasm'));
  try {
    return (await loading).instance.exports;
  } catch (error) {
    loading = undefined; // The next attempt starts over.
    throw error;
  }
}

/** Copies numbers into WebAssembly memory, calls a function with them, and copies out the reply. */
function call(vision, data, run) {
  const address = vision.reserve(data.byteLength);
  try {
    new data.constructor(vision.memory.buffer, address, data.length).set(data);
    const reply = run(address);
    const [count] = new Float64Array(vision.memory.buffer, reply, 1);
    return new Float64Array(vision.memory.buffer, reply + 8, count).slice();
  } finally {
    vision.release(address, data.byteLength);
  }
}

/**
 * Works out from a photo where every screen is.
 *
 * @param {CanvasImageSource & { width: number, height: number }} photo
 * @param {{ id: number, w: number, h: number }[]} screens the screens that could be in it
 * @returns {Promise<{ width: number, screens: { id: number, map: number[] }[] } | null>}
 */
export async function locate(photo, screens) {
  const vision = await load();
  const tags = new Map();
  const complete = () => screens.every(({ id }) => tags.has(2 * id) || tags.has(2 * id + 1));
  for (const size of SIZES) {
    findTags(vision, photo, size, tags);
    if (complete() || Math.max(photo.width, photo.height) <= size) break;
  }

  const corners = [];
  screens.forEach(({ id, w, h }, index) => {
    tagSpots(w, h).forEach(({ x, y, side }, slot) => {
      const seen = tags.get(2 * id + slot);
      if (!seen) return;
      const drawn = [x, y, x + side, y, x + side, y + side, x, y + side];
      for (let i = 0; i < 8; i += 2) {
        corners.push(index, drawn[i], drawn[i + 1], seen[i], seen[i + 1]);
      }
    });
  });
  const sizes = screens.flatMap(({ w, h }) => [w, h]);
  const input = Float64Array.from([screens.length, ...sizes, ...corners]);
  const [width, , ...placed] = call(vision, input, (at) => vision.place_screens(at, input.length));
  if (!width) return null;
  const found = screens.flatMap(({ id }, i) => {
    const [how, , ...map] = placed.slice(i * 11, i * 11 + 11);
    return how === 0 ? [] : [{ id, map }];
  });
  return { width, screens: found };
}

/** Adds the tags in the photo to `tags`, as eight corner coordinates in full photo pixels. */
function findTags(vision, photo, size, tags) {
  const shrink = Math.min(1, size / Math.max(photo.width, photo.height));
  const width = Math.round(photo.width * shrink);
  const height = Math.round(photo.height * shrink);
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.drawImage(photo, 0, 0, width, height);
  const pixels = pen.getImageData(0, 0, width, height).data;
  const found = call(vision, pixels, (at) => vision.find_tags(at, width, height));
  for (let i = 0; i < found.length; i += 10) {
    tags.set(
      found[i],
      Array.from(found.subarray(i + 2, i + 10), (v) => v / shrink),
    );
  }
}

/**
 * Draws a QR code. Returns the address of a picture.
 * @param {string} text
 */
export async function qrCode(text) {
  const vision = await load();
  const bytes = new TextEncoder().encode(text);
  const modules = call(vision, bytes, (at) => vision.qr_code(at, bytes.length));
  const side = Math.sqrt(modules.length);
  const path = Array.from(modules, (dark, i) =>
    dark ? `M${i % side} ${Math.floor(i / side)}h1v1h-1z` : '',
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><path fill="#17121a" d="${path}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
