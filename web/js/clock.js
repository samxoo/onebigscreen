/** Samples older than this are dropped, because the clocks of two phones slowly drift apart. */
const MAX_AGE = 150_000;
/** With fewer samples than this, the clock is still finding out what time it is. */
const SETTLED = 10;

/**
 * Tells the server's time.
 *
 * Every answer to a ping says what time it was somewhere between sending and receiving. The
 * quickest round trip leaves the least room for error, so that one is believed.
 */
export class Clock {
  #samples = [];
  #offset = null;

  /**
   * @param {number} sent when the ping left, by `performance.now()`
   * @param {number} received when the answer arrived, by the same clock
   * @param {number} at the server's time in the answer
   */
  add(sent, received, at) {
    this.#samples.push({ trip: received - sent, offset: at - (sent + received) / 2, received });
    this.#samples = this.#samples.filter((s) => received - s.received < MAX_AGE).slice(-40);
    const best = this.#samples.reduce((a, b) => (b.trip < a.trip ? b : a));
    const error = best.offset - (this.#offset ?? Infinity);
    // Later corrections are small and eased in, so that nothing on the screen jumps.
    const jump = this.#samples.length < SETTLED || Math.abs(error) > 40;
    this.#offset = jump ? best.offset : this.#offset + error * 0.3;
  }

  get ready() {
    return this.#offset !== null;
  }

  /** Milliseconds since the Unix epoch, as the server sees it. */
  now() {
    return performance.now() + (this.#offset ?? performance.timeOrigin);
  }
}
