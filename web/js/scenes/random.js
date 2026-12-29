/** A number from 0 to 1 that looks random but is the same for the same `n` on every screen. */
export function random(n) {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Goes smoothly from 0 to 1 while `t` does, and stays there. */
export function ease(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}
