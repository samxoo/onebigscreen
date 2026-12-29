import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Clock } from '../../web/js/clock.js';
import { parseYoutube } from '../../web/js/links.js';
import { tagSpots } from '../../web/js/markers.js';
import { apply, flatten, invert, multiply, scaling, shifting } from '../../web/js/matrix.js';

const close = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
const TILTED = [0.9, 0.2, 30, -0.1, 1.1, 12, 2e-4, -1e-4, 1];

test('a map and its inverse cancel out', () => {
  const same = multiply(TILTED, invert(TILTED));
  const { x, y } = apply(same, 123, 45);
  close(x, 123);
  close(y, 45);
});

test('the last map is applied first', () => {
  const { x, y } = apply(multiply(shifting(10, 0), scaling(2)), 5, 7);
  assert.deepEqual([x, y], [20, 14]);
});

test('without perspective, a flattened map is exact at its point and close nearby', () => {
  const [a, b, c, d, e, f] = flatten(TILTED, 200, 100);
  const at = (x, y) => [a * x + c * y + e, b * x + d * y + f];
  const exact = apply(TILTED, 200, 100);
  close(at(200, 100)[0], exact.x);
  close(at(200, 100)[1], exact.y);
  close(at(204, 98)[0], apply(TILTED, 204, 98).x, 0.02);
});

test('the clock trusts the quickest answer', () => {
  const clock = new Clock();
  const truth = 5_000_000;
  // Slow answers are delayed on the way back only, which is the worst case.
  for (const delay of [80, 3, 120, 45]) {
    const sent = performance.now();
    clock.add(sent, sent + 2 + delay, truth + sent + 1);
  }
  close(clock.now() - performance.now(), truth, 3);
});

test('tags fit on every screen and leave a margin of one cell', () => {
  for (const [w, h] of [
    [390, 844],
    [844, 390],
    [1440, 900],
    [768, 1024],
    [320, 320],
    [360, 560],
  ]) {
    const [first, second] = tagSpots(w, h);
    for (const { x, y, side } of [first, second]) {
      const cell = side / 8;
      assert.ok(Number.isInteger(cell) && cell >= 8);
      assert.ok(Math.min(x, y, w - x - side, h - y - side) >= cell - 1, `${w}×${h}`);
    }
    const gap = Math.max(second.x - first.x, second.y - first.y) - first.side;
    assert.ok(gap >= first.side / 8, 'the tags are apart');
  }
});

test('any YouTube link is understood', () => {
  const video = 'aqz-KE-bpKQ';
  const links = {
    [video]: 0,
    [`https://www.youtube.com/watch?v=${video}`]: 0,
    [`https://m.youtube.com/watch?app=desktop&v=${video}&t=1m30s`]: 90,
    [`youtu.be/${video}?t=42`]: 42,
    [`https://youtube.com/shorts/${video}?feature=share`]: 0,
    [`https://www.youtube.com/live/${video}?t=1h0m5s`]: 3605,
    [`https://www.youtube-nocookie.com/embed/${video}?start=7`]: 7,
  };
  for (const [link, position] of Object.entries(links)) {
    assert.deepEqual(parseYoutube(link), { video, position }, link);
  }
  for (const other of [
    '',
    'cats',
    'https://vimeo.com/12345678901',
    'https://youtube.com/@someone',
  ]) {
    assert.equal(parseYoutube(other), null, other);
  }
});

test('compiled files do not tell whose computer they come from', () => {
  for (const file of ['web/vision.wasm', 'worker/room.wasm']) {
    const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'latin1');
    assert.doesNotMatch(text, /\/(Users|home)\/[^\0]{0,60}/, file);
  }
});
