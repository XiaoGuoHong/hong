import { renderPageBitmap, type PageBitmap } from './bitmap';

type ItemKind = 'heading' | 'atomic' | 'splittable';

interface PathDesc {
  tag: string;
  className: string;
  id?: string;
  attrs: [string, string][];
  special?: 'results';
  key: string;
}

interface FlowItem {
  node: HTMLElement;
  path: PathDesc[];
  kind: ItemKind;
  searchHit?: boolean;
  oversize?: boolean;
  splitGroup?: number;
  height?: number;
  heightKey?: string;
}

interface FlowModel {
  items: FlowItem[];
  resultsOriginal: HTMLDivElement | null;
  resultsParentPath: PathDesc[];
  resultsDesc: PathDesc | null;
  resultsAfterNode: Element | null;
}

export interface PaginatorMetrics {
  reason: string;
  ms: number;
  items: number;
  pages: number;
  cacheEnabled: boolean;
  geometry: { width: number; height: number; row: number } | null;
  geometryKey: string;
  bitmaps: number;
}

export interface FlowController {
  isHome: boolean;
  pageCount: number;
  current: number;
  pageContent: HTMLElement;
  goToPage(index: number, source?: string): boolean;
  next(source?: string): boolean;
  prev(source?: string): boolean;
  getPageElement(index: number): HTMLElement | null;
  getBitmap(index: number): PageBitmap | null;
  warmBitmaps(onDone?: () => void): void;
  invalidateBitmaps(): void;
  repaginate(reason?: string): void;
  setCacheEnabled(on: boolean): void;
  metrics(): PaginatorMetrics;
  destroy(): void;
}

const ATOMIC_SELECTOR =
  'pre, blockquote, figure, table, form, .tag-cloud, .tag-block, .book-turn, .site-footer, .hit, li, img, hr';
const ZERO_HEIGHT_SELECTOR = 'script, noscript, style, template, .visually-hidden';
const TOL = 0.25;

let controller: FlowController | null = null;
let itemSeq = 1;

function describe(el: Element, special?: 'results'): PathDesc {
  const tag = el.tagName.toLowerCase();
  const className = typeof el.className === 'string' ? el.className : '';
  const id = el.id || undefined;
  const attrs: [string, string][] = [];
  for (const attr of Array.from(el.attributes)) {
    if (attr.name === 'class' || attr.name === 'id') continue;
    attrs.push([attr.name, attr.value]);
  }
  const key = [special || '', tag, className, id || '', attrs.map((a) => a.join('=')).join('&')].join('|');
  return { tag, className, id, attrs, special, key };
}

function makeItem(node: HTMLElement, path: PathDesc[], kind: ItemKind, searchHit = false): FlowItem {
  return { node, path, kind, searchHit, splitGroup: itemSeq++ };
}

function textLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.length;
  if (node.nodeType !== Node.ELEMENT_NODE) return 0;
  const el = node as Element;
  if (el.matches('script, style, noscript')) return 0;
  let n = 0;
  for (const child of Array.from(el.childNodes)) n += textLength(child);
  return n;
}

function collectText(node: Node, out: string[] = []): string[] {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push((node as Text).data);
    return out;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return out;
  const el = node as Element;
  if (el.matches('script, style, noscript')) return out;
  for (const child of Array.from(el.childNodes)) collectText(child, out);
  return out;
}

function textSegments(root: Node): { node: Text; start: number; end: number }[] {
  const out: { node: Text; start: number; end: number }[] = [];
  let pos = 0;
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const data = (node as Text).data;
      out.push({ node: node as Text, start: pos, end: pos + data.length });
      pos += data.length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el.matches('script, style, noscript')) return;
    for (const child of Array.from(el.childNodes)) walk(child);
  };
  walk(root);
  return out;
}

function stripIds(root: Element) {
  root.removeAttribute('id');
  root.removeAttribute('name');
  root.removeAttribute('for');
  root.removeAttribute('autofocus');
  for (const el of Array.from(root.querySelectorAll('[id], [name], [for], [autofocus]'))) {
    el.removeAttribute('id');
    el.removeAttribute('name');
    el.removeAttribute('for');
    el.removeAttribute('autofocus');
  }
}

