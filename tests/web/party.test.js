import assert from 'node:assert/strict';
import test from 'node:test';
import './cloudflare.js';

const { Party } = await import('../../worker/party.js');

const SCREEN = JSON.stringify({ t: 'hello', role: 'screen', key: 'a', w: 390, h: 800 });

test('texts of any length get in and out', () => {
  const party = new Party(undefined, 1);
  for (let length = 0; length < 3000; length += 7) {
    assert.equal(party.join('x'.repeat(length)).seat, null);
  }
  const { seat, send, changed } = party.join(SCREEN);
  assert.deepEqual([seat.id, changed], [0, true]);
  const [welcome, room] = send.map(({ to, text }) => ({ to, ...JSON.parse(text) }));
  assert.deepEqual([welcome.to, welcome.t, welcome.tags.length], [0, 'welcome', 2]);
  assert.deepEqual([room.to, room.t, room.screens.length], [null, 'room', 1]);
});

test('a room that was put to sleep goes on where it stopped', () => {
  const party = new Party(undefined, 1);
  const { seat } = party.join(SCREEN);
  const map = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  party.hear(seat.id, JSON.stringify({ t: 'layout', width: 1500, screens: [{ id: 0, map }] }), 2);

  const woken = new Party(party.save(), 99);
  const { send } = woken.hear(seat.id, JSON.stringify({ t: 'fit', fill: false }), 100);
  const room = JSON.parse(send[0].text);
  assert.deepEqual([room.phase, room.fill, room.screens[0].map], ['show', false, map]);
  assert.equal(woken.leave(seat, 101).changed, true);
});

test('two rooms do not know of each other', () => {
  const [one, other] = [new Party(undefined, 1), new Party(undefined, 1)];
  one.join(SCREEN);
  const { send } = other.join(JSON.stringify({ t: 'hello', role: 'remote' }));
  assert.equal(JSON.parse(send[1].text).screens.length, 0);
});
