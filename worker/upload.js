import { DurableObject } from 'cloudflare:workers';
import types from '../src/media-types.json';

const MEGABYTE = 1024 * 1024;
const MAX_SIZE = 50 * MEGABYTE;
/** Uploads are gone after a day. */
const LIFETIME = 24 * 3600_000;

/** One uploaded photo or video, kept in parts of a megabyte. */
export class Upload extends DurableObject {
  fetch(request) {
    return request.method === 'PUT' ? this.#save(request) : this.#load(request);
  }

  async #save(request) {
    const type = request.headers.get('Content-Type')?.split(';')[0].trim();
    if (!types.includes(type)) return new Response(null, { status: 415 });
    const { sql, kv } = this.ctx.storage;
    // Comes first, so that an upload that breaks off halfway is cleaned up as well.
    await this.ctx.storage.setAlarm(Date.now() + LIFETIME);
    sql.exec('CREATE TABLE parts (number INTEGER PRIMARY KEY, bytes BLOB)');
    let size = 0;
    let number = 0;
    const part = new Uint8Array(MEGABYTE);
    let filled = 0;
    const store = () => {
      sql.exec('INSERT INTO parts VALUES (?, ?)', number++, part.slice(0, filled));
      filled = 0;
    };
    for await (let chunk of request.body ?? []) {
      size += chunk.length;
      if (size > MAX_SIZE) {
        await this.ctx.storage.deleteAll();
        return new Response(null, { status: 413 });
      }
      while (chunk.length > 0) {
        const fits = chunk.subarray(0, MEGABYTE - filled);
        part.set(fits, filled);
        filled += fits.length;
        chunk = chunk.subarray(fits.length);
        if (filled === MEGABYTE) store();
      }
    }
    if (filled > 0) store();
    kv.put('file', { type, size });
    return new Response();
  }

  #load(request) {
    const { sql, kv } = this.ctx.storage;
    const file = kv.get('file');
    if (!file) return new Response('Not found', { status: 404 });
    const { type, size } = file;
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
    };

    // Safari only plays videos from servers that can send a part of a file.
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') ?? '');
    let [start, end] = [0, size];
    if (range && range[0] !== 'bytes=-') {
      const [, from, to] = range;
      if (from === '') start = Math.max(0, size - Number(to));
      else [start, end] = [Number(from), to === '' ? size : Math.min(size, Number(to) + 1)];
      if (start >= end) {
        const known = { 'Content-Range': `bytes */${size}` };
        return new Response(null, { status: 416, headers: known });
      }
      headers['Content-Range'] = `bytes ${start}-${end - 1}/${size}`;
    }
    headers['Content-Length'] = `${end - start}`;

    let at = start;
    const body = new ReadableStream({
      pull(controller) {
        if (at >= end) {
          controller.close();
          return;
        }
        const number = Math.floor(at / MEGABYTE);
        const { bytes } = sql.exec('SELECT bytes FROM parts WHERE number = ?', number).one();
        const offset = number * MEGABYTE;
        const piece = new Uint8Array(bytes).subarray(at - offset, end - offset);
        at += piece.length;
        controller.enqueue(piece);
      },
    });
    return new Response(body, { status: headers['Content-Range'] ? 206 : 200, headers });
  }

  alarm() {
    return this.ctx.storage.deleteAll();
  }
}