function sanitizeClone(node: HTMLElement): HTMLElement {
  const clone = node.cloneNode(true) as HTMLElement;
  stripIds(clone);
  for (const input of Array.from(clone.querySelectorAll('input, textarea'))) {
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) input.value = '';
  }
  return clone;
}

function wrapClone(path: PathDesc[], node: Node): HTMLElement {
  let root: Node = node;
  for (let i = path.length - 1; i >= 0; i--) {
    const desc = path[i];
    const wrap = document.createElement(desc.tag);
    if (desc.className) wrap.className = desc.className;
    for (const [name, value] of desc.attrs) {
      if (name === 'id' || name === 'name' || name === 'for') continue;
      try {
        wrap.setAttribute(name, value);
      } catch {}
    }
    wrap.appendChild(root);
    root = wrap;
  }
  return root as HTMLElement;
}

function cloneShallow(el: Element): Element {
  const clone = el.cloneNode(false) as Element;
  clone.removeAttribute('id');
  clone.removeAttribute('name');
  clone.removeAttribute('for');
  return clone;
}

function splitNode(original: Node, offset: number, state: { pos: number }): [Node | null, Node | null] {
  if (original.nodeType === Node.TEXT_NODE) {
    const text = (original as Text).data;
    const start = state.pos;
    const end = start + text.length;
    state.pos = end;
    if (end <= offset) return [document.createTextNode(text), null];
    if (start >= offset) return [null, document.createTextNode(text)];
    const cut = offset - start;
    return [document.createTextNode(text.slice(0, cut)), document.createTextNode(text.slice(cut))];
  }
  if (original.nodeType === Node.COMMENT_NODE) return [original.cloneNode(false), null];
  if (original.nodeType !== Node.ELEMENT_NODE) return [null, null];
  const el = original as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'noscript') return [null, null];
  if (tag === 'br' || tag === 'img' || tag === 'hr' || tag === 'input') {
    const piece = el.cloneNode(false);
    return state.pos < offset ? [piece, null] : [null, piece];
  }
  const leftEl = cloneShallow(el);
  const rightEl = cloneShallow(el);
  let lCount = 0;
  let rCount = 0;
  for (const child of Array.from(el.childNodes)) {
    const [l, r] = splitNode(child, offset, state);
    if (l) {
      leftEl.appendChild(l);
      lCount++;
    }
    if (r) {
      rightEl.appendChild(r);
      rCount++;
    }
  }
  const left = lCount ? leftEl : null;
  const right = rCount ? rightEl : null;
  if (!left && !right) return [null, null];
  return [left, right];
}

function splitElementContent(root: HTMLElement, offset: number): [HTMLElement | null, HTMLElement | null] {
  const total = textLength(root);
  if (offset <= 0) return [null, root.cloneNode(true) as HTMLElement];
  if (offset >= total) return [root.cloneNode(true) as HTMLElement, null];
  const state = { pos: 0 };
  const leftEl = cloneShallow(root);
  const rightEl = cloneShallow(root);
  let lCount = 0;
  let rCount = 0;
  for (const child of Array.from(root.childNodes)) {
    const [l, r] = splitNode(child, offset, state);
    if (l) {
      leftEl.appendChild(l);
      lCount++;
    }
    if (r) {
      rightEl.appendChild(r);
      rCount++;
    }
  }
  return [lCount ? (leftEl as HTMLElement) : null, rCount ? (rightEl as HTMLElement) : null];
}

