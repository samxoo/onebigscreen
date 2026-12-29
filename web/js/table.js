/**
 * A pretend table with pretend phones on it.
 *
 * Every device is a real screen page in a frame, and the photo goes through the same analysis as
 * a real one. So this is a demo for people with only one computer, and a test for everything
 * except the camera.
 */

import { refs } from './page.js';
import { startRemote } from './remote.js';

const TABLE = { width: 1240, height: 960 };
const BEZEL = 18;
/** Where each device lies, how it is turned, and the size of its screen in its own pixels. */
const DEVICES = [
  { x: 192, y: 274, turn: -4, w: 390, h: 800 },
  { x: 411, y: 278, turn: 3, w: 390, h: 800 },
  { x: 728, y: 272, turn: -2, w: 820, h: 800 },
  { x: 1046, y: 276, turn: 4, w: 390, h: 800 },
  { x: 292, y: 686, turn: 2, w: 820, h: 800 },
  { x: 609, y: 690, turn: -3, w: 390, h: 800 },
  { x: 828, y: 684, turn: 4, w: 390, h: 800 },
  { x: 1047, y: 690, turn: -5, w: 390, h: 800 },
];
/** How large one pixel of a device is on the table. */
const PIXEL = 0.46;

const room = `table-${Math.random().toString(36).slice(2, 10)}`;
const { tabletop, remote } = refs(document);

const devices = DEVICES.map((device, i) => {
  const box = document.createElement('div');
  box.className = 'device';
  const frame = document.createElement('iframe');
  // One computer plays all the videos here, and nobody sees the difference at this size.
  frame.src = `/r/${room}?key=${i}&quality=360`;
  frame.title = `Pretend device ${i + 1}`;
  Object.assign(frame, { width: device.w, height: device.h });
  frame.style.inset = `${BEZEL}px`;
  Object.assign(box.style, {
    width: `${device.w + 2 * BEZEL}px`,
    height: `${device.h + 2 * BEZEL}px`,
  });
  box.append(frame);
  tabletop.append(box);
  return { ...device, box, frame, at: new DOMMatrix() };
});

/** Lays the table out in the space there is. */
function arrange() {
  const { clientWidth, clientHeight } = tabletop;
  const scale = Math.min(clientWidth / TABLE.width, clientHeight / TABLE.height);
  const left = (clientWidth - TABLE.width * scale) / 2;
  const top = (clientHeight - TABLE.height * scale) / 2;
  for (const device of devices) {
    device.at = new DOMMatrix()
      .translate(left + device.x * scale, top + device.y * scale)
      .rotate(device.turn)
      .scale(PIXEL * scale)
      .translate(-device.w / 2, -device.h / 2);
    device.box.style.transform = device.at.translate(-BEZEL, -BEZEL);
  }
}
new ResizeObserver(arrange).observe(tabletop);

/** Draws what a camera above the table would see. */
async function takePhoto() {
  // Every device has to have joined, with its tags and nothing else on the screen.
  const ready = ({ frame }) => {
    const page = frame.contentDocument;
    return page?.querySelector('.hint')?.textContent && page.querySelector('.window').hidden;
  };
  for (let tries = 0; tries < 200 && !devices.every(ready); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  const density = 2;
  const photo = document.createElement('canvas');
  photo.width = tabletop.clientWidth * density;
  photo.height = tabletop.clientHeight * density;
  const pen = photo.getContext('2d');
  pen.fillStyle = '#80532f';
  pen.fillRect(0, 0, photo.width, photo.height);
  devices.forEach(({ frame, at, w, h }) => {
    pen.setTransform(new DOMMatrix().scale(density).multiply(at));
    pen.fillStyle = '#17121a';
    pen.fillRect(-BEZEL, -BEZEL, w + 2 * BEZEL, h + 2 * BEZEL);
    pen.drawImage(frame.contentDocument.querySelector('.tags'), 0, 0, w, h);
  });
  return photo;
}

// The remote is the same as on a phone, with its page taken from there too.
const index = await fetch('/index.html').then((response) => response.text());
const { content } = Object.assign(document.createElement('template'), { innerHTML: index });
document.head.append(...content.querySelectorAll('template'));
startRemote(remote, { room, takePhoto, quality: 360 });
