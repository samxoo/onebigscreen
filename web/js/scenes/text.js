const HEIGHT = 1000;
const FONT = 'Rubik, sans-serif';

/** Large letters. What does not fit on the wall runs across it. */
export default function text(stage, scene, since) {
  const clear = stage.addPen();
  // All screens need the same letter shapes, or words break at the edges.
  document.fonts.load(`900 100px ${FONT}`, scene.text);

  return {
    update: (next) => ([scene, since] = [next, since]),
    frame(now) {
      const pen = clear();
      pen.fillStyle = '#ff7a14';
      pen.fillRect(-stage.width, -HEIGHT, 3 * stage.width, 3 * HEIGHT);
      const words = scene.text.replace(/\s+/g, ' ').trim();
      if (!words) return;

      const measure = (size) => {
        pen.font = `900 ${size}px ${FONT}`;
        return pen.measureText(words).width;
      };
      const room = stage.width * 0.92;
      const tall = HEIGHT * 0.72;
      const fitting = tall * Math.min(1, room / measure(tall));
      const still = fitting > HEIGHT * 0.3;
      const size = still ? fitting : HEIGHT * 0.6;
      const width = measure(size);
      const travel = width + stage.width;
      const seconds = Math.max(0, now - since) / 1000;
      const x = still ? (stage.width - width) / 2 : stage.width - ((seconds * 420) % travel);
      const y = HEIGHT / 2 + size * 0.35 + size * 0.03 * Math.sin(seconds * 2);
      pen.lineJoin = 'round';
      pen.lineWidth = size * 0.09;
      pen.strokeStyle = '#17121a';
      pen.strokeText(words, x, y);
      pen.fillStyle = '#fff';
      pen.fillText(words, x, y);
    },
  };
}
