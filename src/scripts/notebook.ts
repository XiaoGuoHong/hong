// The three title marks are drawn at print resolution so they don't depend on local fonts.
function drawTitle(canvas: HTMLCanvasElement, style: number) {
  canvas.width = [285, 303, 440][style] * 3;
  canvas.height = [133, 128, 126][style] * 3;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(3, 3);
  const draw = (path: string) => ctx.fill(new Path2D(path), 'evenodd');
  ctx.fillStyle = '#21201e';
  if (style === 0) {
    draw(
      'M2 5H40V8C31 8 30 10 30 17V46H60V17C60 10 59 8 50 8V5H88V8C79 8 78 10 78 17V85C78 92 79 94 88 94V97H50V94C59 94 60 92 60 85V51H30V85C30 92 31 94 40 94V97H2V94C11 94 12 92 12 85V17C12 10 11 8 2 8Z',
    );
    draw(
      'M114 33C133 33 145 46 145 65C145 85 132 99 114 99C95 99 83 86 83 67C83 47 96 33 114 33ZM113 36C103 36 100 48 100 64C100 83 104 96 115 96C125 96 128 83 128 68C128 48 124 36 113 36Z',
    );
    draw(
      'M146 40L169 33V45C176 37 183 33 192 33C204 33 210 40 210 54V87Q210 94 218 94V97H187V94Q194 94 194 87V55Q194 41 184 41Q176 41 170 49V87Q170 94 177 94V97H146V94Q154 94 154 87V51Q154 43 146 43Z',
    );
    draw(
      'M264 39Q270 28 278 28C288 28 285 43 276 41Q269 37 267 41C271 45 273 49 273 55C273 69 259 77 245 77Q238 77 232 75C222 84 234 85 247 85H257C274 85 280 93 280 104C280 121 262 131 240 131C212 131 208 112 227 101C215 96 217 82 229 74C222 70 218 63 218 55C218 41 231 33 245 33Q256 33 264 39ZM245 36C229 36 231 74 245 74C261 74 260 36 245 36ZM231 102C217 118 234 127 246 127C271 127 283 103 255 103Z',
    );
  } else if (style === 1) {
    ctx.fillStyle = '#3646c3';
    draw('M2 3H23V34Q31 26 44 26C61 26 70 37 70 56V98H49V59Q49 45 37 45Q23 45 23 61V98H2Z');
    draw('M111 26A37 37 0 1 1 110.9 26M111 45A18 18 0 1 0 111.1 45');
    draw('M153 28H173V36Q180 26 195 26C213 26 221 38 221 56V98H200V59Q200 45 188 45Q174 45 174 61V98H153Z');
    draw(
      'M298 28V91C298 115 284 126 261 126Q238 126 228 109L245 100Q250 109 262 109Q278 109 278 92V88Q270 97 257 97C238 97 225 81 225 62C225 41 239 26 258 26Q271 26 279 36V28ZM262 44A17.5 17.5 0 1 0 262.1 44',
    );
    ctx.fillStyle = '#f45639';
    draw('M28 3H46L28 21Z');
  } else {
    const dye = ctx.createLinearGradient(8, 6, 428, 120);
    ['#a0f2cd', '#e4fc95', '#ffb892', '#d3afff', '#9fe3fc'].forEach((color, i) =>
      dye.addColorStop(i / 4, color),
    );
    ctx.fillStyle = dye;
    ctx.font = 'bold 10.5px Consolas, monospace';
    ctx.strokeStyle = dye;
    ctx.lineWidth = 0.45;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const round = (x: number, y: number) => Math.pow(Math.abs(x) / 7, 2.7) + Math.pow(Math.abs(y) / 9, 2.7);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 18; j++) {
        for (let k = 0; k < 14; k++) {
          const x = k - 6.5,
            y = j - 8.5;
          const ring = round(x, y) < 1 && round(x * 2.25, y * 1.75) > 1;
          const on = [
            Math.abs(x) > 3 || Math.abs(y) < 2,
            ring,
            Math.abs(x) > 3 || Math.abs(x - y * 0.63) < 2,
            (ring && !(x > 1 && y > -4 && y < -1)) || (x > -1 && y >= -1 && y < 2.7),
          ][i];
          if (!on) continue;
          const c = '#=+*%@#+'[(j * 7 + k * 3 + i * 2) % 8];
          const ox = 4 + (16 * i + k) * 7.08,
            oy = 4.5 + j * 6.9;
          ctx.fillText(c, ox, oy);
          ctx.strokeText(c, ox, oy);
        }
      }
    }
  }
}

