import { ease, random } from './random.js';

const HEIGHT = 1000;
const FONT = 'Rubik, sans-serif';
const COLORS = ['#ff4d5e', '#35cbe5', '#8ef06a', '#ff8ae2', '#ffb52e', '#fff'];
/** A new rocket this often, in ms, and how long each one burns. */
const EVERY = 380;
const BURNS = 1900;

/** Counts down to a moment, then sets off fireworks around a few words. */
export default function countdown(stage, scene) {
  const clear = stage.addPen();
  document.fonts.load(`900 100px ${FONT}`, scene.text);
  let taps = [];

  return {
    update: (next) => (scene = next),
    tap: (tap) => (taps = [...taps, tap].slice(-20)),
    frame(now) {
      const pen = clear();
      night(pen, stage.width, now);
      pen.lineCap = 'round';
      const left = scene.until - now;
      if (left <= 0) {
        const first = Math.max(0, Math.floor((-left - BURNS) / EVERY));
        for (let n = first; n * EVERY <= -left; n++) {
          const x = stage.width * (0.06 + 0.88 * random(n + 1));
          const y = HEIGHT * (0.1 + 0.62 * random(n + 2.5));
          burst(pen, x, y, -left - n * EVERY, n);
        }
      }
      taps = taps.filter(({ at }) => now - at < BURNS);
      taps.forEach(({ x, y, at }) => burst(pen, x, y, now - at, Math.round(at)));
      if (left <= 0) {
        const pop = 1 + 0.35 * (1 - ease(-left / 500)) + 0.02 * Math.sin(now / 400);
        letters(pen, stage.width, scene.text, HEIGHT * 0.62, pop);
      } else {
        // The last ten seconds get one large number each.
        const final = left <= 10_000;
        const pop = final ? 1 + 0.4 * ease(((left % 1000) - 700) / 300) : 1;
        letters(pen, stage.width, clockFace(left), HEIGHT * (final ? 0.95 : 0.5), pop);
      }
    },
  };
}

/** `9`, `4:59`, `11:04:59` or `2 days`. */
function clockFace(left) {
  const seconds = Math.ceil(left / 1000);
  if (seconds >= 2 * 86_400) return `${Math.floor(seconds / 86_400)} days`;
  if (seconds < 60) return `${seconds}`;
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const [head, ...rest] = parts[0] ? parts : parts.slice(1);
  return [head, ...rest.map((part) => String(part).padStart(2, '0'))].join(':');
}

function night(pen, width, now) {
  const sky = pen.createLinearGradient(0, 0, 0, HEIGHT);
  sky.addColorStop(0, '#0b0d33');
  sky.addColorStop(1, '#5a1763');
  pen.fillStyle = sky;
  pen.fillRect(-width, -HEIGHT, 3 * width, 3 * HEIGHT);
  pen.fillStyle = '#fff';
  for (let i = 0; i < width / 25; i++) {
    pen.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(now / 900 + i * 1.7));
    const size = 2 + 5 * random(i + 60);
    pen.fillRect(width * random(i + 40), HEIGHT * random(i + 50), size, size);
  }
  pen.globalAlpha = 1;
}

/** Rays that shoot out from a point, slow down, sink and go out. */
function burst(pen, x, y, age, seed) {
  if (age < 0 || age > BURNS) return;
  const t = age / BURNS;
  const reach = HEIGHT * (0.2 + 0.2 * random(seed + 3)) * (1 - (1 - t) ** 3);
  const rays = 22 + Math.floor(8 * random(seed + 4));
  const sink = 90 * t * t;
  pen.globalAlpha = 1 - ease((t - 0.55) / 0.45);
  pen.lineWidth = 11 * (1 - 0.5 * t);
  pen.strokeStyle = COLORS[Math.floor(COLORS.length * random(seed + 5))];
  pen.beginPath();
  for (let i = 0; i < rays; i++) {
    const angle = (2 * Math.PI * (i + random(seed + 6))) / rays;
    const far = reach * (0.82 + 0.18 * random(seed * 7 + i));
    const near = far * (0.35 + 0.55 * t);
    pen.moveTo(x + near * Math.cos(angle), y + near * Math.sin(angle) + sink);
    pen.lineTo(x + far * Math.cos(angle), y + far * Math.sin(angle) + sink);
  }
  pen.stroke();
  pen.globalAlpha = 1;
}

/** Yellow letters in the middle of the wall. Digits all get the same width, so nothing wobbles. */
function letters(pen, width, words, size, pop) {
  pen.save();
  pen.font = `900 ${size}px ${FONT}`;
  const digit = Math.max(...'0123456789'.split('').map((d) => pen.measureText(d).width));
  const numeric = /^[\d:]+$/.test(words);
  const parts = numeric ? words.split('') : [words];
  const widths = parts.map((part) => (/^\d$/.test(part) ? digit : pen.measureText(part).width));
  const total = widths.reduce((a, b) => a + b, 0);
  const scale = pop * Math.min(1, (width * 0.94) / total);
  pen.translate(width / 2, HEIGHT / 2);
  pen.scale(scale, scale);
  pen.textAlign = 'center';
  pen.lineJoin = 'round';
  for (const outline of [true, false]) {
    let x = -total / 2;
    parts.forEach((part, i) => {
      const middle = x + widths[i] / 2;
      if (outline) {
        pen.lineWidth = size * 0.1;
        pen.strokeStyle = '#fff';
        pen.strokeText(part, middle, size * 0.35);
      } else {
        pen.fillStyle = '#ffc71f';
        pen.fillText(part, middle, size * 0.35);
      }
      x += widths[i];
    });
  }
  pen.restore();
}
