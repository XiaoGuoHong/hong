import type { PageBitmap } from './bitmap';

export type CurlKind = 'css' | 'webgl';
export type TurnSide = 'next' | 'prev';

export interface CurlRenderer {
  kind: CurlKind;
  persistent?: boolean;
  render(progress: number, side: TurnSide): void;
  destroy(): void;
}

interface Pt {
  x: number;
  y: number;
}

export interface FoldGeometry {
  W: number;
  H: number;
  p: number;
  side: TurnSide;
  fw: number;
  fh: number;
  nx: number;
  ny: number;
  c: number;
  norm: number;
  A: Pt;
  B: Pt;
  remain: Pt[];
  folded: Pt[];
}

const MULT = 2.6;

function clipHalfPlane(poly: Pt[], evalS: (p: Pt) => number, keepPositive: boolean): Pt[] {
  if (!poly.length) return [];
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = evalS(a) * (keepPositive ? 1 : -1);
    const sb = evalS(b) * (keepPositive ? 1 : -1);
    const ina = sa >= 0;
    const inb = sb >= 0;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

export function foldGeometry(W: number, H: number, progress: number, side: TurnSide): FoldGeometry {
  const p = Math.max(0, Math.min(1, progress));
  const fw = Math.max(0.0001, p * MULT * W);
  const fh = Math.max(0.0001, p * MULT * H);
  const nx = fh;
  const ny = fw;
  const c = -fh * W - fw * (H - fh);
  const norm = Math.hypot(nx, ny) || 1;
  const s = (pt: Pt) => nx * pt.x + ny * pt.y + c;
  const rect: Pt[] = [
    { x: 0, y: 0 },
    { x: W, y: 0 },
    { x: W, y: H },
    { x: 0, y: H },
  ];
  const toOut = (pt: Pt): Pt => ({ x: side === 'prev' ? W - pt.x : pt.x, y: pt.y });
  const remainM = p <= 0.0005 ? rect : clipHalfPlane(rect, s, false);
  const foldedM = p <= 0.0005 ? [] : clipHalfPlane(rect, s, true);
  const A = toOut({ x: W, y: H - fh });
  const B = toOut({ x: W - fw, y: H });
  return {
    W,
    H,
    p,
    side,
    fw,
    fh,
    nx,
    ny,
    c,
    norm,
    A,
    B,
    remain: remainM.map(toOut),
    folded: foldedM.map(toOut),
  };
}

function polyToClip(poly: Pt[]): string {
  if (!poly.length) return 'polygon(0 0, 0 0, 0 0)';
  return 'polygon(' + poly.map((pt) => pt.x.toFixed(2) + 'px ' + pt.y.toFixed(2) + 'px').join(', ') + ')';
}

function bitmapCanvas(bitmap: PageBitmap, which: 'front' | 'back'): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = bitmap.width * bitmap.dpr;
  c.height = bitmap.height * bitmap.dpr;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bitmap[which], 0, 0);
  return c;
}

export class CssCurlRenderer implements CurlRenderer {
  kind: CurlKind = 'css';
  private root: HTMLElement;
  private under: HTMLCanvasElement;
  private leaf: HTMLElement;
  private front: HTMLCanvasElement;
  private flap: HTMLElement;
  private back: HTMLCanvasElement;
  private shade: HTMLElement;
  private from: PageBitmap;
  private W: number;
  private H: number;

  constructor(container: HTMLElement, from: PageBitmap, to: PageBitmap) {
    this.from = from;
    this.W = from.width;
    this.H = from.height;
    this.root = document.createElement('div');
    this.root.className = 'curl-css';
    this.shade = document.createElement('div');
    this.shade.className = 'curl-shade';
    this.under = bitmapCanvas(to, 'front');
    this.under.className = 'curl-under';
    this.leaf = document.createElement('div');
    this.leaf.className = 'curl-leaf';
    this.front = bitmapCanvas(from, 'front');
    this.front.className = 'curl-front';
    this.leaf.appendChild(this.front);
    this.flap = document.createElement('div');
    this.flap.className = 'curl-flap';
    this.back = bitmapCanvas(from, 'back');
    this.back.className = 'curl-back';
    this.flap.appendChild(this.back);
    this.root.append(this.shade, this.under, this.leaf, this.flap);
    container.appendChild(this.root);
    this.render(0, 'next');
  }

