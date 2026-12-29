import { due } from './playback.js';

/** An uploaded video. Each screen plays the file on its own and keeps correcting its speed. */
export default function video(stage, scene, since) {
  const player = document.createElement('video');
  Object.assign(player, { src: `/media/${scene.media}`, playsInline: true, preload: 'auto' });
  player.muted = !stage.sound;
  player.addEventListener('error', () => stage.problem('This device cannot play that video.'));
  stage.addToWall(player);

  /** How long this device takes to jump, learned from the last jump. */
  let jump = 0.1;
  let jumped = false;

  /** Some browsers refuse to start a video with sound. A silent one is better than none. */
  const refused = ({ name }) => {
    if (name !== 'NotAllowedError' || player.muted) return;
    player.muted = true;
    stage.sound = false;
    stage.dispatchEvent(new Event('muted'));
  };

  const follow = () => {
    if (player.readyState < HTMLMediaElement.HAVE_METADATA || player.seeking) return;
    const { duration } = player;
    const now = stage.now();
    const target = due(scene, since, now) % duration;
    if (!scene.playing || now < since) {
      if (!player.paused) player.pause();
      if (Math.abs(player.currentTime - target) > 0.02) player.currentTime = target;
      else if (player.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) stage.ready(since);
      return;
    }
    if (player.paused) player.play().catch(refused);
    if (player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
    let behind = target - player.currentTime;
    if (behind > duration / 2) behind -= duration;
    if (behind < -duration / 2) behind += duration;
    if (jumped) jump = Math.min(1, Math.max(0, jump + behind * 0.7));
    jumped = Math.abs(behind) > 0.3;
    if (jumped) {
      player.currentTime = (target + jump) % duration;
      player.playbackRate = 1;
    } else {
      // Too small a change to see, but it closes any gap within a second or two.
      const nudge = Math.max(-0.08, Math.min(0.08, behind * 0.8));
      player.playbackRate = Math.abs(behind) < 0.01 ? 1 : 1 + nudge;
    }
  };
  const timer = setInterval(follow, 200);

  return {
    update(nextScene, nextSince) {
      [scene, since] = [nextScene, nextSince];
      follow();
    },
    sound(on) {
      player.muted = !on;
    },
    destroy() {
      clearInterval(timer);
      player.removeAttribute('src');
      player.load(); // Stops the download.
    },
  };
}
