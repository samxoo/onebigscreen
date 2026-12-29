import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import './cloudflare.js';

const { default: worker, Upload } = await import('../../worker/index.js');

const MEGABYTE = 1024 * 1024;

/** The storage of an object on Cloudflare, as far as uploads use it. */
class Storage {
  #values = new Map();
  #database = new DatabaseSync(':memory:');
  alarm = null;
  kv = {
    get: (key) => this.#values.get(key),
    put: (key, value) => this.#values.set(key, value),
  };
  sql = {
    exec: (query, ...values) => {
      const rows = this.#database.prepare(query).all(...values);
      return { one: () => rows[0] };
    },
  };

  async setAlarm(time) {
    this.alarm = time;
  }

  async deleteAll() {
    this.#values.clear();
    this.#database = new DatabaseSync(':memory:');
    this.alarm = null;
  }
}

function emptyUpload() {
  const storage = new Storage();
  const upload = new Upload({ storage }, {});
  const send = (method, headers, body) =>
    upload.fetch(new Request('https://wall.example/', { method, headers, body, duplex: 'half' }));
  return {
    storage,
    put: (body, type = 'video/mp4') => send('PUT', { 'Content-Type': type }, body),
    get: (range) => send('GET', range ? { Range: range } : {}),
  };
}

test('uploads come back whole and in parts', async () => {
  const { put, get } = emptyUpload();
  const file = Uint8Array.from({ length: 2.5 * MEGABYTE }, (_, i) => i % 251);
  assert.equal((await put(file)).status, 200);

  const whole = await get();
  assert.deepEqual([whole.status, whole.headers.get('Content-Type')], [200, 'video/mp4']);
  assert.deepEqual(await whole.bytes(), file);

  const [size, seam] = [file.length, MEGABYTE];
  for (const [range, start, end] of [
    ['bytes=0-1', 0, 2],
    [`bytes=${seam - 5}-${seam + 4}`, seam - 5, seam + 5],
    [`bytes=${seam}-`, seam, size],
    ['bytes=-7', size - 7, size],
    [`bytes=${size - 3}-${size + 100}`, size - 3, size],
  ]) {
    const part = await get(range);
    assert.equal(part.status, 206, range);
    assert.equal(part.headers.get('Content-Range'), `bytes ${start}-${end - 1}/${size}`);
    assert.deepEqual(await part.bytes(), file.slice(start, end), range);
  }
  assert.equal((await get(`bytes=${size}-`)).status, 416);
});

test('uploads are limited', async () => {
  const { put, get, storage } = emptyUpload();
  assert.equal((await put('<script>', 'text/html')).status, 415);
  let left = 51;
  const huge = new ReadableStream({
    pull: (it) => (left-- > 0 ? it.enqueue(new Uint8Array(MEGABYTE)) : it.close()),
  });
  assert.equal((await put(huge)).status, 413);
  assert.deepEqual([(await get()).status, storage.alarm], [404, null], 'nothing is left of it');
});

test('an upload that breaks off does not stay forever', async () => {
  const { put, get, storage } = emptyUpload();
  const broken = new ReadableStream({
    start: (it) => it.enqueue(new Uint8Array(3 * MEGABYTE)),
    pull: (it) => it.error(new Error('The phone is gone')),
  });
  await assert.rejects(put(broken));
  assert.equal((await get()).status, 404);
  assert.ok(storage.alarm > Date.now());
});

test('other websites cannot connect', async () => {
  const room = { fetch: () => new Response('Welcome') };
  const connect = (headers) => {
    const request = new Request('https://wall.example/ws/abc', { headers });
    return worker.fetch(request, { ROOMS: { getByName: () => room } });
  };
  const Upgrade = 'websocket';
  assert.equal((await connect({ Upgrade, Origin: 'https://wall.example' })).status, 200);
  assert.equal((await connect({ Upgrade, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await connect({ Upgrade, Origin: 'null' })).status, 403);
  assert.equal((await connect({})).status, 426);
});

test('everyone who comes in gets a wall of their own', async () => {
  const enter = async () => {
    const answer = await worker.fetch(new Request('https://wall.example/'), {});
    assert.equal(answer.status, 303);
    return answer.headers.get('Location');
  };
  const [first, second] = [await enter(), await enter()];
  assert.match(first, /^https:\/\/wall\.example\/r\/[a-z]{6}\?as=remote$/);
  assert.notEqual(first, second);
});
