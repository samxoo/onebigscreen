import { stayAwake } from './awake.js';
import { drawTags } from './markers.js';
import { deviceName, open } from './page.js';
import { Room } from './room.js';
import { Stage } from './stage.js';

/** Lets the server recognise this tab when it reconnects. */
function ownKey() {
  const key = sessionStorage.getItem('key') ?? `${Math.random()}`.slice(2) + Date.now();
  sessionStorage.setItem('key', key);
  return key;
}

/**
 * Turns this device into a part of the wall.
 *
 * @param {{ room: string, key?: string, tapped?: boolean, quality?: number }} options `tapped`
 *   says that this was called from a tap, which browsers require before a page can go full screen
 */
export async function startScreen(root, { room: name, key = ownKey(), tapped = false, quality }) {
  if (tapped) {
    stayAwake();
    // iPhones have no full screen for pages. They simply use the space inside the browser. Some
    // browsers never answer, so this does not wait for them, only until the bars are gone.
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  const ui = open('screen-page', root);
  const page = root.firstElementChild;
  let size = { w: page.clientWidth, h: page.clientHeight };

  const room = new Room(name, () => ({ role: 'screen', key, name: deviceName(), ...size }));
  const stage = new Stage(ui.window, room);
  if (quality) stage.quality = quality;

  const render = () => {
    const { phase, screens, width, scene, since, fill } = room.state;
    const self = screens.find(({ id }) => id === room.id);
    const showing = phase === 'show' && self?.map;
    ui.window.hidden = !showing;
    if (showing) {
      stage.place(self.map, width);
      stage.show(scene, since, fill);
      return;
    }
    stage.reset();
    const late = phase === 'show';
    ui.hint.textContent = late ? 'Take a new photo to add me' : 'Put me next to the others';
    drawTags(ui.tags, size.w, size.h, room.tags);
  };
  room.addEventListener('change', render);
  room.addEventListener('connection', ({ detail: connected }) => {
    ui.badge.hidden = connected;
    ui.badge.textContent = 'Reconnecting';
  });

  // A screen that was turned or resized is no longer where the photo saw it.
  let settling;
  new ResizeObserver(() => {
    clearTimeout(settling);
    settling = setTimeout(() => {
      const next = { w: page.clientWidth, h: page.clientHeight };
      if (next.w === size.w && next.h === size.h) return;
      size = next;
      room.send({ t: 'size', ...size });
      if (room.state) render();
    }, 250);
  }).observe(page);

  page.addEventListener('pointerdown', (event) => {
    if (ui.window.hidden) return;
    room.send({ t: 'tap', ...stage.toWall(event.clientX, event.clientY) });
  });
  page.addEventListener('contextmenu', (event) => event.preventDefault());
}
