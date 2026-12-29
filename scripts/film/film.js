/**
 * The film at the top of the README, drawn one frame at a time.
 *
 * `render(seconds)` puts everything where it has to be at that moment. What the pretend phones
 * show comes from the app itself.
 */

import { apply, multiply, scaling, shifting } from '/js/matrix.js';
import { drawTags } from '/js/markers.js';
import { ease } from '/js/scenes/random.js';
import { Stage } from '/js/stage.js';
import { movie } from './movie.js';

export const LENGTH = 20;

const PIXEL = 0.4;
const BEZEL = 20;
/** Where each device lies, from the middle of the table, and what its owner likes. */
const DEVICES = [
  { x: -372, y: -172, turn: -5, w: 390, h: 800, body: '#17121a', wall: '#ff5d73', time: '9:41' },
  { x: -184, y: -166, turn: 3, w: 390, h: 800, body: '#f4f1ea', wall: '#2a6df4', time: '9:41' },
  { x: 92, y: -172, turn: -2, w: 820, h: 800, body: '#17121a', wall: '#12b886', time: '9:41' },
  { x: 372, y: -170, turn: 5, w: 390, h: 800, body: '#35cbe5', wall: '#ffb52e', time: '9:42' },
  { x: -284, y: 176, turn: 2, w: 820, h: 800, body: '#f4f1ea', wall: '#845ef7', time: '9:41' },
  { x: -8, y: 178, turn: -4, w: 390, h: 800, body: '#ffd21f', wall: '#0ca678', time: '9:40' },
  { x: 182, y: 172, turn: 5, w: 390, h: 800, body: '#17121a', wall: '#e64980', time: '9:41' },
  { x: 374, y: 178, turn: -4, w: 390, h: 800, body: '#ff7a14', wall: '#1c7ed6', time: '9:41' },
];
/** Tag cells to show. Any will do, nobody scans a film. */
const TAGS = [
  0x5d5bca469, 0x70d29b6c7, 0xbf2b716f, 0x5eb7f92b9, 0xdaa27fb8d, 0x3ed08d59c, 0x58a5f17b6,
  0x22af6aeaa, 0x2d2bae646, 0xad0e83a71, 0x9d30ff216, 0xf5ff07c95, 0x47e1dbe24, 0xe53dc6e19,
  0x928eb721e, 0x10bf7972f,
];

const CAPTIONS = [
  [0.2, 2.9, 'Put all your phones on a table'],
  [3.1, 5.0, 'Open one link'],
  [5.2, 7.9, 'Take one photo'],
  [8.3, 12.1, 'Now they are one big screen'],
  [12.3, 15.0, 'Watch videos on it'],
  [15.2, 18.1, 'Or count down to midnight'],
];
const [LINK, PHOTO, FLASH, FISH, MOVIE, COUNT, END] = [3.1, 5.0, 7.0, 7.2, 12.2, 15.1, 18.1];

const $ = (selector) => document.querySelector(selector);
const tabletop = $('.tabletop');
const [middleX, middleY] = [2000, 1500];
/** 0 before `from`, 1 after `to`, and in a straight line between them. */
const ramp = (t, from, to) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const mix = (a, b, share) => a + (b - a) * share;
/** Goes a little too far and comes back. */
const spring = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;

let now = 0;
const clock = { now: () => 1e12 + now * 1000 };
const room = Object.assign(new EventTarget(), { clock, id: 1, send() {} });

