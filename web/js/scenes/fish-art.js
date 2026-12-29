/** Layers of the texture that holds all pictures. */
export const SPECIES = {
  clownfish: 0,
  tang: 1,
  yellow: 2,
  butterfly: 3,
  neon: 4,
  whale: 5,
  bubble: 6,
};

const INK = '#17121a';

/**
 * Draws one of the {@link SPECIES} on a canvas of its own. Everything looks to the right and is
 * laid out on a sheet of 1024 × 512.
 */
export function paintSpecies(species, width, height) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const pen = canvas.getContext('2d');
  pen.scale(width / 1024, height / 512);
  pen.lineJoin = 'round';
  pen.lineCap = 'round';
  PAINTERS[species](tools(pen));
  return canvas;
}

function tools(pen) {
  const shape = (d) => new Path2D(d);
  const oval = (x, y, rx, ry, turn = 0) => {
    const path = new Path2D();
    path.ellipse(x, y, rx, ry, turn, 0, 2 * Math.PI);
    return path;
  };
  /** Fills a shape and draws its outline. */
  const cut = (path, fill, line = 14) => {
    pen.fillStyle = fill;
    pen.fill(path);
    pen.strokeStyle = INK;
    pen.lineWidth = line;
    pen.stroke(path);
  };
  /** Paints on a body without going over its edge, then draws the edge again. */
  const inside = (path, paint, line = 14) => {
    pen.save();
    pen.clip(path);
    paint();
    pen.restore();
    pen.strokeStyle = INK;
    pen.lineWidth = line;
    pen.stroke(path);
  };
  const line = (d, width = 10, color = INK) => {
    pen.strokeStyle = color;
    pen.lineWidth = width;
    pen.stroke(shape(d));
  };
  const eye = (x, y, r) => {
    cut(oval(x, y, r, r), '#fff', r * 0.24);
    pen.fillStyle = INK;
    pen.fill(oval(x + r * 0.2, y, r * 0.55, r * 0.55));
    pen.fillStyle = '#fff';
    pen.fill(oval(x + r * 0.36, y - r * 0.22, r * 0.18, r * 0.18));
  };
  return { pen, shape, oval, cut, inside, line, eye };
}

