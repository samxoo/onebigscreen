import { due } from './playback.js';

const REFUSALS = {
  2: 'That link does not lead to a video.',
  5: 'This device cannot play that video.',
  100: 'That video was removed or is private.',
  101: 'The owner of that video only allows it on YouTube itself.',
  150: 'The owner of that video only allows it on YouTube itself.',
};
/** Gaps up to this many seconds are closed by playing faster or slower for a moment. */
const SMALL_GAP = 0.7;
/**
 * Heights of the player before it is enlarged. YouTube picks the quality by them. The first is a
 * compromise, because all screens load the video over the same connection, and a screen that
 * cannot keep up goes on to the next.
 */
const QUALITIES = [720, 480, 360];
/** This many interruptions within this many ms, and the quality goes down. */
const [TOO_MANY, TOO_OFTEN] = [2, 25_000];

let api;
/** YouTube's own player script, loaded when the first video starts. */
function loadApi() {
  api ??= new Promise((resolve, reject) => {
    globalThis.onYouTubeIframeAPIReady = () => resolve(globalThis.YT);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      api = undefined;
      reject(new Error('YouTube cannot be reached.'));
    };
    document.head.append(script);
  });
  return api;
}

/**
 * A YouTube video.
 *
 * Every screen has YouTube's own player, enlarged to the size of the wall, and shows its part of
 * it. The players know nothing of each other, so each one is steered towards the common time.
 */
export default function youtube(stage, scene, since) {
  const frame = stage.addToWall(document.createElement('div'));
  frame.classList.add('youtube');
  const spot = frame.appendChild(document.createElement('div'));

  let player = null;
  let ended = false;
  /** The start for which this screen has the right picture waiting. */
  let primed = null;
  let askedAt = -Infinity;
  let waiting = 0;
  let nudgedUntil = 0;
  let quality = Math.max(0, QUALITIES.indexOf(stage.quality));
  let interruptions = [];
  let flowing = false;
  /** The last jump, and how long jumps take until the picture moves again. */
  const jump = { at: -Infinity, takes: 0.4, learning: false, setbacks: 0 };

  loadApi().then(
    (YT) => {
      if (ended) return;
      player = new YT.Player(spot, {
        videoId: scene.video,
        playerVars: {
          autoplay: 1,
          mute: 1, // Phones only start a video by themselves if it is silent.
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          playsinline: 1,
          rel: 0,
          start: Math.floor(due(scene, since, stage.now())),
          origin: location.origin,
        },
        events: {
          onReady: () => stage.sound && player.unMute(),
          onError: ({ data }) =>
            stage.problem(REFUSALS[data] ?? `YouTube refused to play (${data}).`),
        },
      });
    },
    ({ message }) => stage.problem(message),
  );

  /** Starts the player, but not again while it is still loading. That would only delay it. */
  const play = () => {
    const now = performance.now();
    if (now - askedAt < 3000) return;
    askedAt = now;
    player.playVideo();
  };

  const seek = (seconds) => {
    jump.at = performance.now();
    flowing = false;
    player.seekTo(seconds, true);
  };

  const applyQuality = () => frame.style.setProperty('--player', QUALITIES[quality]);
  applyQuality();

  /** Called whenever the video stops by itself. */
  const interrupted = () => {
    const now = performance.now();
    interruptions = [...interruptions.filter((at) => now - at < TOO_OFTEN), now];
    if (interruptions.length < TOO_MANY || quality === QUALITIES.length - 1) return;
    interruptions = [];
    quality += 1;
    applyQuality();
  };

  /** Gets the first picture on the screen and keeps it there until it is time. */
  const hold = (state, target) => {
    if (primed === since) return;
    const { PLAYING, PAUSED, BUFFERING } = globalThis.YT.PlayerState;
    const there = Math.abs(target - player.getCurrentTime()) < 0.1;
    if (state === PLAYING) {
      player.pauseVideo();
      if (!there) seek(target);
    } else if (state === PAUSED && there) {
      primed = since;
      askedAt = -Infinity; // The next `play` is meant to happen at once.
      stage.ready(since);
    } else if (state === PAUSED) {
      if (performance.now() - jump.at > 1500) seek(target);
    } else if (state !== BUFFERING) {
      play();
    }
  };

  const follow = () => {
    if (!player?.getPlayerState) return; // Still being built.
    const { PLAYING, BUFFERING, ENDED } = globalThis.YT.PlayerState;
    const state = player.getPlayerState();
    const now = stage.now();
    const target = due(scene, since, now);
    if (!scene.playing || now < since) {
      hold(state, target);
      return;
    }
    if (state === ENDED) {
      stage.dispatchEvent(new Event('ended'));
      return;
    }
    if (state !== PLAYING) {
      if (state !== BUFFERING) play();
      else if (flowing) interrupted();
      flowing = false;
      waiting += 1;
      // Some browsers refuse to start a video with sound. A silent one is better than none.
      if (waiting === 24 && stage.sound) {
        player.mute();
        askedAt = -Infinity;
        stage.sound = false;
        stage.dispatchEvent(new Event('muted'));
      }
      return;
    }
    waiting = 0;
    flowing = true;

    const sinceJump = performance.now() - jump.at;
    if (sinceJump < 1000) return; // The player needs a moment to tell the right time again.
    const behind = target - player.getCurrentTime();
    if (jump.learning) {
      jump.learning = false;
      jump.takes = Math.min(6, Math.max(0, jump.takes + behind));
    }
    if (Math.abs(behind) > SMALL_GAP) {
      // On a slow connection every jump means loading again, so they get rarer and rarer.
      if (sinceJump < 2000 * 2 ** jump.setbacks) return;
      jump.setbacks = sinceJump < 30_000 ? Math.min(jump.setbacks + 1, 4) : 0;
      jump.learning = true;
      player.setPlaybackRate(1);
      seek(target + jump.takes);
    } else if (now > nudgedUntil && Math.abs(behind) > 0.04) {
      // The player only knows a few speeds, so a gap is closed by a short burst of one.
      const burst = Math.abs(behind) * 4000;
      nudgedUntil = now + burst;
      player.setPlaybackRate(behind > 0 ? 1.25 : 0.75);
      setTimeout(() => ended || player.setPlaybackRate(1), burst);
    }
  };
  const timer = setInterval(follow, 250);

  return {
    update(nextScene, nextSince) {
      // If only the start has moved, the picture that is waiting is still the right one.
      const same = nextScene.position === scene.position && nextScene.playing === scene.playing;
      if (same && primed === since) primed = nextSince;
      [scene, since] = [nextScene, nextSince];
      follow();
    },
    sound(on) {
      if (on) player?.unMute?.();
      else player?.mute?.();
    },
    destroy() {
      ended = true;
      clearInterval(timer);
      player?.destroy?.();
    },
  };
}