function extractFlow(column: HTMLElement, model: FlowModel): FlowItem[] {
  const items: FlowItem[] = [];
  const walk = (parent: HTMLElement, path: PathDesc[]) => {
    for (const child of Array.from(parent.children)) {
      const el = child as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'noscript' || tag === 'style' || tag === 'template') {
        items.push(makeItem(el, path, 'atomic'));
        continue;
      }
      if (el.id === 'results' && el.classList.contains('search__results')) {
        model.resultsOriginal = el as HTMLDivElement;
        model.resultsParentPath = path.slice();
        model.resultsDesc = describe(el, 'results');
        model.resultsAfterNode = el.nextElementSibling;
        const children = Array.from(el.children) as HTMLElement[];
        for (const hit of children) items.push(makeItem(hit, [...path, model.resultsDesc], 'atomic', true));
        continue;
      }
      if (el.classList.contains('visually-hidden')) {
        items.push(makeItem(el, path, 'atomic'));
        continue;
      }
      if (el.matches('h1, h2, h3, h4, h5, h6')) {
        items.push(makeItem(el, path, 'heading'));
        continue;
      }
      if (el.matches(ATOMIC_SELECTOR)) {
        items.push(makeItem(el, path, 'atomic'));
        continue;
      }
      if (el.matches('p')) {
        items.push(makeItem(el, path, 'splittable'));
        continue;
      }
      if (el.children.length > 0) {
        walk(el, [...path, describe(el)]);
      } else if (el.matches('div, section, article, ul, ol, span, a, strong, em')) {
        if (el.id || el.classList.length) items.push(makeItem(el, path, 'atomic'));
      } else {
        items.push(makeItem(el, path, 'atomic'));
      }
    }
  };
  walk(column, []);
  return items;
}

function mergeFragments(items: FlowItem[]): FlowItem[] {
  const out: FlowItem[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    if (
      prev &&
      item.kind === 'splittable' &&
      prev.kind === 'splittable' &&
      prev.splitGroup != null &&
      prev.splitGroup === item.splitGroup &&
      prev.path.length === item.path.length &&
      prev.path.every((d, i) => d.key === item.path[i].key) &&
      prev.node.tagName === item.node.tagName
    ) {
      while (item.node.firstChild) prev.node.appendChild(item.node.firstChild);
      prev.height = undefined;
      prev.heightKey = undefined;
      prev.splitGroup = item.splitGroup;
      continue;
    }
    out.push(item);
  }
  return out;
}

class Paginator implements FlowController {
  isHome = false;
  pageCount = 1;
  current = 0;
  pageContent: HTMLElement;
  private pagesRoot: HTMLElement | null = null;
  private pages: HTMLElement[] = [];
  private measureEl: HTMLElement | null = null;
  private measureBody: HTMLElement | null = null;
  private model: FlowModel | null = null;
  private geomKey = '';
  private cacheEnabled = true;
  private bitmaps = new Map<number, PageBitmap>();
  private warmToken = 0;
  private fontsReady = false;
  private metricsState: PaginatorMetrics;
  private cleanup: (() => void)[] = [];
  private abort = new AbortController();
  private resizeRaf = 0;
  private lastClientW = 0;
  private lastClientH = 0;

  constructor(pageContent: HTMLElement) {
    this.pageContent = pageContent;
    this.metricsState = {
      reason: 'init',
      ms: 0,
      items: 0,
      pages: 1,
      cacheEnabled: true,
      geometry: null,
      geometryKey: '',
      bitmaps: 0,
    };
    const flow = pageContent.querySelector<HTMLElement>('.column[data-flow]');
    if (!flow) {
      this.isHome = true;
      this.setupHome();
      return;
    }
    this.setupFlow(flow);
  }

  private setupHome() {
    this.pageCount = 1;
    this.current = 0;
    const indicator = document.querySelector<HTMLElement>('.page-indicator');
    if (indicator) indicator.textContent = '1 / 1';
    this.updateZones();
    this.metricsState = { ...this.metricsState, items: 1, pages: 1, geometry: null, geometryKey: 'home' };
    document.addEventListener('hong:pagechange', () => {}, { signal: this.abort.signal });
  }

