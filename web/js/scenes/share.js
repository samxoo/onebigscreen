import { watch } from '../broadcast.js';

/** The live screen of a computer, sent straight from there. */
export default function share(stage, { from }) {
  if (from === stage.room.id) {
    const note = stage.addToWall(document.createElement('p'));
    note.classList.add('note');
    note.textContent = 'You are sharing your screen';
    return {};
  }
  const video = document.createElement('video');
  Object.assign(video, { playsInline: true, autoplay: true, muted: true });
  stage.addToWall(video);
  const stop = watch(stage.room, from, (stream) => {
    video.srcObject = stream;
    video.play().catch(() => {});
  });
  return { destroy: stop };
}
