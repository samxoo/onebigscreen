/**
 * The line that says what is going on: the answer to the last thing that was done on this
 * device, or else a summary of the room.
 */
export class Status {
  #element;
  #room;
  #answer = null;
  #before = {};

  /**
   * @param {HTMLElement} element
   * @param {import('./room.js').Room} room
   */
  constructor(element, room) {
    this.#element = element;
    this.#room = room;
    room.addEventListener('connection', () => this.#render());
    room.addEventListener('change', ({ detail: { phase } }) => {
      const now = { phase, count: this.#online.length };
      const retake = phase === 'photo' && this.#before.phase !== 'photo';
      if (retake || now.count !== this.#before.count) this.#answer = null;
      this.#before = now;
      this.#render();
    });
    // Waiting for a video ends without any message if it takes too long.
    setInterval(() => this.#render(), 1000);
  }

  tell(text) {
    this.#answer = { text };
    this.#render();
  }

  complain(text) {
    this.#answer = { text, problem: true };
    this.#render();
  }

  /** Goes back to the summary. */
  clear() {
    this.#answer = null;
    this.#render();
  }

  get #online() {
    return this.#room.state?.screens.filter((screen) => screen.online) ?? [];
  }

  #render() {
    const { text, problem } = this.#room.connected
      ? (this.#answer ?? { text: this.#summary() })
      : { text: 'Connecting' };
    this.#element.textContent = text;
    this.#element.classList.toggle('problem', Boolean(problem));
  }

  #summary() {
    const screens = this.#online;
    if (screens.length === 0) return 'Waiting for the first screen';
    const count = screens.length === 1 ? '1 screen' : `${screens.length} screens`;
    const { phase, loading, since } = this.#room.state;
    if (phase === 'photo') return `${count} ready for the photo`;
    if (loading && this.#room.clock.now() < since) {
      const loaded = screens.filter((screen) => screen.ready).length;
      return `Loading the video. ${loaded} of ${count} have it.`;
    }
    const late = screens.filter((screen) => !screen.map).length;
    if (late > 0) return `${late} of ${count} not on the wall yet. Take a new photo to add them.`;
    return `${count} showing one picture`;
  }
}
