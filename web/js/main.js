import { HOME, open } from './page.js';
import { startRemote } from './remote.js';
import { startScreen } from './screen.js';

const room = /^\/r\/([\w-]{1,32})$/.exec(location.pathname)?.[1] ?? HOME;
const options = new URLSearchParams(location.search);
const touch = matchMedia('(pointer: coarse)').matches;

/** Phones are part of the wall, and computers control it, until they are told otherwise. */
const role = () => sessionStorage.getItem('role') ?? (touch ? 'screen' : 'remote');

function become(next) {
  sessionStorage.setItem('role', next);
  start();
}

function start() {
  if (role() === 'remote') {
    startRemote(document.body, {
      room,
      becomeScreen() {
        // Loading the page again is the simplest way to leave the room as a remote.
        sessionStorage.setItem('role', 'screen');
        location.reload();
      },
    });
    return;
  }
  const { join, remote } = open('join-page');
  join.addEventListener('click', () => startScreen(document.body, { room, tapped: true }));
  remote.addEventListener('click', () => become('remote'));
}

if (options.has('key')) {
  // One of the pretend devices of `table.js`.
  startScreen(document.body, { room, key: options.get('key'), quality: +options.get('quality') });
} else if (options.has('as')) {
  // The address is what people pass on to their friends, so the role must not stay in it.
  history.replaceState(null, '', location.pathname);
  become(options.get('as'));
} else {
  start();
}
