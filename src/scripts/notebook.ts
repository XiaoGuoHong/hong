import { lightEngine } from '../lib/perf-flags';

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
const pulse = (x: number) => 1 / (1 + x * x);
const smooth = (x: number) => x * x * (3 - 2 * x);
function ramp(hex: string) {
  const colors = hex.split(' ').map((value) => value.match(/../g)!.map((n) => parseInt(n, 16)));
  return Array.from({ length: 256 }, (_, i) => {
    const s = (i / 255) * (colors.length - 1);
    const k = Math.min(floor(s), colors.length - 2);
    return colors[k].map((v, j) => Math.round(v + (colors[k + 1][j] - v) * (s - k)));
  });
}
const colors = ramp('486e84 79cfb8 d4ef71 f6e59d efaaa5 bc96ed a093ec 92c8fa');
const rgb = [27, 29, 25];

interface LightRenderer {
  fit(): void;
  refresh(): void;
  start(): void;
  stop(): void;
  setPointer(mx: number, my: number): void;
}

function create2DRenderer(canvas: HTMLCanvasElement): LightRenderer | null {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;
  const MAX_COLS = 120;
  const AREA_BUDGET = 6000;
  let cols = 0;
  let rows = 0;
  let pixels: ImageData | null = null;
  let pixelData: Uint8ClampedArray | null = null;
  let uBuf = new Float32Array(0);
  let curveBuf = new Float32Array(0);
  let invBuf = new Float32Array(0);
  let hueBuf = new Float32Array(0);
  let a1Buf = new Float32Array(0);
  let a2Buf = new Float32Array(0);
  let a3Buf = new Float32Array(0);
  let xBuf = new Float32Array(0);
  let time = 0;
  let last = 0;
  let frame = 0;
  let active = false;
  let dx = 0;
  let dy = 0;
  let targetX = 0;
  let targetY = 0;

  function size() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return false;
    const nextCols = Math.max(8, Math.min(MAX_COLS, Math.floor(Math.sqrt((AREA_BUDGET * w) / h))));
    const nextRows = Math.max(1, Math.ceil((nextCols * h) / w));
    if (nextCols !== cols || nextRows !== rows) {
      cols = nextCols;
      rows = nextRows;
      canvas.width = cols;
      canvas.height = rows;
      pixels = ctx!.createImageData(cols, rows);
      pixelData = pixels.data;
      uBuf = new Float32Array(cols);
      curveBuf = new Float32Array(cols);
      invBuf = new Float32Array(cols);
      hueBuf = new Float32Array(cols);
      a1Buf = new Float32Array(cols);
      a2Buf = new Float32Array(cols);
      a3Buf = new Float32Array(cols);
      xBuf = new Float32Array(cols);
      for (let j = 0; j < cols; j++) xBuf[j] = (j + 0.5) / cols;
    }
    return Boolean(pixels);
  }

  function draw() {
    if (!pixels || !pixelData || !ctx || !cols || !rows) return;
    const data = pixelData;
    const t = time * 0.48;
    const shiftY = 0.062 * sin(t * 0.84) + 0.22 * dy;
    const swayT = sin(t * 1.7);
    for (let j = 0; j < cols; j++) {
      const u = xBuf[j] + 0.026 * swayT;
      uBuf[j] = u;
      curveBuf[j] = 0.79 - 0.57 * u + 0.085 * sin(6.2 * u + t) + 0.024 * sin(13 * u - 1.3 * t);
      invBuf[j] = 1 / (0.22 + 0.05 * cos(6 * u + t));
      hueBuf[j] = -0.09 + 1.15 * u + dx * 0.4;
      a1Buf[j] = 8 * u - t;
      a2Buf[j] = 12 * u + 1.8 * t;
      a3Buf[j] = 4 * u + t;
    }
    let p = 0;
    for (let i = 0; i < rows; i++) {
      const y = (i + 0.5) / rows;
      for (let j = 0; j < cols; j++, p += 4) {
        const u = uBuf[j];
        const d = (y - curveBuf[j] - shiftY) * invBuf[j];
        const f = 0.27 * sin(a1Buf[j] + d * 1.4) + 0.09 * sin(a2Buf[j] + d * 4.1);
        const wash =
          0.25 +
          0.47 * pulse((d - f) * 2.6) +
          0.21 * pulse((d + f + 0.34) * 5) +
          0.09 * sin(10 * d + a3Buf[j]);
        const lum = smooth(clamp((1.12 - abs(d)) * 3.8)) * wash;
        const hue = clamp(hueBuf[j] + 0.17 * d + 0.105 * sin(5 * d + u * 5 + t));
        const c = colors[floor(hue * 255)];
        data[p] = rgb[0] + (c[0] - rgb[0]) * lum;
        data[p + 1] = rgb[1] + (c[1] - rgb[1]) * lum;
        data[p + 2] = rgb[2] + (c[2] - rgb[2]) * lum;
        data[p + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }

  function tick(now: number) {
    frame = 0;
    if (!active) return;
    frame = requestAnimationFrame(tick);
    if (!last) last = now;
    const delta = Math.min(64, now - last);
    last = now;
    time += delta * 0.001;
    dx += (targetX - dx) * 0.12;
    dy += (targetY - dy) * 0.12;
    draw();
  }

  return {
    fit() {
      if (size()) draw();
    },
    refresh() {
      draw();
    },
    start() {
      if (active) return;
      active = true;
      last = 0;
      frame = requestAnimationFrame(tick);
    },
    stop() {
      active = false;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
    setPointer(mx: number, my: number) {
      targetX = mx;
      targetY = my;
    },
  };
}

const VERT = 'attribute vec2 aPos; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }';

const FRAG = `
precision mediump float;
uniform vec2 uRes;
uniform float uT;
uniform float uDx;
uniform float uDy;
uniform vec3 uColors[8];
float pulse(float x) { return 1.0 / (1.0 + x * x); }
float smoothstep01(float x) { return x * x * (3.0 - 2.0 * x); }
vec3 rampColor(float h) {
  float s = clamp(h, 0.0, 1.0) * 7.0;
  if (s < 1.0) return mix(uColors[0], uColors[1], s);
  if (s < 2.0) return mix(uColors[1], uColors[2], s - 1.0);
  if (s < 3.0) return mix(uColors[2], uColors[3], s - 2.0);
  if (s < 4.0) return mix(uColors[3], uColors[4], s - 3.0);
  if (s < 5.0) return mix(uColors[4], uColors[5], s - 4.0);
  if (s < 6.0) return mix(uColors[5], uColors[6], s - 5.0);
  return mix(uColors[6], uColors[7], s - 6.0);
}
void main() {
  float x = gl_FragCoord.x / uRes.x;
  float y = 1.0 - gl_FragCoord.y / uRes.y;
  float t = uT;
  float u = x + 0.026 * sin(t * 1.7);
  float curve = 0.79 - 0.57 * u + 0.085 * sin(6.2 * u + t) + 0.024 * sin(13.0 * u - 1.3 * t);
  float d = (y - curve - 0.062 * sin(t * 0.84) - 0.22 * uDy) / (0.22 + 0.05 * cos(6.0 * u + t));
  float f = 0.27 * sin(8.0 * u + d * 1.4 - t) + 0.09 * sin(12.0 * u + d * 4.1 + 1.8 * t);
  float wash = 0.25 + 0.47 * pulse((d - f) * 2.6) + 0.21 * pulse((d + f + 0.34) * 5.0) + 0.09 * sin(10.0 * d + 4.0 * u + t);
  float lum = smoothstep01(clamp((1.12 - abs(d)) * 3.8, 0.0, 1.0)) * wash;
  float hue = clamp(-0.09 + 1.15 * u + 0.17 * d + 0.105 * sin(5.0 * d + u * 5.0 + t) + uDx * 0.4, 0.0, 1.0);
  vec3 c = rampColor(hue);
  vec3 color = vec3(27.0, 29.0, 25.0) / 255.0;
  color += (c - color) * lum;
  gl_FragColor = vec4(color, 1.0);
}
`;

const FRAG_WITH_RES = FRAG;

function createGlRenderer(canvas: HTMLCanvasElement): LightRenderer | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = (canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    }) || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const shader = gl!.createShader(type);
    if (!shader) return null;
    gl!.shaderSource(shader, src);
    gl!.compileShader(shader);
    if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
      gl!.deleteShader(shader);
      return null;
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG_WITH_RES);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uT = gl.getUniformLocation(program, 'uT');
  const uDx = gl.getUniformLocation(program, 'uDx');
  const uDy = gl.getUniformLocation(program, 'uDy');
  const uRes = gl.getUniformLocation(program, 'uRes');
  const uColors = gl.getUniformLocation(program, 'uColors');
  const palette = [0x48, 0x6e, 0x84, 0x79, 0xcf, 0xb8, 0xd4, 0xef, 0x71, 0xf6, 0xe5, 0x9d, 0xef, 0xaa, 0xa5, 0xbc, 0x96, 0xed, 0xa0, 0x93, 0xec, 0x92, 0xc8, 0xfa].map((v) => v / 255);
  if (uColors) gl.uniform3fv(uColors, new Float32Array(palette));

  const MAX_PIXELS = 25000;
  let cssW = 0;
  let cssH = 0;
  let time = 0;
  let last = 0;
  let frame = 0;
  let active = false;
  let dx = 0;
  let dy = 0;
  let targetX = 0;
  let targetY = 0;

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return false;
    cssW = w;
    cssH = h;
    const dpr = window.devicePixelRatio || 1;
    const area = w * h;
    const scale = Math.min(dpr, 1.5, Math.sqrt(MAX_PIXELS / area));
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    gl!.viewport(0, 0, canvas.width, canvas.height);
    if (uRes) gl!.uniform2f(uRes, canvas.width, canvas.height);
    return true;
  }

  function draw() {
    if (!gl) return;
    gl.uniform1f(uT, time * 0.48);
    gl.uniform1f(uDx, dx);
    gl.uniform1f(uDy, dy);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function tick(now: number) {
    frame = 0;
    if (!active) return;
    frame = requestAnimationFrame(tick);
    if (!last) last = now;
    const delta = Math.min(64, now - last);
    last = now;
    time += delta * 0.001;
    dx += (targetX - dx) * 0.12;
    dy += (targetY - dy) * 0.12;
    draw();
  }

  return {
    fit() {
      if (resize()) draw();
    },
    refresh() {
      draw();
    },
    start() {
      if (active) return;
      active = true;
      last = 0;
      frame = requestAnimationFrame(tick);
    },
    stop() {
      active = false;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
    setPointer(mx: number, my: number) {
      targetX = mx;
      targetY = my;
    },
  };
}

function createCssRenderer(el: HTMLElement): LightRenderer {
  return {
    fit() {},
    refresh() {},
    start() {
      el.removeAttribute('data-paused');
    },
    stop() {
      el.setAttribute('data-paused', '');
    },
    setPointer() {},
  };
}

let lamp: HTMLElement | null = null;
let renderer: LightRenderer | null = null;
let motion = true;
let visible = true;
let pauseCount = 0;
let active = false;
let dirty = false;
let initialized = false;
let resizeObserver: ResizeObserver | null = null;
let visibilityObserver: IntersectionObserver | null = null;
let targetX = 0;
let targetY = 0;

function shouldRun() {
  return motion && visible && !document.hidden && pauseCount === 0;
}

function syncRunning() {
  if (!renderer) return;
  const next = shouldRun();
  if (next === active) return;
  active = next;
  if (active) renderer.start();
  else renderer.stop();
}

function refreshStage() {
  const mark = document.querySelector<HTMLCanvasElement>('.yellow-index canvas');
  if (mark) drawTitle(mark);
  if (!renderer) return;
  dirty = false;
  renderer.fit();
}

export function initNotebook() {
  if (initialized) return;
  initialized = true;
  lamp = document.querySelector<HTMLElement>('.desk-art');
  const book = document.querySelector<HTMLElement>('.book-pad');
  if (book) book.style.setProperty('--grain', texture);
  const mark = document.querySelector<HTMLCanvasElement>('.yellow-index canvas');
  if (mark) drawTitle(mark);
  if (!lamp) return;
  if (lightEngine === 'css') {
    renderer = createCssRenderer(lamp);
  } else if (lightEngine === 'gl') {
    renderer = createGlRenderer(lamp as HTMLCanvasElement) || create2DRenderer(lamp as HTMLCanvasElement);
  } else {
    renderer = create2DRenderer(lamp as HTMLCanvasElement);
  }
  if (!renderer) return;

  document.addEventListener(
    'pointermove',
    (event) => {
      if (!lamp) return;
      const rect = lamp.getBoundingClientRect();
      targetX = (event.clientX - rect.left) / rect.width - 0.5;
      targetY = (event.clientY - rect.top) / rect.height - 0.5;
      renderer?.setPointer(targetX, targetY);
    },
    { passive: true },
  );
  document.addEventListener(
    'pointerleave',
    () => {
      targetX = targetY = 0;
      renderer?.setPointer(0, 0);
    },
    { passive: true },
  );
  document.addEventListener('visibilitychange', syncRunning);

  resizeObserver = new ResizeObserver(() => {
    if (!renderer) return;
    if (!shouldRun()) {
      dirty = true;
      return;
    }
    renderer.fit();
  });
  resizeObserver.observe(lamp);
  visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncRunning();
  });
  visibilityObserver.observe(lamp);
  renderer.fit();
  syncRunning();
}

export function pausePainting() {
  pauseCount++;
  if (pauseCount === 1) {
    active = false;
    renderer?.stop();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pauseCount = Math.max(0, pauseCount - 1);
    if (pauseCount === 0) {
      dirty = false;
      refreshStage();
      syncRunning();
    }
  };
}

export function refreshPainting() {
  refreshStage();
  syncRunning();
}

export function setPaintingMotion(next: boolean) {
  motion = next;
  if (!motion) {
    active = false;
    renderer?.stop();
  } else {
    refreshStage();
    syncRunning();
  }
}

document.fonts?.addEventListener('loadingdone', () => {
  if (initialized && pauseCount === 0) renderer?.fit();
});