  render(progress: number, side: TurnSide) {
    const p = Math.max(0, Math.min(1, progress));
    const g = foldGeometry(this.W, this.H, p, side);
    this.root.classList.toggle('is-prev', side === 'prev');
    const none = g.folded.length === 0;
    if (none || p <= 0.0005) {
      this.leaf.style.clipPath = 'none';
      this.leaf.style.visibility = 'visible';
      this.flap.style.visibility = 'hidden';
      this.shade.style.opacity = '0';
      return;
    }
    if (!g.remain.length) {
      this.leaf.style.visibility = 'hidden';
    } else {
      this.leaf.style.visibility = 'visible';
      this.leaf.style.clipPath = polyToClip(g.remain);
    }
    this.flap.style.visibility = 'visible';
    this.flap.style.clipPath = polyToClip(g.folded);
    const A = g.A;
    const B = g.B;
    const theta = Math.atan2(B.y - A.y, B.x - A.x);
    const c2 = Math.cos(2 * theta);
    const s2 = Math.sin(2 * theta);
    const e = A.x - (c2 * A.x + s2 * A.y);
    const f = A.y - (s2 * A.x - c2 * A.y);
    const lift = Math.sin(Math.PI * p) * 0.055 * Math.min(this.W, this.H);
    this.flap.style.transform =
      'matrix3d(' +
      [
        c2.toFixed(5), s2.toFixed(5), 0, 0,
        s2.toFixed(5), (-c2).toFixed(5), 0, 0,
        0, 0, 1, 0,
        e.toFixed(2), f.toFixed(2), lift.toFixed(2), 1,
      ].join(',') +
      ')';
    this.shade.style.opacity = String(Math.min(1, p * 2.6));
  }

  destroy() {
    this.root.remove();
  }
}

const LEAF_VERT = `
attribute vec2 aPos;
attribute vec2 aUv;
attribute float aS;
uniform vec2 uSize;
varying vec2 vUv;
varying float vS;
void main() {
  vec2 clip = vec2(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  vUv = aUv;
  vS = aS;
}
`;

const LEAF_FRAG = `
precision mediump float;
varying vec2 vUv;
varying float vS;
uniform sampler2D uFront;
uniform sampler2D uBack;
uniform float uMinDim;
uniform float uProgress;
void main() {
  vec3 col;
  if (vS > 0.0) {
    col = texture2D(uBack, vUv).rgb;
  } else {
    col = texture2D(uFront, vUv).rgb;
  }
  float sNorm = vS / uMinDim;
  float edge = 1.0 - smoothstep(0.0, 0.022, abs(sNorm));
  col += vec3(1.0, 0.96, 0.82) * edge * (0.34 + 0.3 * uProgress);
  float shade = smoothstep(0.0, 0.55, sNorm);
  col *= 1.0 - shade * 0.16;
  float underLight = smoothstep(-0.25, 0.0, sNorm);
  col *= 1.0 - underLight * 0.08;
  gl_FragColor = vec4(col, 1.0);
}
`;

const UNDER_VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  gl_Position = vec4(aPos * 2.0 - 1.0, 0.0, 1.0);
  vUv = vec2(aPos.x, 1.0 - aPos.y);
}
`;

const UNDER_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uUnder;
uniform float uW;
uniform float uH;
uniform float uSide;
uniform float uNx;
uniform float uNy;
uniform float uC;
uniform float uDistScale;
uniform float uProgress;
void main() {
  vec3 col = texture2D(uUnder, vUv).rgb;
  float x = (uSide < 0.0 ? 1.0 - vUv.x : vUv.x) * uW;
  float y = vUv.y * uH;
  float s = uNx * x + uNy * y + uC;
  float dist = s * uDistScale;
  float crease = (1.0 - smoothstep(0.0, 0.13, abs(dist))) * 0.46;
  float castTerm = smoothstep(0.0, 0.1, dist) * (1.0 - smoothstep(0.1, 0.72, dist)) * 0.26;
  float shadow = clamp((crease + castTerm) * uProgress, 0.0, 0.72);
  col *= 1.0 - shadow;
  gl_FragColor = vec4(col, 1.0);
}
`;