const grain = document.createElement('canvas');
grain.width = grain.height = 210;
const grainCtx = grain.getContext('2d')!;
const grainData = grainCtx.createImageData(210, 210);
for (let i = 0; i < grainData.data.length; i += 4) {
  const value = Math.random() * 255;
  grainData.data.set([value, value, value, 255], i);
}
grainCtx.putImageData(grainData, 0, 0);
const texture = 'url(' + grain.toDataURL() + ')';

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const { sin, cos, hypot, atan2, abs, floor } = Math;
function ramp(hex: string) {
  const colors = hex.split(' ').map((value) => value.match(/../g)!.map((n) => parseInt(n, 16)));
  return Array.from({ length: 256 }, (_, i) => {
    const s = (i / 255) * (colors.length - 1);
    const k = Math.min(floor(s), colors.length - 2);
    return colors[k].map((v, j) => Math.round(v + (colors[k + 1][j] - v) * (s - k)));
  });
}
const lights = [
  ramp('486e84 79cfb8 d4ef71 f6e59d efaaa5 bc96ed a093ec 92c8fa'),
  ramp('9885ed f79e91 f5c77c 96b8eb 8266e1 7994fc 58c6c2'),
  ramp('9c8df5 e5a9f9 ffa092 ffdf83 dcfa92 71e3c1 72bafb 9984f7'),
];
const inks = [
  ramp('0a5c72 007153 638125 c47d1d d04945 a5409e 613acd 2946b6'),
  ramp('c05b8b ee7247 cc9a18 3e76b7 4727cd 2269d3 068479'),
  ramp('beb8ff f3d9ff ffceb6 ffefa2 eeffb4 98ffdc 8cdfff c0adff'),
].map((colors) => colors.map((rgb) => 'rgb(' + rgb.join(',') + ')'));
const base = [
  [27, 29, 25],
  [236, 233, 223],
  [19, 20, 34],
];
const pulse = (x: number) => 1 / (1 + x * x);
const smooth = (x: number) => x * x * (3 - 2 * x);

