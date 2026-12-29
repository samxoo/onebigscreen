import { apply, flatten, invert, multiply, scaling, toCss } from './matrix.js';

/** Height of the wall in its own units, wherever it is shown. */
export const WALL_HEIGHT = 1000;

const SCENES = {
  aquarium: () => import('./scenes/aquarium.js'),
  countdown: () => import('./scenes/countdown.js'),
  image: () => import('./scenes/image.js'),
  share: () => import('./scenes/share.js'),
  text: () => import('./scenes/text.js'),
  video: () => import('./scenes/video.js'),
  youtube: () => import('./scenes/youtube.js'),
};

/** What stays the same while a scene is paused, moved or repeated. */
const identity = ({ position, playing, ...rest }) => JSON.stringify(rest);

/**
 * A window onto the wall.
 *
 * On a screen it shows that screen's own part, and on a remote it shows everything. Scenes do not
 * need to know the difference: they draw the whole wall in wall units, and the stage puts the
 * right part of it in the right place.
 *
 * A scene is a function `(stage, scene, since) => ({ frame?, tap?, update?, sound?, destroy? })`.
 * Fires `problem` with a message if a scene cannot be shown, `muted` if this device refused to
 * play the sound, and `ended` at the end of a video.
 */
export class Stage extends EventTarget {
  /** Width of the wall in its own units. */
  width = WALL_HEIGHT;
  /** Whether this device plays the sound. */
  sound = false;
  /** Whether pictures fill the wall or fit inside it. */
  fill = true;
  /** Height in pixels of the videos to start with, for scenes that have a choice. */
  quality = 720;

  #root;
  #layer = document.createElement('div');
  #toWall = scaling(1);
  #toScreen = scaling(1);
  /** The scene that was asked for last, and since when it runs. */
  #scene = null;
  #since = 0;
  /** What is on the stage. While a new scene is loading, this is still the one before it. */
  #running = null;
  #loading = false;
  #turn = 0;
  #canvases = [];
  #readyFor = null;

  /**
   * @param {HTMLElement} root is filled completely
   * @param {import('./room.js').Room} room
   */
  constructor(root, room) {
    super();
    this.#root = root;
    this.room = room;
    this.#layer.className = 'stage';
    root.append(this.#layer);
    room.addEventListener('tap', ({ detail }) => this.#running?.tap?.(detail));
    const frame = () => {
      requestAnimationFrame(frame);
      if (this.#layer.isConnected && !document.hidden) this.#running?.frame?.(this.now());
    };
    requestAnimationFrame(frame);
  }

  /** The time all screens agree on, in milliseconds. */
  now() {
    return this.room.clock.now();
  }

  get size() {
    return { width: this.#root.clientWidth, height: this.#root.clientHeight };
  }

  /** @param {import('./matrix.js').Matrix} toWall takes CSS pixels of the root to the wall */
  place(toWall, width) {
    this.#toWall = toWall;
    this.#toScreen = invert(toWall);
    this.width = width;
    this.#layer.style.setProperty('--to-screen', toCss(this.#toScreen));
    this.#layer.style.setProperty('--wall-width', width);
    this.#canvases.forEach((fit) => fit());
  }

  /** Where a point on this device is on the wall. */
  toWall(x, y) {
    return apply(this.#toWall, x, y);
  }

  /**
   * Shows a scene, or tells it what has changed if it is there already.
   * @param {{ kind: string }} scene see `Scene` in `crates/room/src/protocol.rs`
   */
  async show(scene, since, fill) {
    const same = this.#scene && identity(scene) === identity(this.#scene);
    [this.#scene, this.#since, this.fill] = [scene, since, fill];
    this.#layer.classList.toggle('fill', fill);
    if (same) {
      if (!this.#loading) this.#running?.update?.(scene, since);
      return;
    }
    const turn = ++this.#turn;
    this.#loading = true;
    let start;
    try {
      ({ default: start } = await SCENES[scene.kind]());
    } catch {
      if (turn !== this.#turn) return;
      [this.#scene, this.#loading] = [null, false]; // The next `show` tries again.
      this.problem('The connection broke. Try that again.');
      return;
    }
    if (turn !== this.#turn) return; // Something newer came in while this one was loading.
    this.clear();
    this.#loading = false;
    this.#running = start(this, this.#scene, this.#since) ?? {};
  }

  /** Changes whether this device plays the sound. Call it from a tap, or browsers refuse. */
  setSound(on) {
    this.sound = on;
    this.#running?.sound?.(on);
  }

  /** Takes everything off the stage. */
  clear() {
    this.#running?.destroy?.();
    this.#running = null;
    this.#canvases = [];
    this.#layer.replaceChildren();
  }

  /** Forgets the scene, so that the next `show` starts it again. */
  reset() {
    this.#turn++;
    this.#scene = null;
    this.clear();
  }

  /** Adds an element that covers the whole wall and is laid out in wall units. */
  addToWall(element) {
    element.classList.add('on-wall');
    this.#layer.append(element);
    return element;
  }

  /**
   * Adds a canvas for drawing in wall units.
   * @returns {() => CanvasRenderingContext2D} clears the canvas and returns the pen
   */
  addPen() {
    const canvas = this.#addCanvas(() => Math.min(devicePixelRatio, 3));
    const pen = canvas.getContext('2d');
    return () => {
      const { width, height } = this.size;
      const density = canvas.width / width;
      const middle = this.toWall(width / 2, height / 2);
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.setTransform(...flatten(multiply(scaling(density), this.#toScreen), middle.x, middle.y));
      return pen;
    };
  }

  /**
   * Adds a canvas for shaders. `view()` returns the uniforms that connect it to the wall.
   * Draws at a lower resolution on devices that cannot keep up.
   */
  addShaders() {
    let density = Math.min(devicePixelRatio, 2);
    const canvas = this.#addCanvas(() => density);
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) return null;
    let slow = 0;
    let last = 0;
    const view = () => {
      const now = performance.now();
      slow = Math.max(0, slow + (now - last > 24 ? 1 : -1));
      last = now;
      if (slow > 45 && density > 0.75) {
        density *= 0.75;
        slow = 0;
        this.#canvases.forEach((fit) => fit());
      }
      const { width, height } = this.size;
      gl.viewport(0, 0, canvas.width, canvas.height);
      // Shaders count pixels from the bottom left.
      const fromPixels = [width / canvas.width, 0, 0, 0, -height / canvas.height, height, 0, 0, 1];
      const toClip = [2 / width, 0, -1, 0, -2 / height, 1, 0, 0, 1];
      return {
        toWall: multiply(this.#toWall, fromPixels),
        toClip: multiply(toClip, this.#toScreen),
      };
    };
    return { gl, view };
  }

  #addCanvas(density) {
    const canvas = document.createElement('canvas');
    this.#layer.append(canvas);
    const fit = () => {
      const { width, height } = this.size;
      canvas.width = Math.max(1, Math.round(width * density()));
      canvas.height = Math.max(1, Math.round(height * density()));
    };
    this.#canvases.push(fit);
    fit();
    return canvas;
  }

  /** Tells the others that this device has loaded what is to start at `since`. */
  ready(since) {
    if (this.#readyFor === since) return;
    this.#readyFor = since;
    this.room.send({ t: 'ready', since });
  }

  /** Tells whoever runs this stage what went wrong. */
  problem(message) {
    this.dispatchEvent(new CustomEvent('problem', { detail: message }));
  }
}
