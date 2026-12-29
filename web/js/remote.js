import { broadcast } from './broadcast.js';
import { decode, shrink, upload } from './files.js';
import { parseYoutube } from './links.js';
import { apply, scaling } from './matrix.js';
import { joinLink, open } from './page.js';
import { Room } from './room.js';
import { due } from './scenes/playback.js';
import { Stage, WALL_HEIGHT } from './stage.js';
import { Status } from './status.js';
import { locate, qrCode } from './vision.js';

const touch = matchMedia('(pointer: coarse)').matches;

/**
 * The device that takes the photo and picks what to show.
 *
 * @param {HTMLElement} root
 * @param {object} options
 * @param {string} options.room
 * @param {() => void} [options.becomeScreen] what to do if this device wants to join the wall
 * @param {() => Promise<HTMLCanvasElement>} [options.takePhoto] replaces the camera
 * @param {number} [options.quality] height of the videos in the preview, which is small anyway
 */
export function startRemote(root, { room: name, becomeScreen, takePhoto, quality = 480 }) {
  const ui = open('remote-page', root);
  const room = new Room(name, () => ({ role: 'remote' }));
  const stage = new Stage(ui.preview, room);
  stage.quality = quality;
  const status = new Status(ui.status, room);

  const remote = {
    ui,
    room,
    stage,
    status,
    show(scene) {
      status.clear();
      room.send({ t: 'show', scene });
    },
    /** Runs something that can go wrong, and says so if it does. */
    async attempt(job) {
      try {
        await job();
      } catch (error) {
        console.error(error);
        status.complain(error.message);
      }
    },
  };

  invite(remote, name, becomeScreen);
  showRoom(remote, takePhoto);
  offerPhoto(remote, takePhoto);
  offerScenes(remote);
  offerPlayback(remote);
  offerSharing(remote);
}

const online = (room) => room.state?.screens.filter((screen) => screen.online) ?? [];

/** Shows the link, for everyone else to join. */
function invite({ ui, attempt }, name, becomeScreen) {
  attempt(async () => {
    const link = await joinLink(name);
    ui.link.href = link;
    ui.link.textContent = link.replace(/^https?:\/\//, '');
    ui.send.hidden = !navigator.share;
    ui.send.addEventListener('click', () => navigator.share({ url: link }).catch(() => {}));
    ui.qr.src = await qrCode(link);
    ui.realCameraQr.src = await qrCode(`${link}?as=remote`);
  });
  ui.become.hidden = !becomeScreen;
  ui.become.textContent = `Use this ${touch ? 'phone' : 'computer'} as a screen`;
  ui.become.addEventListener('click', () => becomeScreen());
}

/** Keeps the page in step with the room. */
function showRoom({ ui, room, stage }, takePhoto) {
  const camera = touch || takePhoto;
  if (!camera) {
    ui.photoHelp.textContent =
      'Easiest with a phone: open the link there and tap “I’ll take the photo”.';
  }

  const place = () => {
    const { clientWidth, clientHeight } = ui.preview;
    const width = room.state?.width;
    if (!width || !clientWidth) return;
    stage.place(scaling(width / clientWidth, WALL_HEIGHT / clientHeight), width);
  };
  new ResizeObserver(place).observe(ui.preview);

  room.addEventListener('change', ({ detail: { phase, screens, width, scene, since, fill } }) => {
    const showing = phase === 'show' && width !== null;
    ui.setup.hidden = showing;
    ui.picture.hidden = !showing;
    ui.scenes.hidden = !showing;
    ui.realCamera.hidden = showing || !takePhoto;
    ui.shapes.replaceChildren(...online(room).map(shape));
    ui.photo.disabled = online(room).length === 0;
    ui.photo.classList.toggle('primary', !showing);
    ui.photo.textContent = `${camera ? 'Take' : 'Choose'} ${showing ? 'a new' : 'the'} photo`;
    if (!showing) {
      stage.reset();
      return;
    }

    ui.picture.style.setProperty('--aspect', width / WALL_HEIGHT);
    ui.outlines.setAttribute('viewBox', `0 0 ${width} ${WALL_HEIGHT}`);
    const placed = screens.filter((screen) => screen.map);
    ui.outlines.innerHTML = placed.map(outline).join('');
    place();
    stage.show(scene, since, fill);

    const timed = scene.kind === 'youtube' || scene.kind === 'video';
    ui.playback.hidden = !timed;
    ui.soundLabel.hidden = !timed;
    ui.toggles.hidden = !timed && scene.kind !== 'image' && scene.kind !== 'share';
    ui.pause.textContent = scene.playing ? 'Pause' : 'Go on';
    ui.fill.checked = fill;
    ui.share.textContent = scene.from === room.id ? 'Stop sharing' : 'Share this screen';
  });

  ui.picture.addEventListener('pointerdown', (event) => {
    const box = ui.preview.getBoundingClientRect();
    room.send({ t: 'tap', ...stage.toWall(event.clientX - box.left, event.clientY - box.top) });
  });
}

function offerPhoto({ ui, room, status, show, attempt }, takePhoto) {
  const analyse = async (photo) => {
    const screens = online(room);
    status.tell('Looking for the screens');
    await new Promise((resolve) => setTimeout(resolve, 30)); // Lets the line above appear.
    const layout = await locate(photo, screens);
    if (!layout) {
      const advice = 'Get all of them in view, without glare, and try again.';
      status.complain(`No screens in that photo. ${advice}`);
      return;
    }
    await room.deliver({ t: 'layout', ...layout });
    const missing = screens.filter(({ id }) => !layout.screens.some((found) => found.id === id));
    if (missing.length > 0) {
      const names = missing.map((screen) => screen.name).join(', ');
      const found = `${layout.screens.length} of ${screens.length} screens`;
      status.complain(
        `Found ${found}. Not in the photo: ${names}. Take another one, or go on without.`,
      );
    } else {
      status.tell(
        screens.length === 1 ? 'Found the screen' : `Found all ${screens.length} screens`,
      );
    }
  };

  ui.photo.addEventListener('click', () => {
    room.send({ t: 'photo' });
    if (takePhoto) {
      attempt(async () => analyse(await takePhoto()));
    } else {
      ui.camera.value = '';
      ui.camera.click();
    }
  });
  ui.camera.addEventListener('change', () => {
    const [file] = ui.camera.files;
    if (file) attempt(async () => analyse(await decode(file)));
  });
  ui.camera.addEventListener('cancel', () => {
    if (room.state?.width) show(room.state.scene); // Back to the picture.
  });
}

function offerScenes({ ui, room, stage, status, show, attempt }) {
  const playSound = () => {
    ui.sound.checked = true;
    stage.setSound(true);
  };

  ui.youtubeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const link = parseYoutube(ui.youtube.value);
    if (!link) {
      status.complain('That is not a link to a YouTube video.');
      return;
    }
    ui.youtube.blur();
    playSound();
    show({ kind: 'youtube', ...link, playing: true });
  });

  ui.textForm.addEventListener('submit', (event) => {
    event.preventDefault();
    ui.text.blur();
    show({ kind: 'text', text: ui.text.value });
  });

  ui.media.addEventListener('click', () => ui.mediaFile.click());
  ui.mediaFile.addEventListener('change', () => {
    const [file] = ui.mediaFile.files;
    ui.mediaFile.value = '';
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    if (isVideo) playSound();
    attempt(async () => {
      const ready = isVideo || file.type === 'image/gif' ? file : await shrink(file);
      const media = await upload(ready, (share) =>
        status.tell(`Sending the file: ${Math.round(100 * share)}%`),
      );
      show(
        isVideo ? { kind: 'video', media, position: 0, playing: true } : { kind: 'image', media },
      );
    });
  });

  const countDown = (wait, text) =>
    show({ kind: 'countdown', until: room.clock.now() + wait, text });
  ui.newYear.addEventListener('click', () => {
    const year = new Date().getFullYear() + 1;
    countDown(new Date(year, 0, 1).getTime() - Date.now(), `${year}`);
  });
  ui.tenSeconds.addEventListener('click', () => countDown(10_999, 'Hooray!'));

  ui.fish.addEventListener('click', () => show({ kind: 'aquarium' }));
  stage.addEventListener('problem', ({ detail }) => status.complain(detail));
}

