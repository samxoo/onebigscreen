import assert from 'node:assert/strict';
import test from 'node:test';

/** A server that a test can kill without the client noticing, like a phone that was asleep. */
class FakeSocket {
  static OPEN = 1;
  static all = [];
  readyState = 1;
  sent = [];
  alive = true;

  constructor() {
    FakeSocket.all.push(this);
    queueMicrotask(() => this.onopen?.());
  }

  send(text) {
    if (text === 'ping') return;
    const message = JSON.parse(text);
    this.sent.push(message);
    if (!this.alive) return;
    if (message.t === 'hello') this.reply({ t: 'welcome', id: 1000, tags: [] });
    if (message.t === 'ping') this.reply({ t: 'pong', sent: message.sent, at: 1e12 });
  }

  reply(message) {
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(message) }));
  }

  close() {
    this.readyState = 3;
  }
}

test('a message arrives even if the connection died unnoticed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  Object.assign(globalThis, {
    WebSocket: FakeSocket,
    location: { protocol: 'http:', host: 'localhost' },
    addEventListener() {},
    document: { addEventListener() {}, visibilityState: 'visible' },
  });
  const { Room } = await import('../../web/js/room.js');
  const room = new Room('home', () => ({ role: 'remote' }));
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  await settle();
  assert.ok(room.connected);

  FakeSocket.all[0].alive = false;
  const delivery = room.deliver({ t: 'layout' });
  t.mock.timers.tick(2001); // No answer. It gives up on this connection and opens another.
  await settle();
  t.mock.timers.tick(2001);
  await settle();
  await delivery;
  const got = FakeSocket.all.map((socket) => socket.sent.some(({ t: kind }) => kind === 'layout'));
  assert.equal(got[0], false);
  assert.ok(got.includes(true), 'the layout reached a connection that works');
});
