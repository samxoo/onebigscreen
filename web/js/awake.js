import { CLIP } from './awake-clip.js';

/** Keeps this device's display on for as long as the page is open. Call it from a tap. */
export function stayAwake() {
  if ('wakeLock' in navigator) {
    const lock = () => {
      if (document.visibilityState === 'visible')
        navigator.wakeLock.request('screen').catch(() => {});
    };
    document.addEventListener('visibilitychange', lock); // Hiding the page ends the lock.
    lock();
    return;
  }
  // Without HTTPS there is no wake lock. But phones also stay on while a video with sound is
  // playing, even if the picture is black and the sound is silent. It must not `loop`: Safari
  // takes that for a decoration and dims the screen anyway.
  const video = document.createElement('video');
  video.src = CLIP;
  video.playsInline = true;
  video.className = 'awake';
  video.addEventListener('timeupdate', () => {
    if (video.currentTime > 9) video.currentTime = 0;
  });
  document.addEventListener('visibilitychange', () => video.play().catch(() => {}));
  document.documentElement.append(video); // Not in the body, which is refilled with every page.
  video.play().catch(() => {});
}
