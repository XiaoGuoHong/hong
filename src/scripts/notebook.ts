import { useCanvasLight } from '../lib/perf-flags';

function drawTitle(canvas: HTMLCanvasElement) {
  canvas.width = 285 * 3;
  canvas.height = 133 * 3;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(3, 3);
  const draw = (path: string) => ctx.fill(new Path2D(path), 'evenodd');
  ctx.fillStyle = '#21201e';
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
const { sin, cos, abs, floor } = Math;
function ramp(hex: string) {
  const colors = hex.split(' ').map((value) => value.match(/../g)!.map((n) => parseInt(n, 16)));
  return Array.from({ length: 256 }, (_, i) => {
    const s = (i / 255) * (colors.length - 1);
    const k = Math.min(floor(s), colors.length - 2);
    return colors[k].map((v, j) => Math.round(v + (colors[k + 1][j] - v) * (s - k)));
  });
}
const colors = ramp('486e84 79cfb8 d4ef71 f6e59d efaaa5 bc96ed a093ec 92c8fa');
const inks = ramp('0a5c72 007153 638125 c47d1d d04945 a5409e 613acd 2946b6').map((rgb) => 'rgb(' + rgb.join(',') + ')');
const rgb = [27, 29, 25];
const pulse = (x: number) => 1 / (1 + x * x);
const smooth = (x: number) => x * x * (3 - 2 * x);

const maxCols = useCanvasLight ? 176 : 380;
const areaBudget = useCanvasLight ? 24000 : 96000;
const minCell = useCanvasLight ? 14 : 7;
const maxCell = useCanvasLight ? 20 : 12;
const cellDivisor = useCanvasLight ? 28 : 58;
const frameInterval = useCanvasLight ? 200 : 60;
const maxDelta = useCanvasLight ? 260 : 100;

let lamp: HTMLCanvasElement | null = null;
let type: HTMLCanvasElement | null = null;
let film: CanvasRenderingContext2D | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let w = 0;
let h = 0;
let cols = 0;
let rows = 0;
let pixels: ImageData | null = null;
let ox = 0;
let oy = 0;
let cells: { x: number; y: number; alpha: number }[] = [];
let frame = 0;
let time = 0;
let last = 0;
let dx = 0;
let dy = 0;
let mx = 0;
let my = 0;
let visible = true;
let motion = true;
let pauseCount = 0;
let dirty = false;
let initialized = false;
let resizeObserver: ResizeObserver | null = null;
let visibilityObserver: IntersectionObserver | null = null;

function updateCells() {
  if (!type) return;
  cells = [];
  const cw = type.clientWidth;
  const ch = type.clientHeight;
  if (!cw || !ch) return;
  const cell = Math.min(maxCell, Math.max(minCell, Math.round(cw / cellDivisor)));
  const index = document.querySelector<HTMLElement>('.yellow-index');
  const avoid = index
    ? Array.from(
        index.querySelectorAll<HTMLElement>(':is(.book-mark, i, p, span, time, .icon, .index-end)'),
        (el) => el.getBoundingClientRect(),
      )
    : [];
  const rect = type.getBoundingClientRect();
  for (let y = cell / 2; y < ch; y += cell) {
    for (let x = cell / 2; x < cw; x += cell) {
      let gap = 1;
      if (avoid.length) {
        for (const box of avoid) {
          const X = x + rect.left;
          const Y = y + rect.top;
          const outside = Math.max(box.left - X, X - box.right, box.top - Y, Y - box.bottom);
          gap = Math.min(gap, smooth(clamp((outside + 1) / (1.45 * cell))));
        }
      }
      cells.push({ x, y, alpha: 0.065 + gap * 0.935 });
    }
  }
}

let hue = 0;
let lum = 0;
let glyph = 0;
function sample(x: number, y: number, t: number) {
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
}

function draw() {
  if (!w || !h || !pixels || !film || !lamp) return;
  const data = pixels.data;
  const t = time * 0.48;
  for (let i = 0, p = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++, p += 4) {
      const x = j / cols;
      const y = i / rows;
      sample(x, y, t);
      const c = colors[floor(hue * 255)];
      data[p] = rgb[0] + (c[0] - rgb[0]) * lum;
      data[p + 1] = rgb[1] + (c[1] - rgb[1]) * lum;
      data[p + 2] = rgb[2] + (c[2] - rgb[2]) * lum;
      data[p + 3] = 255;
    }
  }
  film.putImageData(pixels, 0, 0);
  if (!ctx || !type) return;
  ctx.clearRect(0, 0, type.width, type.height);
  const characters = ' .:-=+*#%@';
  for (const { x, y, alpha } of cells) {
    sample((x + ox) / w, (y + oy) / h, t);
    if (glyph < 0.055) continue;
    const sway = 0.055 * sin(x * 0.07 + y * 0.11 + t) + 0.045 * cos(y * 0.31 - x * 0.06 + t * 0.7);
    const power = clamp(glyph + sway);
    ctx.globalAlpha = alpha * clamp(power * 1.65) * 0.84;
    ctx.fillStyle = inks[floor(hue * 255)];
    ctx.fillText(characters[floor(power * 8) + 1], x, y);
  }
  ctx.globalAlpha = 1;
}

