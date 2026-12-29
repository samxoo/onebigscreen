/**
 * The whole thing in real browsers: `cargo build && npm run e2e`. With `BASE=http://…`, it tests
 * a server that is already running, such as the one of `npm run dev`.
 *
 * The screens are the pretend devices of the `/table` page. The photo is a picture of that page,
 * seen from an angle, out of focus and compressed. Only the camera itself is missing.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { apply } from '../../web/js/matrix.js';
import { launch, sleep } from './browser.js';

const DEVICES = 8;
const files = mkdtempSync(join(tmpdir(), 'onebigscreen-photos-'));
let server;
let base;
let browser;
let table;
let phone;
/** What the server says about the room, straight from the source. */
let room;

before(async () => {
  base = process.env.BASE ?? (await startServer());
  browser = await launch();
  table = await browser.open(`${base}/table`);
  const name = await table.until(
    () => document.querySelector('iframe')?.src.match(/\/r\/([\w-]+)/)?.[1],
  );
  room = watchRoom(name);
  await table.until((count) => document.querySelectorAll('.shapes li').length === count, DEVICES);
  phone = await browser.open(`${base}/r/${name}`, {
    width: 390,
    height: 760,
    density: 2,
    phone: true,
  });
});

after(async () => {
  await browser?.close();
  server?.kill();
  rmSync(files, { recursive: true, force: true });
});

function startServer() {
  const program = process.env.SERVER ?? 'target/debug/onebigscreen';
  server = spawn(program, ['--port', '0', '--no-open']);
  return new Promise((resolve, reject) => {
    server.stdout.on('data', (text) => {
      const match = /http:\/\/localhost:\d+/.exec(text);
      if (match) resolve(match[0]);
    });
    server.on('error', reject);
  });
}

function watchRoom(name) {
  const socket = new WebSocket(`${base.replace('http', 'ws')}/ws/${name}`);
  const watched = { state: null, say: (message) => socket.send(JSON.stringify(message)) };
  socket.onopen = () => socket.send(JSON.stringify({ t: 'hello', role: 'remote' }));
  socket.onmessage = ({ data }) => {
    if (data === 'pong') return;
    const message = JSON.parse(data);
    if (message.t === 'room') watched.state = message;
  };
  setInterval(() => socket.send('ping'), 4000).unref();
  watched.until = async (test) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(30)) {
      if (watched.state && test(watched.state)) return watched.state;
    }
    throw new Error(`The room never got there: ${test}\n${JSON.stringify(watched.state)}`);
  };
  return watched;
}

/** Turns a picture of the table into the photo of somebody in a hurry. */
async function photograph() {
  const picture = await table.picture({ format: 'png' });
  const scene = await browser.open('about:blank', { width: 1500, height: 1100, density: 1.5 });
  await scene.run(
    (source) => {
      document.body.style = 'margin: 0; background: #2b2622; overflow: hidden; perspective: 1500px';
      const image = document.body.appendChild(new Image());
      image.style = `width: 1400px; transform-origin: 40% 50%; filter: blur(1px) brightness(0.8);
      transform: translate(70px, 90px) rotateX(28deg) rotateY(-9deg) rotateZ(-14deg)`;
      image.src = source;
      return image.decode();
    },
    `data:image/png;base64,${picture.toString('base64')}`,
  );
  const path = join(files, 'photo.jpg');
  writeFileSync(path, await scene.picture({ format: 'jpeg', quality: 55 }));
  await scene.send('Page.close');
  return path;
}

test('a phone finds every screen in a bad photo', async (t) => {
  await phone.until(() => document.querySelector('.join'));
  await phone.click('remote');
  await phone.until(() => document.querySelector('.status')?.textContent.startsWith('8 screens'));
  await phone.choose('camera', await photograph());
  const { screens } = await room.until((state) => state.phase === 'show');
  assert.equal(screens.filter((screen) => screen.map).length, DEVICES);
  const status = await phone.run(() => document.querySelector('.status').textContent);
  assert.equal(status, 'Found all 8 screens');

  // Where the devices really are, in pixels of the table.
  const truth = await table.run(() =>
    [...document.querySelectorAll('.device iframe')].map((frame) => {
      const m = new DOMMatrix(getComputedStyle(frame.parentElement).transform).translate(18, 18);
      return {
        w: frame.width * 1,
        h: frame.height * 1,
        map: [m.a, m.c, m.e, m.b, m.d, m.f, 0, 0, 1],
      };
    }),
  );
  const ids = await table.run(() =>
    [...document.querySelectorAll('.device iframe')].map((_, i) => i),
  );
  const pairs = screens.flatMap((screen) => {
    // Devices join in any order, so match them by where they ended up.
    const candidates = ids.filter((i) => truth[i].w === screen.w);
    return { screen, candidates };
  });
  const { worst, mean } = bestMatch(pairs, truth);
  t.diagnostic(`misplaced by ${mean.toFixed(2)} pixels on average, ${worst.toFixed(2)} at worst`);
  assert.ok(worst < 1.5, `a corner is off by ${worst.toFixed(2)} pixels`);
});

