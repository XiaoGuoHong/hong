export interface PageBitmap {
  front: HTMLCanvasElement;
  back: HTMLCanvasElement;
  width: number;
  height: number;
  dpr: number;
}

const PAPER = '#fff1a6';
const GUTTER = 0.145;
const RULE = 'rgba(88, 131, 154, 0.28)';

function isTransparent(color: string): boolean {
  if (!color || color === 'transparent') return true;
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (!m) return false;
  const parts = m[1].split(',').map((s) => parseFloat(s));
  return parts.length > 3 && parts[3] === 0;
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  if (radius <= 0 || typeof ctx.roundRect !== 'function') {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.roundRect(x, y, w, h, radius);
}

function drawPaper(ctx: CanvasRenderingContext2D, w: number, h: number, row: number, gutterX: number) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  const wash = ctx.createLinearGradient(0, 0, w, h);
  wash.addColorStop(0, 'rgba(255, 249, 204, 0.16)');
  wash.addColorStop(0.5, 'rgba(255, 249, 204, 0)');
  wash.addColorStop(0.85, 'rgba(189, 112, 73, 0.035)');
  wash.addColorStop(1, 'rgba(113, 57, 5, 0.04)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);
  const shade = ctx.createLinearGradient(0, 0, 0, 22);
  shade.addColorStop(0, 'rgba(51, 36, 20, 0.07)');
  shade.addColorStop(1, 'rgba(51, 36, 20, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, 22);
  ctx.fillStyle = RULE;
  for (let y = row - 1; y < h; y += row) ctx.fillRect(0, y, w, 1);
  ctx.fillStyle = 'rgba(210, 97, 82, 0.62)';
  ctx.fillRect(gutterX - 3, 0, 1, h);
  ctx.fillRect(gutterX, 0, 1, h);
}

function drawSeededGrain(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number) {
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const count = Math.min(2600, Math.round((w * h) / 190));
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? '#5b4a2a' : '#fff8d8';
    ctx.fillRect(x, y, 1, 1);
  }
  ctx.restore();
}

function drawBackgrounds(ctx: CanvasRenderingContext2D, pageEl: HTMLElement, pageRect: DOMRect) {
  const candidates = pageEl.querySelectorAll<HTMLElement>(
    'pre, .flag, .tag-chip, .search__box, blockquote, .site-footer, .book-turn, mark, .tag-block, .hit, .tag-cloud, .timeline a',
  );
  for (const el of candidates) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (el.matches('code') && el.closest('pre')) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const x = rect.left - pageRect.left;
    const y = rect.top - pageRect.top;
    const r = parseFloat(style.borderTopLeftRadius) || 0;
    if (!isTransparent(style.backgroundColor)) {
      ctx.fillStyle = style.backgroundColor;
      ctx.beginPath();
      roundedRect(ctx, x, y, rect.width, rect.height, r);
      ctx.fill();
    }
    if (parseFloat(style.borderTopWidth) > 0 && !isTransparent(style.borderTopColor)) {
      ctx.fillStyle = style.borderTopColor;
      ctx.fillRect(x, y, rect.width, parseFloat(style.borderTopWidth));
    }
    if (parseFloat(style.borderBottomWidth) > 0 && !isTransparent(style.borderBottomColor) && el.matches('hr')) {
      ctx.fillStyle = style.borderBottomColor;
      ctx.fillRect(x, y, rect.width, parseFloat(style.borderBottomWidth));
    }
  }
  const hr = pageEl.querySelectorAll<HTMLElement>('hr');
  for (const el of hr) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    ctx.fillStyle = style.backgroundColor;
    ctx.fillRect(rect.left - pageRect.left, rect.top - pageRect.top, rect.width, rect.height || 1);
  }
  const tagBlock = pageEl.querySelectorAll<HTMLElement>('.tag-block');
  for (const el of tagBlock) {
    const rect = el.getBoundingClientRect();
    ctx.strokeStyle = 'rgba(132, 110, 74, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rect.left - pageRect.left, rect.bottom - pageRect.top - 4);
    ctx.lineTo(rect.right - pageRect.left, rect.bottom - pageRect.top - 4);
    ctx.stroke();
  }
}

function drawImages(ctx: CanvasRenderingContext2D, pageEl: HTMLElement, pageRect: DOMRect) {
  for (const img of pageEl.querySelectorAll<HTMLImageElement>('img')) {
    if (!img.complete || !img.naturalWidth) continue;
    const r = img.getBoundingClientRect();
    try {
      ctx.drawImage(img, r.left - pageRect.left, r.top - pageRect.top, r.width, r.height);
    } catch {}
  }
}

