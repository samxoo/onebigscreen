/** A car drives into the sunset. Stands for any video, and belongs to nobody. */
export function movie(pen, width, t, progress) {
  const H = 1000;
  const horizon = 590;
  const middle = width / 2;
  const sky = pen.createLinearGradient(0, 0, 0, horizon);
  [
    [0, '#2b1055'],
    [0.55, '#d9376e'],
    [1, '#ffb347'],
  ].forEach(([at, color]) => sky.addColorStop(at, color));
  pen.fillStyle = sky;
  pen.fillRect(-width, -H, 3 * width, H + horizon);

  const sun = pen.createLinearGradient(0, 180, 0, horizon);
  sun.addColorStop(0, '#fff07c');
  sun.addColorStop(1, '#ff5e78');
  pen.save();
  pen.beginPath();
  pen.arc(middle, 430, 255, 0, 7);
  pen.clip();
  pen.fillStyle = sun;
  pen.fillRect(middle - 300, 100, 600, 600);
  pen.fillStyle = '#d9376e';
  for (let i = 0; i < 5; i++) pen.fillRect(middle - 300, 400 + i * 40, 600, 6 + i * 4);
  pen.restore();

  // Hills far away, and closer ones that pass a little faster.
  for (const [color, height, step, speed] of [
    ['#7a2a78', 120, 260, 9],
    ['#4a1a5e', 74, 190, 24],
  ]) {
    pen.fillStyle = color;
    pen.beginPath();
    pen.moveTo(-step, horizon);
    for (let i = -2; i < width / step + 3; i++) {
      const x = i * step - ((t * speed) % step);
      const n = i + Math.floor((t * speed) / step);
      pen.lineTo(x, horizon);
      pen.lineTo(x + step / 2, horizon - height * (0.6 + 0.4 * Math.abs(Math.sin(n * 2.7))));
    }
    pen.lineTo(width + step, horizon);
    pen.fill();
  }

  pen.fillStyle = '#2a0f45';
  pen.fillRect(-width, horizon, 3 * width, H);
  /** Where a point on the ground is on the picture. `far` is 1 at the camera and grows from there. */
  const ground = (side, far) => ({ x: middle + (side * 900) / far, y: horizon + 470 / far });
  const quad = (a, b, near, far, color) => {
    const points = [ground(a, near), ground(b, near), ground(b, far), ground(a, far)];
    pen.fillStyle = color;
    pen.beginPath();
    points.forEach(({ x, y }) => pen.lineTo(x, y));
    pen.fill();
  };
  quad(-0.8, 0.8, 0.9, 60, '#17121a');
  for (let i = 0; i < 26; i++) {
    const far = i * 1.6 + 1 + 1.6 * (1 - ((t * 3.2) % 1));
    quad(-0.025, 0.025, far, far + 0.7, '#ffd21f');
    quad(-0.86, -0.8, far, far + 0.8, '#ff5e78');
    quad(0.8, 0.86, far, far + 0.8, '#ff5e78');
  }
  for (let i = 11; i >= 0; i--) {
    const far = i * 3 + 1 + 3 * (1 - ((t * 1.7) % 1));
    const odd = (i + Math.floor(t * 1.7)) % 2;
    const { x, y } = ground(odd ? -1.35 : 1.35, far);
    palm(pen, x, y, 620 / far, odd ? 1 : -1);
  }
  car(pen, middle + 26 * Math.sin(t * 1.3), 900 + 4 * Math.sin(t * 19), 1);

  pen.fillStyle = 'rgb(255 255 255 / 35%)';
  pen.fillRect(width * 0.05, 962, width * 0.9, 9);
  pen.fillStyle = '#ff2d2d';
  pen.fillRect(width * 0.05, 962, width * 0.9 * progress, 9);
  pen.beginPath();
  pen.arc(width * (0.05 + 0.9 * progress), 966, 15, 0, 7);
  pen.fill();
}

function palm(pen, x, y, size, lean) {
  pen.save();
  pen.translate(x, y);
  pen.scale(size / 100, size / 100);
  pen.strokeStyle = '#17121a';
  pen.lineCap = 'round';
  pen.lineWidth = 6;
  pen.beginPath();
  pen.moveTo(0, 0);
  pen.quadraticCurveTo(lean * 2, -50, lean * 14, -92);
  pen.stroke();
  pen.lineWidth = 7;
  for (let i = 0; i < 7; i++) {
    const angle = -Math.PI * (0.02 + (0.96 * i) / 6);
    pen.beginPath();
    pen.moveTo(lean * 14, -92);
    pen.quadraticCurveTo(
      lean * 14 + 26 * Math.cos(angle),
      -92 + 34 * Math.sin(angle) - 8,
      lean * 14 + 44 * Math.cos(angle),
      -84 + 18 * Math.sin(angle) + 8,
    );
    pen.stroke();
  }
  pen.restore();
}

function car(pen, x, y) {
  const shape = (color, points) => {
    pen.fillStyle = color;
    pen.beginPath();
    points.forEach(([dx, dy]) => pen.lineTo(x + dx, y + dy));
    pen.closePath();
    pen.fill();
    pen.lineWidth = 8;
    pen.lineJoin = 'round';
    pen.strokeStyle = '#17121a';
    pen.stroke();
  };
  pen.fillStyle = 'rgb(0 0 0 / 45%)';
  pen.beginPath();
  pen.ellipse(x, y + 6, 205, 20, 0, 0, 7);
  pen.fill();
  shape('#17121a', [
    [-168, -40],
    [-110, -40],
    [-110, 10],
    [-168, 10],
  ]);
  shape('#17121a', [
    [110, -40],
    [168, -40],
    [168, 10],
    [110, 10],
  ]);
  shape('#ff7a14', [
    [-124, -176],
    [124, -176],
    [164, -96],
    [-164, -96],
  ]);
  shape('#2b1055', [
    [-104, -164],
    [104, -164],
    [130, -106],
    [-130, -106],
  ]);
  shape('#ff7a14', [
    [-186, -100],
    [186, -100],
    [192, -24],
    [-192, -24],
  ]);
  shape('#f0560a', [
    [-150, -52],
    [150, -52],
    [150, -26],
    [-150, -26],
  ]);
  for (const side of [-1, 1]) {
    pen.shadowColor = '#ff2d2d';
    pen.shadowBlur = 40;
    shape('#ff2d2d', [
      [side * 178, -88],
      [side * 104, -88],
      [side * 104, -62],
      [side * 178, -62],
    ]);
    pen.shadowBlur = 0;
  }
}