export function paintNotebook(stage: HTMLElement, layout: string, motion: boolean) {
  const kind = ['A', 'B', 'C'].indexOf(layout);
  const mark = stage.querySelector<HTMLCanvasElement>(
    ['.yellow-index canvas', '.book-side canvas', '.spectrum-cover .book-mark canvas'][kind],
  );
  stage.style.setProperty('--grain', texture);
  if (mark) drawTitle(mark, kind);
  const orbital = kind === 2;
  const lamp = stage.querySelector<HTMLCanvasElement>(orbital ? '.spectrum-art' : '.desk-art');
  const type = stage.querySelector<HTMLCanvasElement>(orbital ? '.spectrum-ink' : '.paper-art');
  if (!lamp) return () => {};
  const film = lamp.getContext('2d', { alpha: false })!;
  const ctx = type?.getContext('2d');
  let w: number, h: number, cols: number, rows: number, pixels: ImageData;
  let ox = 0,
    oy = 0;
  const cells: { x: number; y: number; alpha: number }[] = [];
  let frame = 0,
    time = 0,
    last = 0,
    dx = 0,
    dy = 0,
    mx = 0,
    my = 0;
  let visible = true;

  // Sample one continuous field on the desk and at the centre of each character on the sheet.
  function fit() {
    w = lamp!.clientWidth;
    h = lamp!.clientHeight;
    if (!w || !h) return;
    cols = lamp!.width = Math.min(380, Math.ceil(w / 2), Math.floor(Math.sqrt((96000 * w) / h)));
    rows = lamp!.height = Math.ceil((cols * h) / w);
    pixels = film.createImageData(cols, rows);
    cells.length = 0;
    if (type && ctx) {
      const desk = lamp!.getBoundingClientRect();
      const rect = type.getBoundingClientRect();
      const cw = type.clientWidth,
        ch = type.clientHeight;
      ox = rect.left - desk.left;
      oy = rect.top - desk.top;
      const cell = Math.min(12, Math.max(7, Math.round(cw / (orbital ? 108 : 58))));
      type.width = cw * 2;
      type.height = ch * 2;
      ctx.scale(2, 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '500 ' + Math.round(cell * 1.15) + 'px Consolas, monospace';
      const avoid =
        kind === 0
          ? Array.from(
              stage.querySelectorAll('.yellow-index :is(.book-mark, i, p, span, time, .icon, .index-end)'),
              (el) => el.getBoundingClientRect(),
            )
          : [];
      for (let y = cell / 2; y < ch; y += cell) {
        for (let x = cell / 2; x < cw; x += cell) {
          let gap = 1;
          for (const box of avoid) {
            const X = x + rect.left,
              Y = y + rect.top;
            const outside = Math.max(box.left - X, X - box.right, box.top - Y, Y - box.bottom);
            gap = Math.min(gap, smooth(clamp((outside + 1) / (1.45 * cell))));
          }
          cells.push({ x, y, alpha: 0.065 + gap * 0.935 });
        }
      }
    }
    draw();
    start();
  }

  // hue, luminance and local amount of type at a point
  let hue: number, lum: number, glyph: number;
  function sample(x: number, y: number, t: number) {
    if (kind === 0) {
      const u = x + 0.026 * sin(t * 1.7);
      const curve = 0.79 - 0.57 * u + 0.085 * sin(6.2 * u + t) + 0.024 * sin(13 * u - 1.3 * t);
      const d = (y - curve - 0.062 * sin(t * 0.84) - 0.22 * dy) / (0.22 + 0.05 * cos(6 * u + t));
      const f = 0.27 * sin(8 * u + d * 1.4 - t) + 0.09 * sin(12 * u + d * 4.1 + 1.8 * t);
      const wash =
        0.25 +
        0.47 * pulse((d - f) * 2.6) +
        0.21 * pulse((d + f + 0.34) * 5) +
        0.09 * sin(10 * d + 4 * u + t);
      lum = smooth(clamp((1.12 - abs(d)) * 3.8)) * wash;
      hue = clamp(-0.09 + 1.15 * u + 0.17 * d + 0.105 * sin(5 * d + u * 5 + t) + dx * 0.4);
      glyph = clamp(lum * 1.25) * (0.87 + 0.13 * sin(d * 14 + u * 9 + t));
    } else if (kind === 1) {
      const u = x + 0.02 * sin(t);
      const arc = 0.742 + 0.058 * sin(10 * u + t) + 0.026 * cos(16 * u + t * 1.3);
      const d = (y - arc - 0.05 * dy) / (0.12 + 0.037 * sin(7 * u - t));
      const s = sin(7 * u + d * 3 + t * 0.7);
      const a = 0.73 * pulse(d * 1.3 + s * 0.58) + 0.22 * pulse(3 * (d + 0.6));
      const edge = pulse(5 * x + 1.1 * sin(4 * y + t)) * pulse(4 * y - 1);
      lum = 0.63 * a + 0.43 * edge + 0.15 * pulse(2 * (1 - x));
      hue = clamp(0.12 + 0.84 * x + 0.24 * sin(d * 1.7 + x * 7 + t) + 0.25 * dx);
      glyph = clamp(1.3 * a) * (0.61 + 0.39 * cos(17 * d + s + t * 1.8)) * smooth(clamp((y - 0.55) * 9));
    } else {
      const tall = w / h < 1.4;
      const r = Math.min(h, w * 0.61);
      const u = (x * w - w * (tall ? 0.74 : 0.748)) / r - 0.046 * dx;
      const v = (y * h - h * (tall ? 0.815 : 0.48)) / r - 0.046 * dy;
      const angle = atan2(v, u);
      const radius = hypot(u, v);
      const twist = 0.046 * sin(3 * angle + t) + 0.038 * cos(2 * angle - 0.7 * t);
      const d = (radius - 0.37 - twist) / (0.166 + 0.044 * cos(3 * angle + 1.3 * t));
      const strand = sin(5 * angle + t + 2 * d) + 0.48 * sin(7 * angle - 2 * t - 4 * d);
      const volume =
        0.47 * pulse(1.5 * d) + 0.46 * pulse(2.7 * (d + strand * 0.3)) + 0.23 * pulse((d - 0.5) * 6);
      lum = clamp(volume + 0.05 * sin(d * 17 + strand * 0.9 + t)) * smooth(clamp((1.6 - abs(d)) * 1.8));
      hue = 0.5 + 0.46 * sin(angle + 0.73 * t + 0.38 * d + 0.21 * strand + dx * 0.5);
      const cut = -u + v * 0.38 + 0.075 * sin(t + angle * 2) + 0.11 * sin(t * 1.5) + dx * 0.36;
      const split = smooth(clamp((cut + 0.05) * 7));
      glyph = clamp(1.35 * lum) * split * (tall ? smooth(clamp((y - 0.46) * 5)) : 1);
      lum *= 1 - 0.965 * split;
    }
  }
  function draw() {
    if (!w || !h) return;
    const colors = lights[kind],
      rgb = base[kind],
      data = pixels.data;
    const t = time * 0.48;
    for (let i = 0, p = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++, p += 4) {
        const x = j / cols,
          y = i / rows;
        sample(x, y, t);
        const c = colors[floor(hue * 255)];
        data[p] = rgb[0] + (c[0] - rgb[0]) * lum;
        data[p + 1] = rgb[1] + (c[1] - rgb[1]) * lum;
        data[p + 2] = rgb[2] + (c[2] - rgb[2]) * lum;
        data[p + 3] = 255;
      }
    }
    film.putImageData(pixels, 0, 0);
    if (!ctx) return;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const characters = ' .:-=+*#%@';
    for (const { x, y, alpha } of cells) {
      sample((x + ox) / w, (y + oy) / h, t);
      if (glyph < 0.055) continue;
      const sway = 0.055 * sin(x * 0.07 + y * 0.11 + t) + 0.045 * cos(y * 0.31 - x * 0.06 + t * 0.7);
      const power = clamp(glyph + sway);
      ctx.globalAlpha = alpha * clamp(power * 1.65) * (orbital ? 0.99 : kind === 1 ? 0.92 : 0.84);
      ctx.fillStyle = inks[kind][floor(hue * 255)];
      ctx.fillText(characters[floor(power * 8) + 1], x, y);
    }
  }

  function start() {
    if (!frame && visible && !document.hidden && w && h && motion) frame = requestAnimationFrame(update);
  }

  function update(now: number) {
    frame = 0;
    if (now - last >= 60) {
      time += Math.min(100, now - last) * 0.001;
      last = now;
      dx += (mx - dx) * 0.1;
      dy += (my - dy) * 0.1;
      draw();
    }
    start();
  }

  const events = new AbortController();
  const { signal } = events;
  if (motion) {
    stage.addEventListener(
      'pointermove',
      (event) => {
        const rect = lamp.getBoundingClientRect();
        mx = (event.clientX - rect.left) / rect.width - 0.5;
        my = (event.clientY - rect.top) / rect.height - 0.5;
      },
      { signal },
    );
    stage.addEventListener(
      'pointerleave',
      () => {
        mx = my = 0;
      },
      { signal },
    );
    document.addEventListener('visibilitychange', start, { signal });
  }
  const size = new ResizeObserver(fit);
  size.observe(lamp);
  if (type) size.observe(type);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    start();
  });
  visibility.observe(lamp);

  return () => {
    visible = false;
    cancelAnimationFrame(frame);
    size.disconnect();
    visibility.disconnect();
    events.abort();
  };
}