function drawText(ctx: CanvasRenderingContext2D, pageEl: HTMLElement, pageRect: DOMRect) {
  const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    current = walker.nextNode();
    const text = node.data;
    if (!text || !text.trim()) continue;
    const parent = node.parentElement;
    if (!parent) continue;
    if (parent.closest('script, style, noscript, .visually-hidden')) continue;
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;
    const nodeRect = (() => {
      try {
        range.setStart(node, 0);
        range.setEnd(node, text.length);
        return range.getBoundingClientRect();
      } catch {
        return null;
      }
    })();
    if (!nodeRect || (!nodeRect.width && !nodeRect.height)) continue;
    ctx.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
    ctx.fillStyle = style.color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const len = text.length;
    let start = 0;
    let guard = 0;
    while (start < len && guard++ < 400) {
      const ch = text[start];
      if (ch === '\n' || ch === '\r') {
        start++;
        continue;
      }
      range.setStart(node, start);
      range.setEnd(node, Math.min(len, start + 1));
      const first = range.getBoundingClientRect();
      if (!first.width && !first.height) {
        start++;
        continue;
      }
      const top = first.top;
      const bottom = first.bottom;
      let lo = start;
      let hi = len;
      while (lo + 1 < hi) {
        const mid = Math.floor((lo + hi + 1) / 2);
        range.setStart(node, start);
        range.setEnd(node, mid);
        const rr = range.getBoundingClientRect();
        if (rr.top <= top + 1.5 && rr.bottom <= bottom + 2.5) lo = mid;
        else hi = mid;
      }
      let end = Math.max(lo, start + 1);
      const raw = text.slice(start, end);
      const newline = raw.search(/[\r\n]/);
      let segment = newline >= 0 ? raw.slice(0, newline) : raw;
      end = start + (newline >= 0 ? newline : raw.length);
      if (end <= start) {
        start++;
        continue;
      }
      if (segment.trim()) {
        range.setStart(node, start);
        range.setEnd(node, end);
        const r = range.getBoundingClientRect();
        if (r.width || r.height) {
          const x = r.left - pageRect.left;
          const y = (r.top + r.bottom) / 2 - pageRect.top;
          ctx.fillText(segment, x, y);
        }
      }
      start = end;
      if (newline >= 0) start++;
    }
  }
}

export function renderPageBitmap(pageEl: HTMLElement): PageBitmap {
  const pageRect = pageEl.getBoundingClientRect();
  const width = Math.max(1, Math.round(pageRect.width));
  const height = Math.max(1, Math.round(pageRect.height));
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const front = document.createElement('canvas');
  front.width = Math.round(width * dpr);
  front.height = Math.round(height * dpr);
  const ctx = front.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const paperRowEl = pageEl.querySelector<HTMLElement>('.page-body');
  const bodyStyle = paperRowEl ? getComputedStyle(paperRowEl) : getComputedStyle(pageEl);
  const row = parseFloat(bodyStyle.lineHeight) || Math.max(14, width * 0.05);
  const gutterX = width * GUTTER;
  drawPaper(ctx, width, height, row, gutterX);
  drawBackgrounds(ctx, pageEl, pageRect);
  drawImages(ctx, pageEl, pageRect);
  drawText(ctx, pageEl, pageRect);
  drawSeededGrain(ctx, width, height, 0.05);
  ctx.strokeStyle = 'rgba(132, 110, 74, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

  const back = document.createElement('canvas');
  back.width = front.width;
  back.height = front.height;
  const bctx = back.getContext('2d')!;
  bctx.scale(dpr, dpr);
  bctx.fillStyle = '#f4e8b8';
  bctx.fillRect(0, 0, width, height);
  const bg = bctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, 'rgba(255, 252, 230, 0.65)');
  bg.addColorStop(0.55, 'rgba(244, 232, 184, 0)');
  bg.addColorStop(1, 'rgba(160, 126, 72, 0.16)');
  bctx.fillStyle = bg;
  bctx.fillRect(0, 0, width, height);
  bctx.fillStyle = 'rgba(88, 131, 154, 0.14)';
  for (let y = row - 1; y < height; y += row) bctx.fillRect(0, y, width, 1);
  bctx.save();
  bctx.globalAlpha = 0.16;
  bctx.translate(width, 0);
  bctx.scale(-1, 1);
  bctx.drawImage(front, 0, 0, width, height);
  bctx.restore();
  drawSeededGrain(bctx, width, height, 0.07);
  bctx.strokeStyle = 'rgba(122, 100, 60, 0.28)';
  bctx.strokeRect(0.5, 0.5, width - 1, height - 1);
  return { front, back, width, height, dpr };
}