  private setupFlow(flow: HTMLElement) {
    const model: FlowModel = {
      items: [],
      resultsOriginal: null,
      resultsParentPath: [],
      resultsDesc: null,
      resultsAfterNode: null,
    };
    model.items = extractFlow(flow, model);
    try {
      if (new URLSearchParams(location.search).get('paginate') === 'block') {
        for (const it of model.items) if (it.kind === 'splittable') it.kind = 'atomic';
      }
    } catch {}
    this.model = model;

    const pagesRoot = document.createElement('div');
    pagesRoot.className = 'pages';
    const measureEl = document.createElement('div');
    measureEl.className = 'page paginator-measure';
    measureEl.setAttribute('aria-hidden', 'true');
    const measureBody = document.createElement('div');
    measureBody.className = 'page-body';
    measureEl.appendChild(measureBody);
    this.pageContent.appendChild(pagesRoot);
    this.pageContent.appendChild(measureEl);
    this.pagesRoot = pagesRoot;
    this.measureEl = measureEl;
    this.measureBody = measureBody;
    flow.remove();

    const signal = this.abort.signal;
    this.fontsReady = document.fonts.status === 'loaded';
    document.fonts.ready.then(() => {
      if (this.fontsReady) return;
      this.fontsReady = true;
      this.repaginate('fonts');
    });
    document.addEventListener('hong:search-updated', () => this.handleSearchUpdated(), { signal });
    window.addEventListener('hong:geometry', () => this.scheduleRepaginate('geometry'), { signal });
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        const w = this.pageContent.clientWidth;
        const h = this.pageContent.clientHeight;
        if (Math.abs(w - this.lastClientW) < 0.01 && Math.abs(h - this.lastClientH) < 0.01) return;
        this.scheduleRepaginate('resize');
      });
      ro.observe(this.pageContent);
      this.cleanup.push(() => ro.disconnect());
    }
    this.repaginate('init');
  }

  private scheduleRepaginate(reason: string) {
    if (this.resizeRaf) cancelAnimationFrame(this.resizeRaf);
    this.resizeRaf = requestAnimationFrame(() => {
      this.resizeRaf = 0;
      this.repaginate(reason);
    });
  }

  private handleSearchUpdated() {
    const model = this.model;
    if (!model || !model.resultsOriginal || !model.resultsDesc) return;
    const results = model.resultsOriginal;
    const oldHits = model.items.filter((it) => it.searchHit);
    model.items = model.items.filter((it) => !it.searchHit);
    for (const hit of oldHits) {
      if (hit.node.isConnected && !results.contains(hit.node)) hit.node.remove();
    }
    for (const it of model.items) {
      if (it.node.id === 'search-status' || it.node.matches('.search__status')) {
        it.height = undefined;
        it.heightKey = undefined;
      }
    }
    const newHits = Array.from(results.children).filter((el): el is HTMLElement => el instanceof HTMLElement);
    let insertAt = model.resultsAfterNode ? model.items.findIndex((it) => it.node === model.resultsAfterNode) : -1;
    if (insertAt < 0) {
      insertAt = model.items.findIndex((it) => it.node.matches('.site-footer, .book-turn'));
      if (insertAt < 0) insertAt = model.items.length;
    }
    const added = newHits.map((hit) => makeItem(hit, [...model.resultsParentPath, model.resultsDesc!], 'atomic', true));
    model.items.splice(insertAt, 0, ...added);
    if (newHits.length === 0) results.replaceChildren();
    this.repaginate('search');
    this.warmBitmaps();
  }

  private readGeometry() {
    const measureEl = this.measureEl!;
    const measureBody = this.measureBody!;
    const style = getComputedStyle(measureEl);
    const padTop = parseFloat(style.paddingTop) || 0;
    const padBottom = parseFloat(style.paddingBottom) || 0;
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padRight = parseFloat(style.paddingRight) || 0;
    const width = measureEl.clientWidth - padLeft - padRight;
    const height = measureEl.clientHeight - padTop - padBottom;
    const row = parseFloat(getComputedStyle(measureBody).lineHeight) || 20;
    return { width, height, row };
  }

  private measureRaw(path: PathDesc[], node: HTMLElement): number {
    const body = this.measureBody!;
    const clone = sanitizeClone(node);
    const root = wrapClone(path, clone);
    body.replaceChildren(root);
    const h = root.getBoundingClientRect().height;
    body.replaceChildren();
    return h;
  }

  private isZeroHeight(item: FlowItem): boolean {
    return ZERO_HEIGHT_SELECTOR.split(', ').some((sel) => item.node.matches(sel));
  }

  private measureItem(item: FlowItem, geomKey: string): number {
    if (this.isZeroHeight(item)) {
      item.height = 0;
      item.heightKey = geomKey;
      return 0;
    }
    if (item.height != null && item.heightKey === geomKey) return item.height;
    let h = 0;
    const tag = item.node.tagName.toLowerCase();
    if (tag !== 'script' && tag !== 'noscript' && tag !== 'style' && tag !== 'template') {
      h = this.measureRaw(item.path, item.node);
    }
    item.height = h;
    item.heightKey = geomKey;
    return h;
  }

  private measureBatch(items: FlowItem[], geomKey: string) {
    const body = this.measureBody!;
    const pending: FlowItem[] = [];
    for (const item of items) {
      if (this.isZeroHeight(item)) {
        item.height = 0;
        item.heightKey = geomKey;
        continue;
      }
      if (!this.cacheEnabled || item.height == null || item.heightKey !== geomKey) pending.push(item);
    }
    if (!pending.length) return;
    const frag = document.createDocumentFragment();
    const roots: HTMLElement[] = [];
    for (const item of pending) {
      const root = wrapClone(item.path, sanitizeClone(item.node));
      roots.push(root);
      frag.appendChild(root);
    }
    body.replaceChildren(frag);
    const heights = roots.map((root) => root.getBoundingClientRect().height);
    body.replaceChildren();
    for (let i = 0; i < pending.length; i++) {
      pending[i].height = heights[i];
      pending[i].heightKey = geomKey;
    }
  }

  private trySplit(item: FlowItem, maxHeight: number, geomKey: string) {
    if (item.kind !== 'splittable') return null;
    const original = item.node;
    const total = textLength(original);
    if (total < 4) return null;
    const body = this.measureBody!;
    const clone = sanitizeClone(original);
    const root = wrapClone(item.path, clone);
    body.replaceChildren(root);
    const cs = getComputedStyle(clone);
    const row = parseFloat(cs.lineHeight) || 20;
    const padBottom = parseFloat(cs.paddingBottom) || 0;
    const fullH = clone.getBoundingClientRect().height;
    const fullLines = Math.max(1, Math.round((fullH - padBottom) / row));
    const maxLines = Math.floor((maxHeight - padBottom + 0.05) / row);
    if (maxLines < 1 || maxLines >= fullLines) {
      body.replaceChildren();
      return null;
    }
    const segments = textSegments(clone);
    if (!segments.length) {
      body.replaceChildren();
      return null;
    }
    const locate = (offset: number): [Text, number] | null => {
      if (offset <= 0) return [segments[0].node, 0];
      for (const seg of segments) {
        if (offset <= seg.end) return [seg.node, Math.max(0, Math.min(seg.node.data.length, offset - seg.start))];
      }
      const last = segments[segments.length - 1];
      return [last.node, last.node.data.length];
    };
    const range = document.createRange();
    const lineCount = (offset: number): number => {
      if (offset <= 0) return 0;
      const loc = locate(offset);
      if (!loc) return 0;
      try {
        range.setStart(clone, 0);
        range.setEnd(loc[0], loc[1]);
        const rects = range.getClientRects();
        const tops: number[] = [];
        for (let i = 0; i < rects.length; i++) {
          const r = rects[i];
          if (r.width === 0 && r.height === 0) continue;
          let seen = false;
          for (const t of tops) {
            if (Math.abs(t - r.top) < 2) {
              seen = true;
              break;
            }
          }
          if (!seen) tops.push(r.top);
        }
        return tops.length;
      } catch {
        return fullLines;
      }
    };
    let lo = 1;
    let hi = total;
    let best = 0;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (lineCount(mid) <= maxLines) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    body.replaceChildren();
    if (!best) return null;
    const text = collectText(original).join('');
    let cut = best;
    if (cut < text.length) {
      const chA = text[cut] || '';
      const chB = text[cut - 1] || '';
      if (/[A-Za-z0-9]/.test(chA) && /[A-Za-z0-9]/.test(chB)) {
        const back = Math.max(text.lastIndexOf(' ', cut - 1), text.lastIndexOf(',', cut - 1), text.lastIndexOf(';', cut - 1));
        if (back >= Math.max(0, cut - 14)) cut = back + 1;
      }
    }
    while (cut > 0 && /[\uD800-\uDBFF]/.test(text[cut - 1] || '')) cut--;
    if (cut <= 0 || cut >= total) cut = best;
    const [leftEl, rightEl] = splitElementContent(original, cut);
    if (!leftEl || !rightEl) return null;
    const leftRoot = wrapClone(item.path, sanitizeClone(leftEl));
    const rightRoot = wrapClone(item.path, sanitizeClone(rightEl));
    body.replaceChildren(leftRoot, rightRoot);
    const leftH = leftRoot.getBoundingClientRect().height;
    const rightH = rightRoot.getBoundingClientRect().height;
    body.replaceChildren();
    if (leftH > maxHeight + 0.8) return null;
    const group = item.splitGroup ?? itemSeq++;
    const leftItem: FlowItem = {
      ...item,
      node: leftEl,
      height: leftH,
      heightKey: geomKey,
      splitGroup: group,
    };
    const rightItem: FlowItem = {
      ...item,
      node: rightEl,
      height: rightH,
      heightKey: geomKey,
      splitGroup: group,
    };
    return { left: leftItem, right: rightItem };
  }

  private layout(items: FlowItem[], capacity: number, row: number, geomKey: string): FlowItem[][] {
    const pages: FlowItem[][] = [[]];
    let used = 0;
    let guard = 0;
    const pending = items.slice();
    this.measureBatch(items, geomKey);
    const newPage = () => {
      pages.push([]);
      used = 0;
    };
    const place = (item: FlowItem) => {
      pages[pages.length - 1].push(item);
      used += item.height ?? 0;
    };
    while (pending.length && guard++ < 6000) {
      const item = pending[0];
      if (item.kind === 'heading') {
        const group: FlowItem[] = [];
        let groupH = 0;
        while (pending.length && pending[0].kind === 'heading') {
          const h = pending.shift()!;
          this.measureItem(h, geomKey);
          group.push(h);
          groupH += h.height ?? 0;
        }
        if (!pending.length) {
          if (used > 0 && used + groupH > capacity + TOL) {
            newPage();
          }
          for (const h of group) place(h);
          continue;
        }
        const next = pending[0];
        const nextH = this.measureItem(next, geomKey);
        if (next.kind !== 'splittable') {
          if (used + groupH + nextH <= capacity + TOL) {
            for (const h of group) place(h);
            pending.shift();
            place(next);
          } else if (used > 0) {
            pending.unshift(...group);
            newPage();
          } else {
            for (const h of group) place(h);
            pending.shift();
            if (groupH + nextH > capacity + TOL) next.oversize = true;
            place(next);
          }
          continue;
        }
        if (used + groupH + nextH <= capacity + TOL) {
          for (const h of group) place(h);
          pending.shift();
          place(next);
          continue;
        }
        const remainingAfterGroup = capacity - (used + groupH);
        const headroom = row * 0.9;
        if (remainingAfterGroup >= headroom) {
          const split = this.trySplit(next, remainingAfterGroup, geomKey);
          if (split) {
            for (const h of group) place(h);
            pending.shift();
            pending.unshift(split.right);
            place(split.left);
            continue;
          }
        }
        if (used > 0) {
          pending.unshift(...group);
          newPage();
          continue;
        }
        for (const h of group) place(h);
        pending.shift();
        const remaining = capacity - used;
        const split = remaining >= headroom ? this.trySplit(next, remaining, geomKey) : null;
        if (split) {
          pending.unshift(split.right);
          place(split.left);
        } else {
          next.oversize = groupH + nextH > capacity + TOL;
          place(next);
        }
        continue;
      }

      const h = this.measureItem(item, geomKey);
      if (used + h <= capacity + TOL) {
        pending.shift();
        place(item);
        continue;
      }
      if (item.kind === 'splittable' && (used === 0 || capacity - used >= row * 0.9)) {
        const maxH = used === 0 ? capacity : capacity - used;
        const split = this.trySplit(item, maxH, geomKey);
        if (split) {
          pending.shift();
          pending.unshift(split.right);
          place(split.left);
          continue;
        }
        if (used > 0) {
          newPage();
          continue;
        }
        pending.shift();
        item.oversize = h > capacity + TOL;
        place(item);
        continue;
      }
      if (used > 0) {
        newPage();
        continue;
      }
      pending.shift();
      item.oversize = h > capacity + TOL;
      place(item);
    }
    return pages;
  }

  private createWrapper(desc: PathDesc, usedIds: Set<string>): HTMLElement {
    const el = document.createElement(desc.tag);
    if (desc.className) el.className = desc.className;
    for (const [name, value] of desc.attrs) {
      if (name === 'id' || name === 'name' || name === 'for') continue;
      try {
        el.setAttribute(name, value);
      } catch {}
    }
    if (desc.id && !usedIds.has(desc.id)) {
      el.id = desc.id;
      usedIds.add(desc.id);
    }
    return el;
  }

  private renderPages(pages: FlowItem[][], model: FlowModel): HTMLElement[] {
    const root = this.pagesRoot!;
    const active = document.activeElement as HTMLElement | null;
    const inPages = Boolean(active && root.contains(active));
    let selectionStart: number | null = null;
    let selectionEnd: number | null = null;
    if (inPages && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
      try {
        selectionStart = active.selectionStart;
        selectionEnd = active.selectionEnd;
      } catch {}
    }
    root.replaceChildren();
    const results = model.resultsOriginal;
    if (results) results.replaceChildren();
    const usedIds = new Set<string>();
    let resultsPlaced = false;
    const sections: HTMLElement[] = [];
    for (let p = 0; p < pages.length; p++) {
      const section = document.createElement('section');
      section.className = 'page';
      section.dataset.pageIndex = String(p);
      section.setAttribute('aria-label', '第 ' + (p + 1) + ' 页');
      const body = document.createElement('div');
      body.className = 'page-body';
      section.appendChild(body);
      const stack: { desc: PathDesc; el: Element }[] = [];
      const append = (el: Element) => {
        if (stack.length) stack[stack.length - 1].el.appendChild(el);
        else body.appendChild(el);
      };
      for (const item of pages[p]) {
        let common = 0;
        while (
          common < stack.length &&
          common < item.path.length &&
          stack[common].desc.key === item.path[common].key
        ) {
          common++;
        }
        stack.length = common;
        for (let k = common; k < item.path.length; k++) {
          const desc = item.path[k];
          let wrapper: Element;
          if (desc.special === 'results' && results && !resultsPlaced) {
            wrapper = results;
            resultsPlaced = true;
            if (desc.className) wrapper.className = desc.className;
            if (desc.id) usedIds.add(desc.id);
          } else {
            wrapper = this.createWrapper(desc, usedIds);
          }
          append(wrapper);
          stack.push({ desc, el: wrapper });
        }
        if (item.oversize) item.node.classList.add('is-oversize');
        append(item.node);
      }
      root.appendChild(section);
      sections.push(section);
    }
    if (results && !results.isConnected) {
      const body = sections[0]?.querySelector('.page-body');
      if (body) body.appendChild(results);
    }
    if (inPages && active && active.isConnected) {
      try {
        active.focus({ preventScroll: true });
        if (selectionStart != null && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
          active.setSelectionRange(selectionStart, selectionEnd ?? selectionStart);
        }
      } catch {}
    }
    return sections;
  }

  repaginate(reason = 'manual') {
    const model = this.model;
    if (!model || !this.measureEl || !this.pagesRoot) return;
    const t0 = performance.now();
    const geom = this.readGeometry();
    const key =
      geom.width.toFixed(2) + 'x' + geom.height.toFixed(2) + 'x' + geom.row.toFixed(2) + 'x' + (this.fontsReady ? 1 : 0);
    if (this.geomKey && key !== this.geomKey) {
      model.items = mergeFragments(model.items);
    }
    this.geomKey = key;
    model.items = model.items.map((it) => (it.heightKey === key ? it : { ...it, height: undefined, heightKey: undefined }));
    const pages = this.layout(model.items, geom.height, geom.row, key);
    const sections = this.renderPages(pages, model);
    model.items = pages.flat();
    this.pages = sections;
    this.pageCount = Math.max(1, sections.length);
    this.current = Math.min(this.current, this.pageCount - 1);
    this.lastClientW = this.pageContent.clientWidth;
    this.lastClientH = this.pageContent.clientHeight;
    this.bitmaps.clear();
    this.applyCurrent('paginate', true);
    this.metricsState = {
      reason,
      ms: +(performance.now() - t0).toFixed(2),
      items: model.items.length,
      pages: this.pageCount,
      cacheEnabled: this.cacheEnabled,
      geometry: { width: +geom.width.toFixed(2), height: +geom.height.toFixed(2), row: +geom.row.toFixed(2) },
      geometryKey: key,
      bitmaps: 0,
    };
  }

  private applyCurrent(source: string, announce: boolean) {
    this.pages.forEach((page, i) => page.classList.toggle('is-current', i === this.current));
    this.updateIndicator();
    this.updateZones();
    if (announce) this.emitPageChange(source);
  }

  private emitPageChange(source: string) {
    document.dispatchEvent(
      new CustomEvent('hong:pagechange', {
        detail: { current: this.current, total: this.pageCount, source, controller: this },
      }),
    );
  }

  private updateIndicator() {
    const indicator = document.querySelector<HTMLElement>('.page-indicator');
    if (indicator) indicator.textContent = this.current + 1 + ' / ' + this.pageCount;
  }

  private updateZones() {
    const prev = document.querySelector<HTMLButtonElement>('.turn-zone--prev');
    const next = document.querySelector<HTMLButtonElement>('.turn-zone--next');
    if (prev) prev.hidden = this.current <= 0;
    if (next) next.hidden = this.current >= this.pageCount - 1;
  }

  goToPage(index: number, source = 'api'): boolean {
    if (this.isHome) return false;
    const target = Math.max(0, Math.min(this.pageCount - 1, index));
    if (target === this.current) return false;
    this.current = target;
    this.applyCurrent(source, true);
    return true;
  }

  next(source = 'api') {
    return this.goToPage(this.current + 1, source);
  }

  prev(source = 'api') {
    return this.goToPage(this.current - 1, source);
  }

  getPageElement(index: number): HTMLElement | null {
    return this.pages[index] ?? null;
  }

  getBitmap(index: number): PageBitmap | null {
    if (this.isHome) return null;
    const cached = this.bitmaps.get(index);
    if (cached) return cached;
    const page = this.pages[index];
    if (!page) return null;
    const bitmap = renderPageBitmap(page);
    this.bitmaps.set(index, bitmap);
    this.metricsState.bitmaps = this.bitmaps.size;
    return bitmap;
  }

  invalidateBitmaps() {
    this.bitmaps.clear();
    this.warmToken++;
    this.metricsState.bitmaps = 0;
  }

  warmBitmaps(onDone?: () => void) {
    if (this.isHome) {
      onDone?.();
      return;
    }
    const token = ++this.warmToken;
    const order: number[] = [];
    for (let d = 0; d < this.pageCount; d++) {
      const a = this.current + d;
      const b = this.current - d;
      if (a < this.pageCount && !order.includes(a)) order.push(a);
      if (b >= 0 && !order.includes(b)) order.push(b);
    }
    let idx = 0;
    const schedule = (fn: (deadline?: IdleDeadline) => void) => {
      if ('requestIdleCallback' in window) {
        (window as unknown as { requestIdleCallback: (cb: (d: IdleDeadline) => void, opts?: { timeout: number }) => number }).requestIdleCallback(fn, { timeout: 450 });
      } else {
        setTimeout(() => fn(undefined), 60);
      }
    };
    const run = () => {
      if (token !== this.warmToken) return;
      while (idx < order.length) {
        const pageIndex = order[idx++];
        if (this.bitmaps.has(pageIndex)) continue;
        this.getBitmap(pageIndex);
        break;
      }
      if (idx < order.length) schedule(run);
      else onDone?.();
    };
    schedule(run);
  }

  setCacheEnabled(on: boolean) {
    this.cacheEnabled = on;
    this.metricsState.cacheEnabled = on;
    if (!on) {
      if (this.model) {
        this.model.items = this.model.items.map((it) => ({ ...it, height: undefined, heightKey: undefined }));
      }
    }
    this.repaginate('cache-toggle');
  }

  metrics(): PaginatorMetrics {
    return { ...this.metricsState, bitmaps: this.bitmaps.size };
  }

  destroy() {
    this.abort.abort();
    this.cleanup.forEach((fn) => fn());
    this.warmToken++;
    if (this.resizeRaf) cancelAnimationFrame(this.resizeRaf);
  }
}

export function initContent(): FlowController | null {
  if (controller) {
    controller.destroy();
    controller = null;
  }
  const pageContent = document.querySelector<HTMLElement>('.page-content');
  if (!pageContent) return null;
  controller = new Paginator(pageContent);
  (window as unknown as { __hongPaginator?: FlowController }).__hongPaginator = controller;
  return controller;
}

export function getController(): FlowController | null {
  return controller;
}