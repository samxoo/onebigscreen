/**
 * Draws the film in the README. Not in git: see `.git/info/exclude`.
 *
 *   FRAMES=/some/folder node scripts/make-film.js      600 frames in 4K, about five minutes
 *   node scripts/make-film.js 1 7.5                    only pictures of those seconds
 *
 * Then, in that folder (Safari only keeps up if there are many key frames):
 *   ffmpeg -framerate 30 -i %05d.jpg -vf scale=1600:-2:flags=lanczos,format=yuv420p -c:v libsvtav1 \
 *     -preset 5 -crf 33 -g 12 -svtav1-params hierarchical-levels=3 -loop 0 docs/film.avif
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../tests/e2e/browser.js';

const [FPS, LENGTH, WORKERS] = [30, 20, 3];
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };

const root = new URL('..', import.meta.url);
const server = createServer(({ url }, response) => {
  const file = url.startsWith('/film/') ? `scripts${url}` : `web${url}`;
  try {
    const bytes = readFileSync(new URL(file, root));
    response.setHeader('Content-Type', TYPES[file.split('.').pop()] ?? 'application/octet-stream');
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, resolve));
const address = `http://localhost:${server.address().port}/film/index.html`;
/** With FRAMES=<folder>, the frames stay there, and nothing is encoded. */
const folder = process.env.FRAMES ?? mkdtempSync(join(tmpdir(), 'onebigscreen-film-'));

/** Draws the given moments in a browser of its own. */
async function draw(moments, name) {
  const browser = await launch();
  const page = await browser.open(address, { width: 1280, height: 720, density: 3 });
  await page.until(() => globalThis.ready);
  for (const moment of moments) {
    await page.run((t) => globalThis.render(t), moment);
    writeFileSync(name(moment), await page.picture({ format: 'jpeg', quality: 95 }));
  }
  if (page.errors.length > 0) console.error(page.errors);
  await browser.close();
}

const stills = process.argv.slice(2).map(Number);
if (stills.length > 0) {
  await draw(stills, (t) => `still-${t}.jpg`);
} else {
  const frame = (t) => join(folder, `${String(Math.round(t * FPS)).padStart(5, '0')}.jpg`);
  const all = Array.from({ length: LENGTH * FPS }, (_, i) => i / FPS);
  const share = Math.ceil(all.length / WORKERS);
  const parts = Array.from({ length: WORKERS }, (_, i) => all.slice(i * share, (i + 1) * share));
  await Promise.all(parts.map((moments) => draw(moments, frame)));
  if (process.env.FRAMES) process.exit(0);
  const ffmpeg = (...args) =>
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-framerate',
      `${FPS}`,
      '-i',
      join(folder, '%05d.jpg'),
      ...args,
    ]);
  ffmpeg(
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    'docs/film.mp4',
  );
  ffmpeg(
    '-vf',
    'fps=20,scale=960:-2:flags=lanczos',
    '-loop',
    '0',
    '-quality',
    '60',
    '-compression_level',
    '5',
    'docs/film.webp',
  );
}
if (!process.env.FRAMES) rmSync(folder, { recursive: true, force: true }); // Only what it made itself.
process.exit(0);