export class WebglCurlRenderer implements CurlRenderer {
  kind: CurlKind = 'webgl';
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private leafProg: WebGLProgram;
  private underProg: WebGLProgram;
  private leafBuf: WebGLBuffer;
  private underBuf: WebGLBuffer;
  private indexBuf: WebGLBuffer;
  private textures: WebGLTexture[] = [];
  private cols = 20;
  private rows = 26;
  private vertData: Float32Array;
  private indexCount: number;
  private W: number;
  private H: number;
  private texFrom: HTMLCanvasElement | null = null;
  private texTo: HTMLCanvasElement | null = null;
  private attrPosU = 0;
  private attrPos = 0;
  private attrUv = 0;
  private attrS = 0;
  private uni: Record<string, WebGLUniformLocation | null> = {};

  constructor(container: HTMLElement, from: PageBitmap, to: PageBitmap) {
    this.W = from.width;
    this.H = from.height;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'curl-gl';
    const dpr = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    container.appendChild(this.canvas);
    const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) {
      this.canvas.remove();
      throw new Error('webgl-unavailable');
    }
    this.gl = gl;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(sh));
      return sh;
    };
    const link = (vs: string, fs: string) => {
      const p = gl.createProgram()!;
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
      return p;
    };
    this.leafProg = link(LEAF_VERT, LEAF_FRAG);
    this.underProg = link(UNDER_VERT, UNDER_FRAG);
    this.leafBuf = gl.createBuffer()!;
    this.underBuf = gl.createBuffer()!;
    this.indexBuf = gl.createBuffer()!;
    const vcount = (this.cols + 1) * (this.rows + 1);
    this.vertData = new Float32Array(vcount * 5);
    const indices = new Uint16Array(this.cols * this.rows * 6);
    let k = 0;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const a = r * (this.cols + 1) + c;
        const b = a + 1;
        const d = a + this.cols + 1;
        const e = d + 1;
        indices[k++] = a; indices[k++] = d; indices[k++] = b;
        indices[k++] = b; indices[k++] = d; indices[k++] = e;
      }
    }
    this.indexCount = indices.length;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.underBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.textures = [this.makeTexture(), this.makeTexture(), this.makeTexture()];
    this.attrPosU = gl.getAttribLocation(this.underProg, 'aPos');
    this.attrPos = gl.getAttribLocation(this.leafProg, 'aPos');
    this.attrUv = gl.getAttribLocation(this.leafProg, 'aUv');
    this.attrS = gl.getAttribLocation(this.leafProg, 'aS');
    const names: [WebGLProgram, string][] = [
      [this.underProg, 'uUnder'], [this.underProg, 'uW'], [this.underProg, 'uH'], [this.underProg, 'uSide'],
      [this.underProg, 'uNx'], [this.underProg, 'uNy'], [this.underProg, 'uC'], [this.underProg, 'uDistScale'],
      [this.underProg, 'uProgress'], [this.leafProg, 'uFront'], [this.leafProg, 'uBack'],
      [this.leafProg, 'uSize'], [this.leafProg, 'uMinDim'], [this.leafProg, 'uProgress'],
    ];
    for (const [prog, name] of names) this.uni[name] = gl.getUniformLocation(prog, name);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 1);
    this.setBitmaps(from, to);
  }

  attach(container: HTMLElement) {
    if (!this.canvas.isConnected) container.appendChild(this.canvas);
  }

  detach() {
    this.canvas.remove();
  }

  setBitmaps(from: PageBitmap, to: PageBitmap) {
    if (this.texFrom === from.front && this.texTo === to.front) return;
    const gl = this.gl;
    const upload = (tex: WebGLTexture, source: HTMLCanvasElement) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    };
    upload(this.textures[0], from.front);
    upload(this.textures[1], from.back);
    upload(this.textures[2], to.front);
    this.texFrom = from.front;
    this.texTo = to.front;
  }

  private makeTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  render(progress: number, side: TurnSide) {
    const gl = this.gl;
    const p = Math.max(0, Math.min(1, progress));
    const W = this.W;
    const H = this.H;
    const mult = 2.6;
    const fw = Math.max(0.0001, p * mult * W);
    const fh = Math.max(0.0001, p * mult * H);
    const nx = fh;
    const ny = fw;
    const c = -fh * W - fw * (H - fh);
    const norm = Math.hypot(nx, ny) || 1;
    const invNorm = 1 / norm;
    const invNorm2 = invNorm * invNorm;
    const minDim = Math.min(W, H);
    const liftAmp = 0.16 * minDim * Math.sin(Math.PI * p);
    const camDist = W * 1.9;
    const invCam = 1 / camDist;
    const cols = this.cols;
    const rows = this.rows;
    const data = this.vertData;
    const mirror = side === 'prev';
    const invW = 1 / W;
    const invH = 1 / H;
    let ptr = 0;
    for (let r = 0; r <= rows; r++) {
      const v = (r / rows) * H;
      const vn = v * invH;
      for (let col = 0; col <= cols; col++) {
        const u = (col / cols) * W;
        const xm = mirror ? W - u : u;
        const s = nx * xm + ny * v + c;
        let ox = xm;
        let oy = v;
        if (s > 0) {
          ox = xm - 2 * s * invNorm2 * nx;
          oy = v - 2 * s * invNorm2 * ny;
          const dist = s * invNorm;
          const q = Math.min(1, dist / (minDim * 0.75));
          const z = liftAmp * (1 - Math.exp(-3.2 * q));
          const scale = 1 / (1 - z * invCam);
          ox = W / 2 + (ox - W / 2) * scale;
          oy = H / 2 + (oy - H / 2) * scale;
        }
        data[ptr++] = mirror ? W - ox : ox;
        data[ptr++] = oy;
        data[ptr++] = u * invW;
        data[ptr++] = vn;
        data[ptr++] = s / minDim;
      }
    }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.underProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.underBuf);
    gl.enableVertexAttribArray(this.attrPosU);
    gl.vertexAttribPointer(this.attrPosU, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[2]);
    gl.uniform1i(this.uni.uUnder, 2);
    gl.uniform1f(this.uni.uW, W);
    gl.uniform1f(this.uni.uH, H);
    gl.uniform1f(this.uni.uSide, mirror ? -1 : 1);
    gl.uniform1f(this.uni.uNx, nx);
    gl.uniform1f(this.uni.uNy, ny);
    gl.uniform1f(this.uni.uC, c);
    gl.uniform1f(this.uni.uDistScale, invNorm / minDim);
    gl.uniform1f(this.uni.uProgress, p);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    {
      gl.useProgram(this.leafProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.leafBuf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      const stride = 20;
      gl.enableVertexAttribArray(this.attrPos);
      gl.vertexAttribPointer(this.attrPos, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.attrUv);
      gl.vertexAttribPointer(this.attrUv, 2, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(this.attrS);
      gl.vertexAttribPointer(this.attrS, 1, gl.FLOAT, false, stride, 16);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);
      gl.uniform1i(this.uni.uFront, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[1]);
      gl.uniform1i(this.uni.uBack, 1);
      gl.uniform2f(this.uni.uSize, W, H);
      gl.uniform1f(this.uni.uMinDim, minDim);
      gl.uniform1f(this.uni.uProgress, p);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    }
  }

  destroy() {
    const gl = this.gl;
    try {
      for (const tex of this.textures) gl.deleteTexture(tex);
      gl.deleteBuffer(this.leafBuf);
      gl.deleteBuffer(this.underBuf);
      gl.deleteBuffer(this.indexBuf);
      gl.deleteProgram(this.leafProg);
      gl.deleteProgram(this.underProg);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {}
    this.canvas.remove();
  }
}

export function createCurlRenderer(kind: CurlKind, container: HTMLElement, from: PageBitmap, to: PageBitmap): CurlRenderer {
  if (kind === 'webgl') {
    try {
      return new WebglCurlRenderer(container, from, to);
    } catch (err) {
      (window as unknown as { __hongCurlFallback?: string }).__hongCurlFallback = String(err);
      container.replaceChildren();
      return new CssCurlRenderer(container, from, to);
    }
  }
  return new CssCurlRenderer(container, from, to);
}