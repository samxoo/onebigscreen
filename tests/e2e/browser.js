/**
 * Drives a real browser over the DevTools protocol, without any packages.
 *
 * Uses the browser in `$BROWSER`, or the first Chromium-based one it finds.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSERS = [
  process.env.BROWSER,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Comet.app/Contents/MacOS/Comet',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function launch() {
  const path = BROWSERS.find((candidate) => candidate && existsSync(candidate));
  if (!path) throw new Error('No browser found. Set $BROWSER to one based on Chromium.');
  const profile = mkdtempSync(join(tmpdir(), 'onebigscreen-e2e-'));
  const process_ = spawn(path, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    '--enable-unsafe-swiftshader', // Draws without a graphics card, as on a build server.
    '--autoplay-policy=no-user-gesture-required',
    '--auto-select-desktop-capture-source=OneBigScreen',
    '--auto-select-tab-capture-source-by-title=OneBigScreen',
    'about:blank',
  ]);
  const address = await new Promise((resolve, reject) => {
    let output = '';
    process_.stderr.on('data', (text) => {
      output += text;
      const match = /DevTools listening on (ws:\S+)/.exec(output);
      if (match) resolve(match[1]);
    });
    process_.on('exit', () => reject(new Error(`The browser quit:\n${output}`)));
  });

  const socket = new WebSocket(address);
  await new Promise((resolve) => (socket.onopen = resolve));
  const waiting = new Map();
  /** Errors that pages logged, by session. */
  const errors = new Map();
  let last = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(data);
    if (id) {
      const { resolve, reject } = waiting.get(id);
      waiting.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    } else if (method === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails;
      errors.get(sessionId)?.push(exception?.description ?? text);
    }
  };
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      waiting.set(++last, { resolve, reject });
      socket.send(JSON.stringify({ id: last, method, params, sessionId }));
    });

  return {
    /** Opens a page that is `width` × `height` CSS pixels large. */
    async open(url, { width = 1400, height = 900, density = 1, phone = false } = {}) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      errors.set(sessionId, []);
      const page = new Page(
        (method, params) => send(method, params, sessionId),
        errors.get(sessionId),
      );
      await page.send('Runtime.enable');
      await page.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: density,
        mobile: phone,
      });
      if (phone) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
      await page.send('Page.navigate', { url });
      return page;
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await new Promise((resolve) => process_.on('exit', resolve));
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

class Page {
  constructor(send, errors) {
    this.send = send;
    this.errors = errors;
  }

  /** Runs a function in the page, as if the user had just tapped somewhere. */
  async run(task, ...args) {
    const expression = `(${task})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
    return result.value;
  }

  /** Waits until a function in the page returns something truthy, and returns that. */
  async until(task, ...args) {
    let error;
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(50)) {
      try {
        const value = await this.run(task, ...args);
        if (value) return value;
      } catch (problem) {
        error = problem;
      }
    }
    const status = await this.run(() => document.body?.innerText.slice(0, 300)).catch(() => '');
    throw new Error(`Waited in vain for ${task}\n${error ?? ''}\nThe page says: ${status}`);
  }

  /** Makes this the visible tab. Browsers load no videos and share no screens in the others. */
  show() {
    return this.send('Page.bringToFront');
  }

  click(name) {
    return this.run((ref) => document.querySelector(`[data-ref=${ref}]`).click(), name);
  }

  async choose(name, ...files) {
    const { result } = await this.send('Runtime.evaluate', {
      expression: `document.querySelector('[data-ref=${name}]')`,
    });
    await this.send('DOM.setFileInputFiles', { objectId: result.objectId, files });
  }

  async picture(options = { format: 'png' }) {
    const { data } = await this.send('Page.captureScreenshot', options);
    return Buffer.from(data, 'base64');
  }
}