function start() {
  if (!frame && !paused() && visible && !document.hidden && w && h && motion) {
    frame = requestAnimationFrame(update);
  }
}

function paused() {
  return pauseCount > 0;
}

function update(now: number) {
  frame = 0;
  if (paused()) return;
  if (now - last >= frameInterval) {
    time += Math.min(maxDelta, now - last) * 0.001;
    last = now;
    dx += (mx - dx) * 0.1;
    dy += (my - dy) * 0.1;
    draw();
  }
  start();
}

function fit() {
  if (!lamp || !type) return;
  const cw = lamp.clientWidth;
  const ch = lamp.clientHeight;
  if (!cw || !ch) return;
  w = cw;
  h = ch;
  cols = lamp.width = Math.min(maxCols, Math.ceil(w / (useCanvasLight ? 4 : 2)), Math.floor(Math.sqrt((areaBudget * w) / h)));
  rows = lamp.height = Math.ceil((cols * h) / w);
  pixels = film!.createImageData(cols, rows);
  const desk = lamp.getBoundingClientRect();
  const rect = type.getBoundingClientRect();
  const tw = type.clientWidth;
  const th = type.clientHeight;
  if (!tw || !th) return;
  ox = rect.left - desk.left;
  oy = rect.top - desk.top;
  type.width = tw * 2;
  type.height = th * 2;
  ctx = type.getContext('2d');
  if (ctx) {
    ctx.scale(2, 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cell = Math.min(maxCell, Math.max(minCell, Math.round(tw / cellDivisor)));
    ctx.font = '500 ' + Math.round(cell * 1.15) + 'px Consolas, monospace';
  }
  updateCells();
  if (paused()) {
    dirty = true;
    return;
  }
  dirty = false;
  draw();
  start();
}

function refreshStage() {
  const mark = document.querySelector<HTMLCanvasElement>('.yellow-index canvas');
  if (mark) drawTitle(mark);
  if (!lamp || !type) return;
  if (dirty) {
    fit();
    return;
  }
  updateCells();
  if (paused()) return;
  draw();
  start();
}

export function initNotebook() {
  if (initialized) return;
  initialized = true;
  lamp = document.querySelector<HTMLCanvasElement>('.desk-art');
  type = document.querySelector<HTMLCanvasElement>('.paper-art');
  if (!lamp || !type) return;
  film = lamp.getContext('2d', { alpha: false });
  if (!film) return;
  const book = document.querySelector<HTMLElement>('.book-pad');
  if (book) book.style.setProperty('--grain', texture);
  const mark = document.querySelector<HTMLCanvasElement>('.yellow-index canvas');
  if (mark) drawTitle(mark);

  document.addEventListener(
    'pointermove',
    (event) => {
      if (!lamp) return;
      const rect = lamp.getBoundingClientRect();
      mx = (event.clientX - rect.left) / rect.width - 0.5;
      my = (event.clientY - rect.top) / rect.height - 0.5;
    },
    { passive: true },
  );
  document.addEventListener(
    'pointerleave',
    () => {
      mx = my = 0;
    },
    { passive: true },
  );
  document.addEventListener('visibilitychange', start);

  resizeObserver = new ResizeObserver(fit);
  resizeObserver.observe(lamp);
  resizeObserver.observe(type);
  visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    start();
  });
  visibilityObserver.observe(lamp);
  fit();
}

export function pausePainting() {
  pauseCount++;
  if (pauseCount === 1) {
    cancelAnimationFrame(frame);
    frame = 0;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pauseCount = Math.max(0, pauseCount - 1);
    if (pauseCount === 0) refreshStage();
  };
}

export function refreshPainting() {
  refreshStage();
}

export function setPaintingMotion(next: boolean) {
  motion = next;
  if (!motion) {
    cancelAnimationFrame(frame);
    frame = 0;
  } else {
    refreshStage();
  }
}

document.fonts?.addEventListener('loadingdone', () => {
  if (initialized && !paused()) fit();
});
