import { SPECIES, paintSpecies } from './fish-art.js';
import { ease, random } from './random.js';
import { program } from './shaders.js';

const HEIGHT = 1000;
/** How long fish care about a tap, in ms. */
const TAP_LASTS = 6500;
/** Everything in the water repeats after this many seconds, so the shader never sees large numbers. */
const TIME_LOOP = 320 * Math.PI;

/**
 * Fish that swim from screen to screen, and come when someone touches one.
 *
 * Nobody tells the screens where the fish are. Every position is a function of the time and the
 * latest taps, so all screens arrive at the same answer without exchanging a word.
 */
export default function aquarium(stage, _scene, since) {
  const surface = stage.addShaders();
  if (!surface) {
    stage.problem('This device cannot draw the aquarium.');
    return {};
  }
  const { gl, view } = surface;
  const water = program(gl, WATER_VERTEX, WATER_FRAGMENT);
  const sprites = program(gl, SPRITE_VERTEX, SPRITE_FRAGMENT);
  const swimmers = populate(stage.width);
  const instances = new Float32Array(swimmers.length * 8);
  const draw = prepareSprites(gl, instances);
  let taps = [];

  return {
    tap: (tap) => {
      taps = [...taps.filter(({ at }) => stage.now() - at < TAP_LASTS), tap].slice(-6);
    },
    frame(now) {
      const { toWall, toClip } = view();
      gl.useProgram(water.id);
      gl.disable(gl.BLEND);
      gl.uniformMatrix3fv(water.at('toWall'), true, toWall);
      gl.uniform1f(water.at('width'), stage.width);
      gl.uniform1f(water.at('time'), (now / 1000) % TIME_LOOP);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      swimmers.forEach((swimmer, i) => instances.set(pose(swimmer, now, since, taps), i * 8));
      gl.useProgram(sprites.id);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniformMatrix3fv(sprites.at('toClip'), true, toClip);
      draw();
    },
    destroy: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}

/** Decides who lives on a wall of this width. Back to front. */
function populate(width) {
  // The large ones come at fixed times after the scene began, so that nobody misses them.
  const crossing = (species, size, period, start, y) => ({
    species,
    size,
    y,
    start,
    forward: true,
    margin: size,
    speed: (width + 2 * size) / period,
    wave: 40,
    pace: 0.5,
    phase: 0,
    curious: 0,
    haze: 0,
    timed: true,
    pause: 14,
  });
  const some = (count, make) => Array.from({ length: count }, (_, i) => make(i));

  const bubbles = some(Math.round(width / 70), (i) => {
    const size = 60 + 130 * random(i + 900);
    return {
      species: SPECIES.bubble,
      size,
      bubble: true,
      x: width * random(i + 910),
      speed: 50 + 70 * random(i + 920),
      phase: random(i + 930),
    };
  });
  const loners = some(Math.max(6, Math.round(width / 110)), (i) => {
    const species = [SPECIES.clownfish, SPECIES.tang, SPECIES.yellow, SPECIES.butterfly][i % 4];
    const near = random(i + 10);
    const size = 130 + 150 * near;
    return {
      species,
      size,
      margin: size,
      speed: 45 + 75 * random(i + 20),
      start: 4000 * random(i + 30),
      forward: random(i + 40) > 0.5,
      y: HEIGHT * (0.12 + 0.76 * random(i + 50)),
      wave: 25 + 60 * random(i + 60),
      pace: 0.25 + 0.4 * random(i + 70),
      phase: random(i + 80),
      curious: 0.75 + 0.25 * random(i + 90),
      haze: 0.2 * (1 - near),
    };
  }).sort((a, b) => a.size - b.size);
  const school = some(14, (i) => ({
    species: SPECIES.neon,
    size: 78 + 20 * random(i + 200),
    margin: 400,
    speed: 95,
    start: 0,
    forward: true,
    y: HEIGHT * 0.32 + 190 * (random(i + 210) - 0.5),
    wave: 90,
    pace: 0.35,
    phase: 0.2,
    behind: 330 * random(i + 220),
    curious: 0.9,
    haze: 0.05,
    wobble: random(i + 230),
  }));
  return [
    { ...crossing(SPECIES.whale, 1000, 34, 21, HEIGHT * 0.5), haze: 0.35, forward: false },
    ...bubbles,
    ...school,
    ...loners,
    crossing(SPECIES.clownfish, 760, 15, 1.5, HEIGHT * 0.5),
  ].map((swimmer) => ({ ...swimmer, width }));
}

/** Where a fish is after `t` seconds, if nobody touches the wall. */
function path(fish, t) {
  const { width, margin, speed, start, wave, pace, behind = 0, wobble = 0 } = fish;
  const length = width + 2 * margin;
  let along = (start + speed * t - behind + length) % length;
  if (fish.timed) {
    // Crosses the wall, stays away for a while, and comes back.
    const round = length / speed + fish.pause;
    along = t < start ? 0 : Math.min(length, ((t - start) % round) * speed);
  }
  const turn = 2 * Math.PI * fish.phase;
  const slow = Math.sin(t * pace - behind / 120 + turn);
  const quick = 0.3 * Math.sin(t * pace * 2.3 + turn * 3);
  const own = wobble && 9 * Math.sin(t * 2.3 + wobble * 40);
  return {
    x: fish.forward ? along - margin : width + margin - along,
    y: fish.y + wave * (slow + quick) + own,
  };
}

/** Where a fish is, taking into account the taps it is curious about. */
function swim(fish, t, taps) {
  let at = path(fish, t);
  if (!fish.curious) return at;
  for (const tap of taps) {
    const age = t - tap.t;
    if (age <= 0 || age > TAP_LASTS / 1000) continue;
    const before = path(fish, tap.t);
    const far = Math.hypot(before.x - tap.x, before.y - tap.y);
    const interest = fish.curious * (1 - ease((far - 350) / 900));
    const pull = interest * ease(age / 1.1) * (1 - ease((age - 3.8) / 2.7));
    // They circle the finger instead of all sitting on the same spot.
    const angle = 40 * (fish.wobble ?? fish.phase) + age * (fish.forward ? 1.3 : -1.3);
    const radius = 50 + fish.size * 0.45 + 90 * fish.phase;
    const goal = { x: tap.x + radius * Math.cos(angle), y: tap.y + 0.6 * radius * Math.sin(angle) };
    at = { x: at.x + (goal.x - at.x) * pull, y: at.y + (goal.y - at.y) * pull };
  }
  return at;
}

/** The eight numbers with which the sprite shader draws a fish or a bubble. */
function pose(it, now, since, taps) {
  if (it.bubble) {
    const rise = HEIGHT * 1.2;
    const t = now / 1000;
    const up = (it.speed * t + it.phase * rise) % rise;
    const x = it.x + 18 * Math.sin(t * 1.4 + it.phase * 40);
    return [x, HEIGHT * 1.1 - up, it.size, 1, 0, t * 3 + it.phase * 9, it.species, 0];
  }
  const origin = it.timed ? since : 0;
  const t = (now - origin) / 1000;
  const nearby = it.curious ? taps.map((tap) => ({ ...tap, t: (tap.at - origin) / 1000 })) : [];
  const at = swim(it, t, nearby);
  const before = swim(it, t - 0.06, nearby);
  const vx = (at.x - before.x) / 0.06;
  const vy = (at.y - before.y) / 0.06;
  // A fish that turns around gets thinner and then wider again, as if it turned towards us.
  const facing = Math.max(-1, Math.min(1, vx / 35)) || 0.01;
  const pitch = Math.max(-0.5, Math.min(0.5, Math.atan2(vy, Math.abs(vx) + 40)));
  const beat =
    (t * (260 / (it.size + 40) + 2.2) * 2 + it.phase * 9 + (it.wobble ?? 0) * 6) % (2 * Math.PI);
  return [at.x, at.y, it.size, facing, pitch, beat, it.species, it.haze];
}

const WATER_VERTEX = `#version 300 es
void main() {
  // One triangle that covers everything.
  vec2 corner = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const WATER_FRAGMENT = `#version 300 es
precision highp float;
uniform mat3 toWall;
uniform float width;
uniform float time; // Every factor of time below is a multiple of 1/160, so that it loops.
out vec4 color;

void main() {
  vec3 q = toWall * vec3(gl_FragCoord.xy, 1.0);
  vec2 p = q.xy / q.z / 1000.0;
  float depth = clamp(p.y, 0.0, 1.0);
  vec3 c = mix(vec3(0.24, 0.83, 0.94), vec3(0.05, 0.42, 0.78), smoothstep(0.0, 0.55, depth));
  c = mix(c, vec3(0.03, 0.17, 0.46), smoothstep(0.45, 1.05, depth));

  // Sunlight falls in from the top left and is broken up by the waves.
  float slant = (p.x - 0.25 * width / 1000.0) / (p.y + 0.9);
  float beams = sin(slant * 17.0 + 0.2 * time + 1.4 * sin(slant * 7.0 - 0.15 * time));
  beams += 0.6 * sin(slant * 31.0 - 0.25 * time);
  c += vec3(0.55, 0.75, 0.6) * smoothstep(0.35, 1.5, beams) * 0.24 * (1.0 - smoothstep(0.0, 1.0, depth));

  // The net of light just below the surface.
  vec2 w = p * 5.0;
  for (int i = 0; i < 3; i++) {
    w += vec2(sin(w.y * 1.3 + 0.6 * time), cos(w.x * 1.2 - 0.5 * time)) * 0.55;
    w = mat2(0.8, 0.6, -0.6, 0.8) * w;
  }
  float net = pow(1.0 - abs(sin(w.x) * sin(w.y)), 9.0);
  c += net * 0.16 * (1.0 - smoothstep(0.0, 0.42, depth));
  color = vec4(c, 1.0);
}`;

const SPRITE_VERTEX = `#version 300 es
layout(location = 0) in vec4 place; // x, y, size, facing
layout(location = 1) in vec4 body;  // pitch, tail beat, species, haze
uniform mat3 toClip;
out vec3 texel;
out float haze;

const float SLICES = 20.0;

void main() {
  // A strip from tail to nose, fine enough to bend.
  vec2 corner = vec2(float(gl_VertexID / 2) / SLICES, float(gl_VertexID % 2));
  float tail = pow(1.0 - corner.x, 1.7);
  vec2 p = vec2(corner.x - 0.5, (corner.y - 0.5) * 0.5);
  // Seen from the side, a tail that beats left and right gets shorter and longer in turns.
  p.x += 0.055 * tail * (sin(body.y) + 1.0);
  p.y += 0.028 * tail * sin(body.y - 3.5 * corner.x);
  p.x *= place.w;
  float c = cos(body.x);
  float s = sin(body.x) * sign(place.w);
  p = mat2(c, s, -s, c) * p;
  vec3 q = toClip * vec3(place.xy + p * place.z, 1.0);
  gl_Position = vec4(q.xy, 0.0, q.z);
  texel = vec3(corner, body.z);
  haze = body.w;
}`;

const SPRITE_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray art;
in vec3 texel;
in float haze;
out vec4 color;

void main() {
  vec4 c = texture(art, texel);
  // The farther away, the more the water swallows.
  color = vec4(mix(c.rgb, vec3(0.08, 0.40, 0.72) * c.a, haze), c.a);
}`;

/** Uploads the pictures and returns a function that draws all instances. */
function prepareSprites(gl, instances) {
  const [width, height] = [1024, 512];
  const layers = Object.values(SPECIES).length;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 11, gl.RGBA8, width, height, layers);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  for (let layer = 0; layer < layers; layer++) {
    const picture = paintSpecies(layer, width, height);
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      0,
      0,
      layer,
      width,
      height,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      picture,
    );
  }
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, instances.byteLength, gl.DYNAMIC_DRAW);
  for (const [location, offset] of [
    [0, 0],
    [1, 16],
  ]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 32, offset);
    gl.vertexAttribDivisor(location, 1);
  }
  return () => {
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 42, instances.length / 8);
  };
}