const place = ({ x, y, turn }) => {
  const angle = (turn * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return multiply([cos, -sin, x, sin, cos, y, 0, 0, 1], scaling(PIXEL));
};

const devices = DEVICES.map((device, i) => {
  const { w, h, body, wall, time } = device;
  const box = tabletop.appendChild(document.createElement('div'));
  box.className = 'device';
  Object.assign(box.style, {
    width: `${w + 2 * BEZEL}px`,
    height: `${h + 2 * BEZEL}px`,
    background: body,
    border: `${body === '#17121a' ? 0 : 7}px solid #17121a`,
  });
  const glass = box.appendChild(document.createElement('div'));
  glass.className = 'glass';
  const inset = BEZEL - (body === '#17121a' ? 0 : 7);
  Object.assign(glass.style, {
    left: `${inset}px`,
    top: `${inset}px`,
    width: `${w}px`,
    height: `${h}px`,
  });
  const home = glass.appendChild(document.createElement('div'));
  home.className = 'home';
  home.style.background = `linear-gradient(160deg, ${wall}, color-mix(in srgb, ${wall}, #17121a 45%))`;
  const icons = [
    '#ffffffd0',
    '#ffffff80',
    '#17121a70',
    '#ffffffa8',
    '#17121a50',
    '#ffffffc0',
    '#ffffff70',
    '#17121a60',
  ];
  home.innerHTML = `<b>${time}</b><i>${icons
    .slice(0, w > h ? 4 : 8)
    .map((color) => `<u style="background:${color}"></u>`)
    .join('')}</i>`;
  const tags = glass.appendChild(document.createElement('canvas'));
  drawTags(tags, w, h, TAGS.slice(i * 2, i * 2 + 2));
  const wallPart = glass.appendChild(document.createElement('div'));
  const stage = new Stage(wallPart, room);
  stage.quality = 720;
  return { ...device, box, home, tags, wallPart, stage };
});

// The wall is the smallest upright rectangle around all of them, as in `crates/vision`.
const middleOf = (d) => multiply(place(d), shifting(-d.w / 2, -d.h / 2));
const corners = devices.flatMap((d) =>
  [
    [0, 0],
    [d.w, 0],
    [d.w, d.h],
    [0, d.h],
  ].map(([x, y]) => apply(middleOf(d), x, y)),
);
const [left, right] = [Math.min(...corners.map((p) => p.x)), Math.max(...corners.map((p) => p.x))];
const [top_, bottom] = [Math.min(...corners.map((p) => p.y)), Math.max(...corners.map((p) => p.y))];
const unit = 1000 / (bottom - top_);
const WIDTH = (right - left) * unit;
for (const device of devices) {
  device.stage.place(multiply(scaling(unit), shifting(-left, -top_), middleOf(device)), WIDTH);
}

function props() {
  const make = (x, y, svg) => {
    const box = tabletop.appendChild(document.createElement('div'));
    box.className = 'prop';
    Object.assign(box.style, { left: `${middleX + x}px`, top: `${middleY + y}px` });
    box.innerHTML = svg;
  };
  const ink = 'stroke="#17121a" stroke-width="6"';
  make(
    -790,
    -330,
    `<svg width="300" height="260" viewBox="0 0 300 260"><circle cx="130" cy="130" r="122" fill="#f4f1ea" ${ink}/><rect x="196" y="112" width="86" height="36" rx="18" fill="#35cbe5" ${ink}/><circle cx="130" cy="130" r="84" fill="#35cbe5" ${ink}/><circle cx="130" cy="130" r="64" fill="#5b3a22" ${ink}/><path d="M96 112q34 -26 66 0" fill="none" stroke="#8a5d3b" stroke-width="8" stroke-linecap="round"/></svg>`,
  );
  const chips = [
    [60, 50],
    [100, 66],
    [70, 96],
    [112, 104],
    [92, 36],
  ]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="9" fill="#5b3a22"/>`)
    .join('');
  const cookie = (x, y, turn) =>
    `<g transform="translate(${x} ${y}) rotate(${turn} 80 75)"><circle cx="80" cy="75" r="66" fill="#dda15e" ${ink}/>${chips}</g>`;
  make(
    540,
    60,
    `<svg width="330" height="330" viewBox="0 0 330 330"><circle cx="165" cy="165" r="156" fill="#ff5d73" ${ink}/><circle cx="165" cy="165" r="116" fill="#ff8595"/>${cookie(24, 70, 0)}${cookie(132, 40, 50)}${cookie(96, 142, 120)}</svg>`,
  );
}
props();

/** What the camera of the phone in front sees: the table with the devices, the right way up. */
function viewfinder(t) {
  const pen = $('.camera canvas').getContext('2d');
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.fillStyle = '#80532f';
  pen.fillRect(0, 0, 860, 1640);
  const sway = { x: 6 * Math.sin(t * 2.1), y: 5 * Math.sin(t * 1.7) };
  const zoom = 0.82;
  pen.setTransform(zoom, 0, 0, zoom, 430 + sway.x, 700 + sway.y);
  pen.fillStyle = '#64401f';
  for (let y = -900; y < 1200; y += 191) pen.fillRect(-900, y, 1800, 4);
  const found = ramp(t, FLASH - 0.75, FLASH - 0.25);
  devices.forEach((device, i) => {
    const m = middleOf(device);
    pen.save();
    pen.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
    pen.fillStyle = '#17121a';
    pen.beginPath();
    pen.roundRect(-BEZEL, -BEZEL, device.w + 2 * BEZEL, device.h + 2 * BEZEL, 58);
    pen.fill();
    pen.drawImage(device.tags, 0, 0, device.w, device.h);
    if (found > i / devices.length) {
      pen.lineWidth = 26;
      pen.strokeStyle = '#ff7a14';
      pen.strokeRect(0, 0, device.w, device.h);
    }
    pen.restore();
  });
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.fillStyle = 'rgb(0 0 0 / 55%)';
  pen.fillRect(0, 1270, 860, 370);
  const press = 1 - 0.18 * Math.max(0, 1 - Math.abs(t - FLASH) / 0.16);
  pen.lineWidth = 14;
  pen.strokeStyle = '#fff';
  pen.beginPath();
  pen.arc(430, 1440, 104, 0, 7);
  pen.stroke();
  pen.fillStyle = '#fff';
  pen.beginPath();
  pen.arc(430, 1440, 82 * press, 0, 7);
  pen.fill();
}

/** Which scene the devices have been told to show. */
let showing = '';
async function show(name, scene, since) {
  if (showing === name) return;
  showing = name;
  for (const device of devices) {
    device.pen = null;
    if (scene) {
      await device.stage.show(scene, 1e12 + since * 1000, true);
    } else {
      device.stage.reset();
      device.pen = device.stage.addPen();
    }
  }
}

globalThis.render = async (t) => {
  now = t;
  // The camera starts low, and rises until everything lies flat.
  const rise = ease(ramp(t, 7.2, 9.5));
  const drift = ramp(t, 0, LENGTH);
  tabletop.style.transform = `translate3d(0, ${mix(-26, -44, rise)}px, 0) rotateX(${mix(33, 8, rise)}deg) rotateZ(${mix(-3, 0, rise)}deg) scale(${mix(0.78, 0.83, rise) + 0.02 * drift})`;

  devices.forEach((device, i) => {
    const arrival = ramp(t, 0.15 + i * 0.24, 0.75 + i * 0.24);
    const come = arrival === 0 ? 0 : spring(arrival);
    const away = 1500 * (1 - come);
    const from = [-2.6, -1.9, -1.2, -0.4, 2.7, 1.9, 1.3, 0.5][i];
    const pose = place({
      x: device.x + away * Math.cos(from),
      y: device.y + away * Math.sin(from),
      turn: device.turn + 70 * (1 - come),
    });
    const nudge = 1 + 0.05 * Math.max(0, 1 - Math.abs(t - (LINK + 0.35 + i * 0.13)) / 0.12);
    const map = multiply(
      shifting(middleX, middleY),
      pose,
      scaling(nudge),
      shifting(-device.w / 2 - BEZEL, -device.h / 2 - BEZEL),
    );
    device.box.style.transform = `matrix(${[map[0], map[3], map[1], map[4], map[2], map[5]]})`;
    device.box.style.boxShadow = `${mix(60, 18, arrival)}px ${mix(110, 34, arrival)}px ${mix(110, 50, arrival)}px rgb(0 0 0 / 42%)`;
    const linked = t > LINK + 0.35 + i * 0.13;
    device.tags.style.visibility = linked ? 'visible' : 'hidden';
    device.wallPart.style.opacity = ease(ramp(t, FISH + i * 0.05, FISH + 0.45 + i * 0.05));
  });

  // As if the fish had been there for a while, so that the large one is about to come in.
  if (t < MOVIE) await show('fish', { kind: 'aquarium' }, FISH - 5.6);
  else if (t < COUNT) await show('movie', null);
  else
    await show(
      'count',
      { kind: 'countdown', until: 1e12 + (COUNT + 1.45) * 1000, text: '2027' },
      COUNT,
    );
  if (showing === 'movie')
    devices.forEach(({ pen }) => movie(pen(), WIDTH, t - MOVIE, ramp(t, MOVIE - 1, COUNT + 2)));

  const up = ease(ramp(t, PHOTO, PHOTO + 0.7)) * (1 - ease(ramp(t, FLASH + 0.25, FLASH + 0.85)));
  const camera = $('.camera');
  camera.style.visibility = up > 0 ? 'visible' : 'hidden';
  camera.style.transform = `translate(${405 + 4 * Math.sin(t * 2.3)}px, ${mix(640, -112, up)}px) rotate(${mix(9, -2.5, up)}deg) scale(0.68)`;
  if (up > 0) viewfinder(t);
  const reach =
    ease(ramp(t, FLASH - 0.55, FLASH - 0.12)) * (1 - ease(ramp(t, FLASH + 0.12, FLASH + 0.5)));
  $('.thumb').style.visibility = reach > 0 ? 'visible' : 'hidden';
  $('.thumb').style.transform =
    `translate(${mix(1000, 664, reach)}px, ${mix(740, 496, reach)}px) rotate(-42deg)`;
  $('.flash').style.opacity = t < FLASH ? 0 : 0.95 * (1 - ramp(t, FLASH + 0.04, FLASH + 0.4));

  const caption = CAPTIONS.find(([from, to]) => t >= from && t < to);
  const [from, to, words] = caption ?? [0, 1, ''];
  $('.caption').textContent = words;
  const shown = ease(ramp(t, from, from + 0.25)) * (1 - ease(ramp(t, to - 0.2, to)));
  $('.caption').style.opacity = shown;
  $('.caption').style.transform = `translateY(${18 * (1 - shown)}px)`;

  const end = ease(ramp(t, END, END + 0.45));
  $('.end').style.transform = `translateY(${720 * (1 - end)}px)`;
  // Lets every canvas draw this moment before the picture is taken.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
};

await Promise.all([document.fonts.load('900 60px Rubik'), document.fonts.load('800 60px Rubik')]);
await render(0);
globalThis.ready = true;
