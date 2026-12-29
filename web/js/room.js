import { Clock } from './clock.js';

/** Without a word from the server for this long, the connection is dead even if it looks open. */
const PATIENCE = 10_000;
/** How often this device shows that it is still there. */
const SIGN_OF_LIFE = 4000;
/**
 * How often it checks its clock. All devices do it at the same moment, so that a server which
 * sleeps between messages, like the one on Cloudflare, only has to wake up once.
 */
const CLOCK_CHECK = 60_000;

/**
 * A live connection to a room.
 *
 * It reconnects on its own. The server always sends the whole state of the room, so there is
 * never anything to catch up on. Fires `welcome`, `change`, `tap`, `signal` and `connection`.
 */
export class Room extends EventTarget {
  clock = new Clock();
  connected = false;
  /** This device's id in the room. */
  id = null;
  /** The cells of this screen's two tags. */
  tags = [];
  /** The latest `room` message, see `View` in `crates/room/src/wall.rs`. */
  state = null;

  #url;
  #hello;
  #socket = null;
  #heard = 0;
  #signed = 0;
  #checked = 0;
  #failures = 0;
  #retry = 0;

  /**
   * @param {string} name
   * @param {() => object} hello what to introduce this device with, asked for on every connection
   */
  constructor(name, hello) {
    super();
    const secure = location.protocol === 'https:' ? 'wss' : 'ws';
    this.#url = `${secure}://${location.host}/ws/${encodeURIComponent(name)}`;
    this.#hello = hello;
    this.#connect();
    setInterval(() => this.#check(), 1000);
    // A phone that wakes up should not have to wait for the next check.
    addEventListener('online', () => this.#check());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.#check();
    });
  }

  send(message) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /**
   * Sends a message that must not get lost. While a phone's camera is open its pages stand still,
   * and afterwards a connection can look fine although the other end has long hung up.
   */
  async deliver(message) {
    while (!(await this.#answers())) this.#reconnect();
    this.send(message);
  }

  /** Whether the server reacts within two seconds. */
  #answers() {
    return new Promise((resolve) => {
      const finish = (answered) => {
        clearTimeout(timer);
        this.removeEventListener('pong', heard);
        resolve(answered);
      };
      const heard = () => finish(true);
      const timer = setTimeout(() => finish(false), 2000);
      this.addEventListener('pong', heard);
      this.#ping();
    });
  }

  #reconnect() {
    this.#socket.onclose = null;
    this.#socket.close();
    this.#setConnected(false);
    this.#connect();
  }

  #connect() {
    clearTimeout(this.#retry);
    const socket = new WebSocket(this.#url);
    this.#socket = socket;
    this.#heard = performance.now();
    socket.onopen = () => {
      this.send({ t: 'hello', ...this.#hello() });
      this.#checkClock(10); // Gets it right before anything moves.
    };
    socket.onmessage = ({ data }) => {
      this.#heard = performance.now();
      if (data !== 'pong') this.#hear(JSON.parse(data));
    };
    socket.onclose = () => {
      if (socket !== this.#socket) return;
      this.#setConnected(false);
      const wait = Math.min(300 * 2 ** this.#failures++, 5000);
      this.#retry = setTimeout(() => this.#connect(), wait);
    };
  }

  #check() {
    const now = performance.now();
    if (now - this.#heard > PATIENCE) {
      this.#reconnect();
    } else if (this.connected && now - this.#signed > SIGN_OF_LIFE) {
      this.#signed = now;
      this.#socket.send('ping');
    }
    const minute = Math.floor(this.clock.now() / CLOCK_CHECK);
    if (this.connected && minute !== this.#checked) this.#checkClock(4);
  }

  /** Asks for the time a few times in a row. The quickest answer will be the best. */
  #checkClock(times) {
    this.#checked = Math.floor(this.clock.now() / CLOCK_CHECK);
    for (let i = 0; i < times; i++) setTimeout(() => this.#ping(), i * 60);
  }

  #ping() {
    this.send({ t: 'ping', sent: performance.now() });
  }

  #hear(message) {
    switch (message.t) {
      case 'pong':
        this.clock.add(message.sent, performance.now(), message.at);
        this.#emit('pong');
        break;
      case 'welcome':
        this.id = message.id;
        this.tags = message.tags;
        this.#failures = 0;
        this.#setConnected(true);
        this.#emit('welcome');
        break;
      case 'room':
        this.state = message;
        this.#emit('change', message);
        break;
      default:
        this.#emit(message.t, message);
    }
  }

  #setConnected(connected) {
    if (this.connected === connected) return;
    this.connected = connected;
    this.#emit('connection', connected);
  }

  #emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }
}
