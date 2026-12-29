import rules from './room.wasm';

const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];

/**
 * The rules of a room: `crates/room`, compiled for JavaScript.
 *
 * `join`, `hear` and `leave` answer with `{ seat, send, changed }`, where `send` is a list of
 * `{ to, text }` and `to` is null if a text is for everyone.
 */
export class Party {
  #rules = new WebAssembly.Instance(rules).exports;

  /** @param {string | undefined} saved what `save` returned earlier */
  constructor(saved, now) {
    this.#rules.start(...this.#write(saved ?? ''), now);
  }

  join(hello) {
    return JSON.parse(this.#read(this.#rules.join(...this.#write(hello))));
  }

  hear(id, message, now) {
    return JSON.parse(this.#read(this.#rules.hear(id, ...this.#write(message), now)));
  }

  leave({ id, session }, now) {
    return JSON.parse(this.#read(this.#rules.leave(id, session, now)));
  }

  save() {
    return this.#read(this.#rules.save());
  }

  #write(text) {
    const bytes = encoder.encode(text);
    const address = this.#rules.reserve(bytes.length);
    new Uint8Array(this.#rules.memory.buffer, address, bytes.length).set(bytes);
    return [address, bytes.length];
  }

  /** Reads a text that has its length in front of it. */
  #read(address) {
    const { buffer } = this.#rules.memory;
    const length = new DataView(buffer).getUint32(address, true);
    return decoder.decode(new Uint8Array(buffer, address + 4, length));
  }
}