const PAINTERS = [
  function clownfish({ shape, oval, cut, inside, line, eye }) {
    const orange = '#ff7a14';
    const deep = '#f0560a';
    cut(
      shape('M250 256C190 196 130 104 62 92C98 184 98 328 62 420C130 408 190 316 250 256Z'),
      orange,
    );
    cut(shape('M392 116C440 14 640 -6 752 126C640 96 500 96 392 116Z'), deep);
    cut(shape('M462 398C500 512 640 500 676 392C600 412 530 412 462 398Z'), deep);
    const body = oval(576, 256, 380, 178);
    cut(body, orange);
    inside(body, () => {
      for (const [x, width] of [
        [716, 92],
        [470, 112],
        [262, 62],
      ]) {
        const [a, b] = [x, x + width];
        cut(shape(`M${a} 40Q${a + 62} 256 ${a} 472L${b} 472Q${b + 62} 256 ${b} 40Z`), '#fff');
      }
    });
    cut(shape('M600 292C560 372 484 372 470 336C508 330 540 306 552 262Z'), deep, 12);
    eye(862, 214, 40);
    line('M918 306Q884 336 850 322', 11);
  },
  function tang({ shape, oval, cut, inside, line, eye }) {
    const blue = '#2468f2';
    cut(
      shape('M262 256C196 190 140 110 78 84C104 190 104 322 78 428C140 402 196 322 262 256Z'),
      '#ffd21f',
    );
    cut(shape('M330 140C420 10 700 0 800 146C660 96 480 96 330 140Z'), blue);
    cut(shape('M344 376C440 500 660 500 748 380C620 420 470 420 344 376Z'), blue);
    const body = oval(560, 256, 374, 162);
    cut(body, blue);
    inside(body, () => {
      cut(
        shape(
          'M180 256C300 120 560 60 806 148C700 176 640 176 596 214C640 330 520 380 420 340C330 316 250 300 180 256Z',
        ),
        '#131a4a',
        0.01,
      );
      cut(oval(476, 262, 86, 40, -0.12), blue, 0.01);
    });
    cut(shape('M676 286C640 370 560 372 540 338C580 326 616 300 628 262Z'), '#ffd21f', 12);
    eye(838, 212, 36);
    line('M906 296Q876 322 846 308', 11);
  },
  function yellow({ shape, oval, cut, line, eye }) {
    const yellow = '#ffd21f';
    cut(
      shape('M300 256C250 206 210 150 164 132C184 210 184 302 164 380C210 362 250 306 300 256Z'),
      yellow,
    );
    cut(shape('M352 150C400 -10 640 -20 748 132C640 70 470 80 352 150Z'), '#f7b500');
    cut(shape('M352 362C400 522 640 532 748 380C640 442 470 432 352 362Z'), '#f7b500');
    cut(
      shape(
        'M262 256C300 110 500 56 660 96C760 122 810 170 862 214C892 226 910 244 906 262C902 280 880 288 856 296C800 350 740 396 652 418C500 456 300 402 262 256Z',
      ),
      yellow,
    );
    cut(oval(330, 256, 34, 11), '#fff', 9);
    cut(shape('M640 286C606 364 532 366 510 334C550 324 582 300 594 264Z'), '#f7b500', 12);
    eye(778, 202, 36);
    line('M886 274Q866 284 850 278', 10);
  },
  function butterfly({ shape, oval, cut, inside, line, eye }) {
    cut(
      shape('M296 256C250 200 200 150 150 134C172 210 172 302 150 378C200 362 250 312 296 256Z'),
      '#ffd21f',
    );
    cut(shape('M330 168C380 -8 640 -14 760 140C640 76 460 84 330 168Z'), '#ffd21f');
    cut(shape('M330 344C380 520 640 526 760 372C640 436 460 428 330 344Z'), '#ffd21f');
    const body = shape(
      'M256 256C300 116 500 66 664 104C770 130 820 182 880 226C912 238 928 250 922 264C916 280 892 284 866 292C810 344 760 384 664 408C500 446 300 396 256 256Z',
    );
    cut(body, '#fff');
    inside(body, () => {
      cut(shape('M746 60Q786 256 746 452L826 452Q866 256 826 60Z'), INK, 1);
      cut(shape('M548 40Q592 256 548 472L608 472Q652 256 608 40Z'), INK, 1);
      cut(shape('M240 40Q330 256 240 472L352 472Q440 256 352 40Z'), '#ffd21f', 12);
    });
    eye(796, 214, 34);
    line('M900 276Q884 284 868 278', 10);
  },
  function neon({ shape, oval, cut, inside, line, eye }) {
    cut(
      shape('M260 256C200 196 140 140 70 120C104 206 104 306 70 392C140 372 200 316 260 256Z'),
      '#ff5b6e',
      18,
    );
    cut(shape('M440 170C480 70 600 70 640 162Z'), '#9fe8f5', 18);
    cut(shape('M430 344C470 430 580 430 620 350Z'), '#ff5b6e', 18);
    const body = oval(570, 256, 372, 118);
    cut(body, '#d9f3fb', 18);
    inside(
      body,
      () => {
        cut(shape('M180 262Q560 300 960 236L960 440L180 440Z'), '#ff3d55', 0.01);
        cut(shape('M180 214Q560 130 960 196L960 262Q560 250 180 276Z'), '#1fd0ee', 0.01);
      },
      18,
    );
    eye(834, 236, 42);
    line('M910 300Q886 314 866 306', 12);
  },
  function whale({ pen, shape, cut, inside, line, eye }) {
    const blue = '#3b78b4';
    cut(
      shape(
        'M214 268C160 250 120 200 106 132C70 130 34 104 20 66C76 62 128 82 150 118C178 88 220 82 262 98C246 136 214 156 186 160C200 196 236 214 280 214Z',
      ),
      blue,
    );
    const body = shape(
      'M190 246C270 150 420 82 620 84C820 86 980 160 1000 262C1012 330 960 392 860 420C700 462 500 440 380 384C290 342 224 306 190 246Z',
    );
    cut(body, blue);
    inside(body, () => {
      cut(
        shape('M330 372C480 360 660 350 760 330C860 312 960 300 1030 286L1030 520L330 520Z'),
        '#dcecf5',
        10,
      );
      for (let i = 0; i < 5; i++) {
        line(
          `M${520 + i * 24} ${396 + i * 10}Q760 ${374 + i * 17} 1010 ${312 + i * 20}`,
          6,
          '#9fbfd4',
        );
      }
    });
    cut(shape('M640 372C620 452 540 500 460 492C486 456 520 400 552 360Z'), blue, 12);
    eye(838, 268, 22);
    line('M984 296Q900 318 800 324', 9);
    pen.globalAlpha = 0.25;
    line('M420 150Q560 108 720 116', 12, '#fff');
    pen.globalAlpha = 1;
  },
  function bubble({ pen, oval, line }) {
    pen.fillStyle = 'rgb(255 255 255 / 16%)';
    pen.fill(oval(512, 256, 112, 112));
    pen.strokeStyle = 'rgb(255 255 255 / 85%)';
    pen.lineWidth = 16;
    pen.stroke(oval(512, 256, 112, 112));
    line('M448 232Q458 196 494 184', 14, '#fff');
  },
];
