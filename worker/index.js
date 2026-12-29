/**
 * OneBigScreen on Cloudflare. Does the same as the server in `src/`.
 *
 * Cloudflare hands out the files in `web/` by itself. What is left are the front door, the rooms
 * and the uploads.
 */

import headers from '../src/headers.json';

export { Room } from './room.js';
export { Upload } from './upload.js';

/** No vowels, so no words, and nothing that is easily mistaken for something else. */
const LETTERS = 'bcdfghjkmnpqrstvwxz';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, place, name = ''] = url.pathname.split('/');
    switch (place) {
      case '':
        return Response.redirect(`${url.origin}/r/${roomCode()}?as=remote`, 303);
      case 'r':
        return page(request, env, '/index.html');
      case 'table':
        return page(request, env, '/table.html');
      case 'ws':
        return connect(request, env, name);
      case 'media':
        if (request.method === 'GET') return download(request, env, name);
        break;
      case 'api':
        if (name === 'media' && request.method === 'PUT') return upload(request, env);
        if (name === 'lan') return Response.json({ url: null });
    }
    return new Response('Not found', { status: 404 });
  },
};

function roomCode() {
  const random = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(random, (byte) => LETTERS[byte % LETTERS.length]).join('');
}

async function page(request, env, file) {
  const wanted = new Request(new URL(file, request.url), { headers: request.headers });
  const found = await env.ASSETS.fetch(wanted);
  const answer = new Response(found.body, found);
  for (const [header, value] of Object.entries(headers)) answer.headers.set(header, value);
  return answer;
}

function connect(request, env, room) {
  const url = new URL(request.url);
  // Browsers let any website open a WebSocket to any server. Only our own pages may.
  const origin = request.headers.get('Origin');
  if (origin && URL.parse(origin)?.host !== url.host) return new Response(null, { status: 403 });
  if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 426 });
  if (!/^[\w-]{1,32}$/.test(room)) return new Response(null, { status: 404 });
  return env.ROOMS.getByName(room).fetch(request);
}

async function upload(request, env) {
  const id = env.UPLOADS.newUniqueId();
  const answer = await env.UPLOADS.get(id).fetch(request);
  return answer.ok ? Response.json({ id: id.toString() }) : answer;
}

function download(request, env, name) {
  let id;
  try {
    id = env.UPLOADS.idFromString(name);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  return env.UPLOADS.get(id).fetch(request);
}