/** Compares two layouts up to position, rotation and size, for the best assignment of devices. */
function bestMatch(pairs, truth) {
  const corners = ({ map, w, h }) =>
    [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ].map(([x, y]) => apply(map, x, y));
  let best = { worst: Infinity };
  // Two devices fix the frame. Then every other one has to be where a real one is.
  const [a, b] = pairs.filter(({ screen }) => screen.w > 400);
  for (const i of a.candidates) {
    for (const j of b.candidates) {
      if (i === j) continue;
      const seen = [...corners(a.screen), ...corners(b.screen)];
      const real = [...corners(truth[i]), ...corners(truth[j])];
      let fit = similarity(seen, real);
      let matched = [];
      for (let round = 0; round < 2; round++) {
        matched = pairs.map(({ screen, candidates }) => {
          const at = corners(screen).map(fit);
          const options = candidates.map((k) => ({
            at: corners(screen),
            real: corners(truth[k]),
            off: Math.max(
              ...corners(truth[k]).map((p, n) => Math.hypot(p.x - at[n].x, p.y - at[n].y)),
            ),
          }));
          return options.sort((p, q) => p.off - q.off)[0];
        });
        fit = similarity(
          matched.flatMap((m) => m.at),
          matched.flatMap((m) => m.real),
        );
      }
      const off = matched.flatMap((m) =>
        m.at.map((p, n) => Math.hypot(fit(p).x - m.real[n].x, fit(p).y - m.real[n].y)),
      );
      const worst = Math.max(...off);
      if (worst < best.worst) best = { worst, mean: off.reduce((x, y) => x + y) / off.length };
    }
  }
  return best;
}

function similarity(from, to) {
  const mean = (points) => ({
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  });
  const [f, t] = [mean(from), mean(to)];
  let [a, b, spread] = [0, 0, 0];
  from.forEach((p, i) => {
    const [x, y, u, v] = [p.x - f.x, p.y - f.y, to[i].x - t.x, to[i].y - t.y];
    a += x * u + y * v;
    b += x * v - y * u;
    spread += x * x + y * y;
  });
  [a, b] = [a / spread, b / spread];
  return (p) => ({
    x: a * (p.x - f.x) - b * (p.y - f.y) + t.x,
    y: b * (p.x - f.x) + a * (p.y - f.y) + t.y,
  });
}

test('an uploaded video plays in step', async (t) => {
  await phone.choose('mediaFile', fileURLToPath(new URL('clip.webm', import.meta.url)));
  await table.show();
  await room.until((state) => state.scene.kind === 'video' && !state.loading);
  await sleep(2500);
  const spread = await table.run(async () => {
    const videos = [...document.querySelectorAll('.device iframe')].map((frame) =>
      frame.contentDocument.querySelector('video'),
    );
    const spreads = [];
    for (let i = 0; i < 20; i++) {
      const times = videos.map((video) => video.currentTime);
      spreads.push(Math.max(...times) - Math.min(...times));
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return spreads.sort((a, b) => a - b)[10];
  });
  t.diagnostic(`screens are ${Math.round(spread * 1000)} ms apart`);
  assert.ok(spread < 0.08);
});

test('a shared screen reaches every device', async () => {
  await table.click('share');
  await room.until((state) => state.scene.kind === 'share');
  await table.until(() =>
    [...document.querySelectorAll('.device iframe')].every(
      (frame) => frame.contentDocument.querySelector('video')?.videoWidth > 0,
    ),
  );
  await table.click('share'); // Now the button stops it.
  await room.until((state) => state.scene.kind === 'aquarium');
});

test('a phone that reloads is back in its place without a new photo', async () => {
  const id = room.state.screens[0].id;
  const map = room.state.screens[0].map;
  await table.run(() =>
    document.querySelectorAll('.device iframe').forEach((frame) => {
      frame.contentWindow.location.reload();
    }),
  );
  await room.until((state) => state.screens.some((screen) => !screen.online));
  const { screens } = await room.until((state) => state.screens.every((screen) => screen.online));
  assert.deepEqual(screens.find((screen) => screen.id === id).map, map);
  await table.until(() =>
    [...document.querySelectorAll('.device iframe')].every(
      (frame) => frame.contentDocument.querySelector('.window')?.hidden === false,
    ),
  );
});

test('a phone that joins stays awake', async () => {
  const joined = await browser.open(`${base}/r/early`, { width: 390, height: 760, phone: true });
  await joined.until(() => document.querySelector('.join'));
  // As on a home network, where pages have no wake lock because they come without HTTPS.
  await joined.run(() => delete Navigator.prototype.wakeLock);
  await joined.click('join');
  await joined.until(() => document.querySelector('.hint')?.textContent);
  await joined.until(() => document.querySelector('.awake')?.currentTime > 0.3);
  assert.deepEqual(joined.errors, []);
});

test('screens keep up with somebody in a hurry', async () => {
  // Every scene is still loading when the next message comes in.
  const until = Date.now() + 60_000;
  for (const scene of [
    { kind: 'text', text: 'Hi' },
    { kind: 'countdown', until, text: 'Now' },
    { kind: 'image', media: 'missing' },
    { kind: 'text', text: 'There' },
  ]) {
    room.say({ t: 'show', scene });
    room.say({ t: 'fit', fill: false });
    room.say({ t: 'tap', x: 100, y: 100 });
    room.say({ t: 'fit', fill: true });
  }
  await sleep(1000);
  const shown = await table.run(() =>
    [...document.querySelectorAll('.device iframe')].map((frame) =>
      [...frame.contentDocument.querySelector('.stage').children].map((it) => it.tagName).join(),
    ),
  );
  assert.deepEqual(new Set(shown), new Set(['CANVAS']));
});

test('nothing went wrong unnoticed', () => {
  assert.deepEqual([...table.errors, ...phone.errors], []);
});
