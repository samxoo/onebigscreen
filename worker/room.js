import { DurableObject } from 'cloudflare:workers';
import { Party } from './party.js';

/** Devices give a sign of life every few seconds. One that is silent for this long is gone. */
const PATIENCE = 20_000;
/** How long an empty room remembers its wall. */
const EMPTY_ROOM = 30 * 60_000;

/**
 * One room.
 *
 * Cloudflare takes it out of memory whenever nobody has said anything for a while, which costs
 * nothing, and brings it back with the next message. The connections stay open all the time. So
 * everything that matters is in the storage or attached to a socket.
 */
export class Room extends DurableObject {
  #party;
  /** The socket of every device, by its id. */
  #sockets = new Map();

  constructor(state, env) {
    super(state, env);
    this.#party = new Party(state.storage.kv.get('party'), Date.now());
    for (const socket of state.getWebSockets()) {
      const seat = socket.deserializeAttachment();
      if (seat) this.#sockets.set(seat.id, socket);
    }
    // Signs of life are answered without waking the room up.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  fetch() {
    const { 0: theirs, 1: ours } = new WebSocketPair();
    this.ctx.acceptWebSocket(ours);
    return new Response(null, { status: 101, webSocket: theirs });
  }

  webSocketMessage(socket, message) {
    if (typeof message !== 'string') return;
    const now = Date.now();
    const seat = socket.deserializeAttachment();
    if (!seat) this.#join(socket, message, now);
    else if (this.#sockets.get(seat.id) === socket)
      this.#act(this.#party.hear(seat.id, message, now));
    this.#sweep(now);
  }

  webSocketClose(socket) {
    this.#leave(socket, Date.now());
  }

  webSocketError(socket) {
    this.#leave(socket, Date.now());
  }

  async alarm() {
    if (this.ctx.getWebSockets().length === 0) await this.ctx.storage.deleteAll();
  }

  #join(socket, hello, now) {
    const answer = this.#party.join(hello);
    if (!answer.seat) {
      socket.close(1013, 'There is no space left in this room');
      return;
    }
    socket.serializeAttachment({ ...answer.seat, joined: now });
    const earlier = this.#sockets.get(answer.seat.id);
    this.#sockets.set(answer.seat.id, socket);
    earlier?.close(1000, 'This device is back on a new connection');
    this.#act(answer);
  }

  #leave(socket, now) {
    const seat = socket.deserializeAttachment();
    if (!seat) return;
    if (this.#sockets.get(seat.id) === socket) this.#sockets.delete(seat.id);
    this.#act(this.#party.leave(seat, now));
    if (this.#sockets.size === 0) this.ctx.storage.setAlarm(now + EMPTY_ROOM);
  }

  #act({ send, changed }) {
    for (const { to, text } of send) {
      const receivers = to === null ? this.#sockets.values() : [this.#sockets.get(to)];
      for (const socket of receivers) {
        try {
          socket?.send(text);
        } catch {
          // It is closing. `webSocketClose` does the rest.
        }
      }
    }
    if (changed) this.ctx.storage.kv.put('party', this.#party.save());
  }

  /** Says goodbye to phones that disappeared without hanging up. */
  #sweep(now) {
    for (const socket of this.#sockets.values()) {
      const { joined } = socket.deserializeAttachment();
      const heard = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? joined;
      if (now - Math.max(heard, joined) < PATIENCE) continue;
      socket.close(1001, 'Not a sign of life');
      this.#leave(socket, now);
    }
  }
}
