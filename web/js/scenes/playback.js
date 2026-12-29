/** The second at which a video should be at the moment `now`. */
export const due = ({ position, playing }, since, now) =>
  position + (playing ? Math.max(0, now - since) / 1000 : 0);