function offerPlayback({ ui, room, stage, status, show }) {
  // Playing, pausing and jumping all mean: from now on, be at this position.
  const move = (by, playing = room.state.scene.playing) => {
    const { scene, since } = room.state;
    const position = Math.max(0, due(scene, since, room.clock.now()) + by);
    show({ ...scene, position, playing });
  };
  ui.back.addEventListener('click', () => move(-10));
  ui.forward.addEventListener('click', () => move(10));
  ui.pause.addEventListener('click', () => move(0, !room.state.scene.playing));
  stage.addEventListener('ended', () => show({ kind: 'aquarium' }));

  ui.sound.addEventListener('change', () => stage.setSound(ui.sound.checked));
  stage.addEventListener('muted', () => {
    ui.sound.checked = false;
    status.tell('No sound yet. Tick “Sound from this device” to hear it.');
  });
  ui.fill.addEventListener('change', () => room.send({ t: 'fit', fill: ui.fill.checked }));
}

function offerSharing({ ui, room, show }) {
  let sharing = null;
  ui.share.hidden = !navigator.mediaDevices?.getDisplayMedia;
  ui.share.addEventListener('click', async () => {
    if (sharing) {
      show({ kind: 'aquarium' });
      return;
    }
    const wanted = { video: { frameRate: 30 }, audio: false };
    const stream = await navigator.mediaDevices.getDisplayMedia(wanted).catch(() => null);
    if (!stream) return; // They changed their mind.
    sharing = { stop: broadcast(room, stream), started: false };
    const [track] = stream.getVideoTracks();
    track.addEventListener('ended', () => sharing && show({ kind: 'aquarium' }));
    show({ kind: 'share' });
  });

  room.addEventListener('change', ({ detail: { scene } }) => {
    if (!sharing) return;
    if (scene.kind === 'share' && scene.from === room.id) {
      sharing.started = true;
    } else if (sharing.started) {
      sharing.stop();
      sharing = null;
    }
  });
}

/** A small picture of a screen, in its real proportions. */
function shape({ name, w, h, map }) {
  const item = document.createElement('li');
  const long = Math.max(w, h);
  item.style.setProperty('--w', w / long);
  item.style.setProperty('--h', h / long);
  item.classList.toggle('placed', map !== null);
  item.title = name;
  item.ariaLabel = name;
  return item;
}

/** Where a screen is on the wall, as an SVG shape. */
function outline({ map, w, h }) {
  const corners = [apply(map, 0, 0), apply(map, w, 0), apply(map, w, h), apply(map, 0, h)];
  const points = corners.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`);
  return `<polygon points="${points.join(' ')}" />`;
}
