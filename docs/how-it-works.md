# How it works

## One photo is enough

Every screen shows two square markers with a number in them. The phone that takes the photo finds them and matches their corners with the places where the screens drew them.

All screens on a table are seen by the same camera. So they are not solved one by one but together, as a small [bundle adjustment](https://en.wikipedia.org/wiki/Bundle_adjustment): one perspective for the camera, and only a position, a rotation and a size for each screen. The errors of single corners average out, and lines continue from one screen to the next. A laptop with its lid up does not fit in with the others. That is noticed, and it gets a perspective of its own.

This part is written in Rust and runs in the browser as WebAssembly, so the photo never leaves the phone.

## The screens agree on the time, and on little else

Each screen keeps its clock in step with the server and works out by itself what to draw. The position of every fish is a function of the time, so no positions are ever sent. A tap is a message with a time on it. A video plays from its source on every screen separately, starts when all of them have loaded it, and is steered towards the common time by playing a little faster or slower.

A shared computer screen goes straight from that computer to the others, over WebRTC.

## The server does very little

It passes on who is here, what is showing and what time it is. There are two of them:

- `src/` is a single program for your own computer. It carries the whole web app inside.
- `worker/` runs on Cloudflare. A room there is a [Durable Object](https://developers.cloudflare.com/durable-objects/) that sleeps whenever nobody says anything.

Both leave the rules to the same Rust code in `crates/room`, so they cannot drift apart.

## Some numbers

From an Apple M1:

| | |
|---|---|
| Finding 8 screens in a 2560 × 1920 photo, in the browser | 65 ms |
| Placing 48 screens, once they are found | 0.4 ms |
| Error for a tilted, blurred and compressed picture of the pretend table | 0.3 pixels on average, 0.7 at worst |
| Eight copies of an uploaded video | 2 to 31 ms apart |

The last two come from `npm run e2e`, which runs everything in a real browser on one computer. Real phones on a busy Wi-Fi will do worse.

## Where things are

```
crates/vision      finds the markers and solves the layout. No dependencies, no unsafe
crates/room        what happens in a room. No networking, no clock
crates/wasm        crates/vision for the browser
crates/room-wasm   crates/room for Cloudflare
src                the server for your own computer
worker             the server for Cloudflare
web                the app: plain JavaScript modules, no build step
```

## Working on it

```sh
cargo run -- --web web          # serves the app from disk, so reloading the page is enough
cargo test --workspace          # the vision code on made-up photos, the rooms and the server
npm test                        # the app's logic and the code for Cloudflare
cargo build && npm run e2e      # all of it, in a real browser
./scripts/build-wasm.sh         # after changing one of the crates
node scripts/make-film.js       # draws the film in the README
```

For the Cloudflare version and for tidying up, `npm install` once, and then:

```sh
npm run format                               # after changing anything but Rust
npm run dev                                  # runs it on this computer
BASE=http://localhost:8787 npm run e2e       # the same tests, against that
npm run deploy                               # puts it online
```

## Adding something to show

A scene is one function. This one is complete:

```js
// web/js/scenes/dot.js
export default function dot(stage) {
  const clear = stage.addPen();
  return {
    frame(now) {
      const pen = clear(); // Draws in wall units: 1000 tall, stage.width wide.
      pen.fillStyle = 'tomato';
      pen.beginPath();
      pen.arc((now / 5) % stage.width, 500, 200, 0, 7);
      pen.fill();
    },
  };
}
```

It draws the whole wall and does not need to know which part of it a screen shows. To put it on the menu, add it to `SCENES` in `web/js/stage.js` and to `Scene` in `crates/room/src/protocol.rs`, where the compiler points out the rest. Then give it a button in `web/index.html`, and say in `offerScenes` in `web/js/remote.js` what the button does. Finally, `./scripts/build-wasm.sh` teaches it to the version on Cloudflare.
