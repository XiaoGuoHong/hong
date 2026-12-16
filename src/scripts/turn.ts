import { createCurlRenderer, WebglCurlRenderer, type CurlKind, type CurlRenderer, type TurnSide } from './curl';
import { getController, type FlowController } from './paginate';
import { pausePainting } from './notebook';

interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
}

export const SPRING: SpringConfig = { stiffness: 300, damping: 32, mass: 1 };
export const HOVER = {
  target: 0.12,
  hotspotWidthRatio: 0.24,
  hotspotHeightRatio: 0.28,
  leaveMarginPx: 12,
  leaveDelayMs: 90,
};
export const FLIP_LIMITS = {
  dragStartPx: 8,
  dragProgressDistanceRatio: 0.55,
  dismissThreshold: 0.35,
  flickVelocity: 0.55,
  maxDurationMs: 950,
};
export const DEFAULT_CURL: CurlKind = 'webgl';

function requestedCurlKind(): CurlKind {
  try {
    const params = new URLSearchParams(location.search);
    const value = params.get('curl');
    if (value === 'css' || value === 'webgl') return value;
  } catch {}
  return DEFAULT_CURL;
}

let controller: FlowController | null = null;
let initialized = false;
let webglSurface: WebglCurlRenderer | null = null;
let webglFailed = false;
let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

interface ActiveVisual {
  direction: 'next' | 'prev';
  side: TurnSide;
  renderer: CurlRenderer;
  host: HTMLElement;
  progress: number;
  releasePaint: () => void;
}

let visual: ActiveVisual | null = null;
let anim: { cancel: () => void; target: number; onDone?: () => void } | null = null;
let previewDirection: 'next' | 'prev' | null = null;
let previewLeaveTimer = 0;
let flipping = false;
let dragging = false;
let drag: {
  pointerId: number;
  startX: number;
  startY: number;
  startT: number;
  lastX: number;
  lastT: number;
  direction: 'next' | 'prev';
  started: boolean;
  pointerType: string;
} | null = null;
let suppressClick = false;

function notifyState(state: string, detail: Record<string, unknown> = {}) {
  document.dispatchEvent(new CustomEvent('hong:turnstate', { detail: { state, ...detail } }));
}

function cancelAnim() {
  if (anim) {
    anim.cancel();
    anim = null;
  }
}

function cleanupVisual() {
  cancelAnim();
  if (visual) {
    visual.renderer.destroy();
    visual.host.classList.remove('is-active');
    if (!visual.renderer.persistent) visual.host.replaceChildren();
    const release = visual.releasePaint;
    window.setTimeout(() => release(), 160);
    visual = null;
  }
  document.documentElement.classList.remove('is-turning');
}

function cleanupPreview() {
  if (previewLeaveTimer) {
    clearTimeout(previewLeaveTimer);
    previewLeaveTimer = 0;
  }
  previewDirection = null;
  if (flipping || dragging) return;
  if (visual) {
    const from = visual.progress;
    if (from <= 0.001) {
      cleanupVisual();
      notifyState('idle');
      return;
    }
    const cfg = SPRING;
    anim = animateSpring(from, 0, cfg, (x) => {
      if (!visual) return;
      visual.progress = x;
      visual.renderer.render(x, visual.side);
    }, () => {
      cleanupVisual();
      notifyState('idle');
    }, 0.002, 0.03);
  }
}

function ensureHost(): HTMLElement | null {
  const spread = document.querySelector<HTMLElement>('.book-spread');
  if (!spread) return null;
  let host = spread.querySelector<HTMLElement>('.flip-layer');
  if (!host) {
    host = document.createElement('div');
    host.className = 'flip-layer';
    host.setAttribute('aria-hidden', 'true');
    spread.appendChild(host);
  }
  return host;
}

function canGo(direction: 'next' | 'prev'): boolean {
  if (!controller || controller.isHome) return false;
  return direction === 'next' ? controller.current < controller.pageCount - 1 : controller.current > 0;
}

function targetIndex(direction: 'next' | 'prev'): number {
  if (!controller) return 0;
  return controller.current + (direction === 'next' ? 1 : -1);
}

function mountVisual(direction: 'next' | 'prev'): ActiveVisual | null {
  if (!controller) return null;
  const fromIndex = controller.current;
  const toIndex = targetIndex(direction);
  if (toIndex < 0 || toIndex >= controller.pageCount) return null;
  const releasePaint = pausePainting();
  const fromBitmap = controller.getBitmap(fromIndex);
  const toBitmap = controller.getBitmap(toIndex);
  const host = ensureHost();
  if (!fromBitmap || !toBitmap || !host) {
    releasePaint();
    return null;
  }
  const kind = requestedCurlKind();
  let renderer: CurlRenderer;
  if (kind === 'webgl' && !webglFailed) {
    try {
      host.classList.add('is-active');
      if (!webglSurface) {
        webglSurface = new WebglCurlRenderer(host, fromBitmap, toBitmap);
      } else {
        webglSurface.attach(host);
        webglSurface.setBitmaps(fromBitmap, toBitmap);
      }
      const surface = webglSurface;
      renderer = {
        kind: 'webgl',
        persistent: true,
        render: (progress, turnSide) => surface.render(progress, turnSide),
        destroy: () => {},
      };
    } catch (err) {
      webglFailed = true;
      host.replaceChildren();
      renderer = createCurlRenderer('css', host, fromBitmap, toBitmap);
    }
  } else {
    host.replaceChildren();
    host.classList.add('is-active');
    renderer = createCurlRenderer(kind === 'webgl' ? 'css' : kind, host, fromBitmap, toBitmap);
  }
  const side: TurnSide = direction === 'next' ? 'next' : 'prev';
  renderer.render(0, side);
  const active: ActiveVisual = { direction, side, renderer, host, progress: 0, releasePaint };
  visual = active;
  document.documentElement.classList.add('is-turning');
  return active;
}

function beginPreview(direction: 'next' | 'prev') {
  if (reducedMotion.matches || flipping || dragging || !canGo(direction)) return;
  if (previewDirection === direction && visual) return;
  if (previewLeaveTimer) {
    clearTimeout(previewLeaveTimer);
    previewLeaveTimer = 0;
  }
  if (visual) {
    cleanupVisual();
    notifyState('idle');
  }
  const active = mountVisual(direction);
  if (!active) return;
  previewDirection = direction;
  cancelAnim();
  anim = animateSpring(0, HOVER.target, SPRING, (x) => {
    if (!visual || visual !== active) return;
    visual.progress = x;
    visual.renderer.render(x, visual.side);
  }, () => {
    if (!visual || visual !== active) return;
    visual.progress = HOVER.target;
    visual.renderer.render(HOVER.target, visual.side);
    anim = null;
  }, 0.0005, 0.01);
  notifyState('preview', { direction });
}

function schedulePreviewLeave() {
  if (!previewDirection || flipping || dragging) return;
  if (previewLeaveTimer) return;
  previewLeaveTimer = window.setTimeout(() => {
    previewLeaveTimer = 0;
    if (!previewDirection || flipping || dragging) return;
    const dir = previewDirection;
    const zone = document.querySelector<HTMLElement>('.turn-zone--' + dir);
    if (zone) {
      const r = zone.getBoundingClientRect();
      const m = HOVER.leaveMarginPx;
      if (lastPointer && lastPointer.x >= r.left - m && lastPointer.x <= r.right + m && lastPointer.y >= r.top - m && lastPointer.y <= r.bottom + m) {
        return;
      }
    }
    previewDirection = null;
    cleanupPreview();
  }, HOVER.leaveDelayMs);
}

let lastPointer: { x: number; y: number } | null = null;

function onHotspotEnter(direction: 'next' | 'prev', event: PointerEvent) {
  if (event.pointerType === 'touch') return;
  lastPointer = { x: event.clientX, y: event.clientY };
  if (previewLeaveTimer) {
    clearTimeout(previewLeaveTimer);
    previewLeaveTimer = 0;
  }
  if (flipping || dragging) return;
  beginPreview(direction);
}

function onHotspotLeave() {
  if (!previewDirection) return;
  schedulePreviewLeave();
}

function triggerFlip(direction: 'next' | 'prev', source = 'api') {
  if (!controller || !canGo(direction)) return;
  if (flipping) return;
  if (reducedMotion.matches) {
    previewDirection = null;
    cleanupPreviewIfAny();
    const moved = direction === 'next' ? controller.next(source) : controller.prev(source);
    if (moved) {
      notifyState('reduced-switch', { direction, source });
    }
    return;
  }
  previewDirection = null;
  if (previewLeaveTimer) {
    clearTimeout(previewLeaveTimer);
    previewLeaveTimer = 0;
  }
  flipping = true;
  cancelAnim();
  let active = visual && visual.direction === direction ? visual : null;
  if (!active) {
    cleanupVisual();
    active = mountVisual(direction);
  }
  if (!active) {
    flipping = false;
    return;
  }
  const startProgress = active.progress;
  const startTime = performance.now();
  notifyState('flip-start', { direction, source, progress: startProgress });
  document.dispatchEvent(new CustomEvent('hong:flip-start', { detail: { direction, source, progress: startProgress } }));
  anim = animateSpring(startProgress, 1, SPRING, (x) => {
    if (!visual || visual !== active) return;
    visual.progress = x;
    visual.renderer.render(x, visual.side);
  }, () => {
    if (visual && visual === active) {
      visual.progress = 1;
      visual.renderer.render(1, visual.side);
    }
    finalizeFlip(direction, source, startProgress, startTime);
  }, 0.0025, 0.08);
}

function cleanupPreviewIfAny() {
  previewDirection = null;
  if (previewLeaveTimer) {
    clearTimeout(previewLeaveTimer);
    previewLeaveTimer = 0;
  }
  if (visual && !flipping) cleanupVisual();
}

function finalizeFlip(direction: 'next' | 'prev', source: string, startProgress: number, startTime: number) {
  const elapsed = +(performance.now() - startTime).toFixed(1);
  const fromProgress = +startProgress.toFixed(3);
  cancelAnim();
  if (controller) {
    if (direction === 'next') controller.next(source);
    else controller.prev(source);
  }
  cleanupVisual();
  flipping = false;
  if (previewDirection) {
    previewDirection = null;
  }
  notifyState('flip-end', { direction, source, elapsed, fromProgress });
  document.dispatchEvent(new CustomEvent('hong:flip-complete', { detail: { direction, source, elapsed, fromProgress } }));
}

function animateSpring(
  from: number,
  to: number,
  cfg: SpringConfig,
  onUpdate: (x: number) => void,
  onDone: () => void,
  restDelta = 0.0015,
  restSpeed = 0.05,
): { cancel: () => void; target: number; onDone?: () => void } {
  let x = from;
  let v = 0;
  let raf = 0;
  let last = performance.now();
  const start = last;
  let cancelled = false;
  const step = (now: number) => {
    if (cancelled) return;
    let dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
    last = now;
    const substeps = dt > 0.016 ? 2 : 1;
    const h = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      const a = (-cfg.stiffness * (x - to) - cfg.damping * v) / cfg.mass;
      v += a * h;
      x += v * h;
    }
    if (Math.abs(to - x) < restDelta && Math.abs(v) < restSpeed) {
      x = to;
      onUpdate(x);
      onDone();
      return;
    }
    if (now - start > FLIP_LIMITS.maxDurationMs) {
      x = to;
      onUpdate(x);
      onDone();
      return;
    }
    onUpdate(x);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  const handle = {
    cancel: () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    },
    target: to,
    onDone,
  };
  return handle;
}

function finishDrag(complete: boolean, velocity: number) {
  if (!drag) return;
  const info = drag;
  drag = null;
  dragging = false;
  document.documentElement.classList.remove('is-turning');
  const active = visual;
  if (!active) {
    flipping = false;
    return;
  }
  if (complete) {
    flipping = true;
    const startProgress = active.progress;
    const startTime = performance.now();
    notifyState('flip-start', { direction: info.direction, source: info.pointerType === 'touch' ? 'swipe' : 'drag', progress: startProgress });
    document.dispatchEvent(new CustomEvent('hong:flip-start', { detail: { direction: info.direction, source: info.pointerType === 'touch' ? 'swipe' : 'drag', progress: startProgress } }));
    anim = animateSpring(startProgress, 1, SPRING, (x) => {
      if (!visual || visual !== active) return;
      visual.progress = x;
      visual.renderer.render(x, visual.side);
    }, () => {
      if (visual && visual === active) {
        visual.progress = 1;
        visual.renderer.render(1, visual.side);
      }
      finalizeFlip(info.direction, info.pointerType === 'touch' ? 'swipe' : 'drag', startProgress, startTime);
    }, 0.0025, 0.08);
  } else {
    const from = active.progress;
    anim = animateSpring(from, 0, SPRING, (x) => {
      if (!visual || visual !== active) return;
      visual.progress = Math.max(0, x);
      visual.renderer.render(Math.max(0, x), visual.side);
    }, () => {
      cleanupVisual();
      notifyState('idle');
    }, 0.002, 0.03);
  }
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 && event.pointerType === 'mouse') return;
  if (!controller || controller.isHome) return;
  if (flipping) return;
  const target = event.target as Element | null;
  if (!target || !target.closest('.page-content')) return;
  if (target.closest('input, textarea, select, option, [contenteditable="true"], .turn-zone')) return;
  if (drag) return;
  lastPointer = { x: event.clientX, y: event.clientY };
  drag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startT: performance.now(),
    lastX: event.clientX,
    lastT: performance.now(),
    direction: 'next',
    started: false,
    pointerType: event.pointerType,
  };
  suppressClick = false;
}

function onPointerMove(event: PointerEvent) {
  lastPointer = { x: event.clientX, y: event.clientY };
  if (previewDirection && !flipping && !dragging) {
    const zone = document.querySelector<HTMLElement>('.turn-zone--' + previewDirection);
    if (zone) {
      const r = zone.getBoundingClientRect();
      const m = HOVER.leaveMarginPx;
      const inside = event.clientX >= r.left - m && event.clientX <= r.right + m && event.clientY >= r.top - m && event.clientY <= r.bottom + m;
      if (inside) {
        if (previewLeaveTimer) {
          clearTimeout(previewLeaveTimer);
          previewLeaveTimer = 0;
        }
      } else if (!previewLeaveTimer) {
        schedulePreviewLeave();
      }
    }
  }
  if (!drag || event.pointerId !== drag.pointerId) return;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  const now = performance.now();
  const pageEl = document.querySelector<HTMLElement>('.page-content');
  if (!pageEl) return;
  if (!drag.started) {
    if (Math.abs(dx) < FLIP_LIMITS.dragStartPx) return;
    if (Math.abs(dx) < Math.abs(dy) * 0.8) return;
    const direction: 'next' | 'prev' = dx < 0 ? 'next' : 'prev';
    if (!canGo(direction)) return;
    drag.direction = direction;
    drag.started = true;
    dragging = true;
    if (reducedMotion.matches) {
      notifyState('drag-start', { direction, reduced: true });
      return;
    }
    previewDirection = null;
    if (previewLeaveTimer) {
      clearTimeout(previewLeaveTimer);
      previewLeaveTimer = 0;
    }
    if (visual) cleanupVisual();
    const active = mountVisual(direction);
    if (!active) {
      drag.started = false;
      dragging = false;
      return;
    }
    document.documentElement.classList.add('is-turning');
    suppressClick = true;
    notifyState('drag-start', { direction });
  }
  drag.lastX = event.clientX;
  drag.lastT = now;
  if (reducedMotion.matches) return;
  const width = pageEl.getBoundingClientRect().width || 1;
  const delta = drag.direction === 'next' ? -dx : dx;
  const progress = Math.max(0, Math.min(0.995, delta / (width * FLIP_LIMITS.dragProgressDistanceRatio)));
  if (visual) {
    visual.progress = progress;
    visual.renderer.render(progress, visual.side);
  }
}

function onPointerUp(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const info = drag;
  const reduced = reducedMotion.matches;
  const active = visual;
  const progress = active ? active.progress : 0;
  const dt = Math.max(1, info.lastT - info.startT);
  const velocity = (info.lastX - info.startX) / dt;
  const directionalVelocity = info.direction === 'next' ? -velocity : velocity;
  if (!info.started) {
    drag = null;
    return;
  }
  suppressClick = true;
  if (reduced) {
    drag = null;
    dragging = false;
    window.setTimeout(() => {
      suppressClick = false;
    }, 120);
    if (previewDirection) cleanupPreviewIfAny();
    const w = window.__hongSwipeDistance || 54;
    const delta = info.direction === 'next' ? -(info.lastX - info.startX) : info.lastX - info.startX;
    let ok = false;
    if (controller && (delta >= w || directionalVelocity >= FLIP_LIMITS.flickVelocity)) {
      ok = info.direction === 'next' ? controller.next('swipe') : controller.prev('swipe');
    }
    if (ok) notifyState('reduced-switch', { direction: info.direction, source: 'swipe' });
    return;
  }
  if (!active) {
    drag = null;
    dragging = false;
    document.documentElement.classList.remove('is-turning');
    return;
  }
  const complete = progress >= FLIP_LIMITS.dismissThreshold || directionalVelocity >= FLIP_LIMITS.flickVelocity;
  window.setTimeout(() => {
    suppressClick = false;
  }, 120);
  finishDrag(complete, directionalVelocity);
}

declare global {
  interface Window {
    __hongSwipeDistance?: number;
  }
}

function onClickCapture(event: MouseEvent) {
  if (!suppressClick) return;
  const target = event.target as Element | null;
  suppressClick = false;
  if (target && target.closest('.turn-zone')) return;
  event.preventDefault();
  event.stopPropagation();
}

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;
  if (!controller || controller.isHome) return;
  let direction: 'next' | 'prev' | null = null;
  if (event.key === 'ArrowRight' || event.key === 'PageDown') direction = 'next';
  else if (event.key === 'ArrowLeft' || event.key === 'PageUp') direction = 'prev';
  if (!direction) return;
  event.preventDefault();
  if (flipping) return;
  if (!canGo(direction)) return;
  triggerFlip(direction, 'keyboard');
}

function onFocusIn(event: FocusEvent) {
  const target = event.target as Element | null;
  if (!target || !controller || controller.isHome) return;
  const page = target.closest<HTMLElement>('.page');
  if (!page) return;
  const idx = Number(page.dataset.pageIndex);
  if (Number.isFinite(idx) && idx !== controller.current) {
    if (flipping) return;
    cleanupPreviewIfAny();
    controller.goToPage(idx, 'focus');
  }
}

export function initTurn() {
  if (initialized) return;
  initialized = true;
  (window as unknown as { __hongTurnState?: () => unknown }).__hongTurnState = getTurnState;
  const nextZone = document.querySelector<HTMLElement>('.turn-zone--next');
  const prevZone = document.querySelector<HTMLElement>('.turn-zone--prev');
  nextZone?.addEventListener('pointerenter', (e) => onHotspotEnter('next', e as PointerEvent));
  nextZone?.addEventListener('pointerleave', onHotspotLeave);
  nextZone?.addEventListener('pointermove', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
  });
  nextZone?.addEventListener('click', (e) => {
    e.preventDefault();
    triggerFlip('next', 'click');
  });
  nextZone?.addEventListener('focus', () => beginPreview('next'));
  nextZone?.addEventListener('blur', () => {
    if (previewDirection === 'next') {
      previewDirection = null;
      cleanupPreview();
    }
  });
  prevZone?.addEventListener('pointerenter', (e) => onHotspotEnter('prev', e as PointerEvent));
  prevZone?.addEventListener('pointerleave', onHotspotLeave);
  prevZone?.addEventListener('pointermove', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
  });
  prevZone?.addEventListener('click', (e) => {
    e.preventDefault();
    triggerFlip('prev', 'click');
  });
  prevZone?.addEventListener('focus', () => beginPreview('prev'));
  prevZone?.addEventListener('blur', () => {
    if (previewDirection === 'prev') {
      previewDirection = null;
      cleanupPreview();
    }
  });

  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerUp, true);
  document.addEventListener('click', onClickCapture, true);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('hong:pagechange', () => {
    if (!flipping) {
      suppressClick = false;
    }
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
      cancelAnim();
      cleanupPreviewIfAny();
      if (flipping) {
        flipping = false;
        drag = null;
        dragging = false;
        if (visual) cleanupVisual();
      }
    }
  });
}

export function setupTurn(nextController: FlowController | null) {
  cancelAnim();
  previewDirection = null;
  if (previewLeaveTimer) {
    clearTimeout(previewLeaveTimer);
    previewLeaveTimer = 0;
  }
  if (visual) cleanupVisual();
  flipping = false;
  dragging = false;
  drag = null;
  suppressClick = false;
  controller = nextController;
  document.documentElement.classList.remove('is-turning');
  if (controller) {
    controller.invalidateBitmaps();
  }
  notifyState('reset', { pageCount: controller?.pageCount ?? 1, current: controller?.current ?? 0 });
}

export function warmTurn(ctrl: FlowController | null) {
  if (reducedMotion.matches || !ctrl || ctrl.isHome || ctrl.pageCount < 2) return;
  if (requestedCurlKind() !== 'webgl' || webglFailed) return;
  const current = ctrl.current;
  const forward = current < ctrl.pageCount - 1;
  const fromIndex = forward ? current : current - 1;
  const toIndex = forward ? current + 1 : current;
  const fromBitmap = ctrl.getBitmap(fromIndex);
  const toBitmap = ctrl.getBitmap(toIndex);
  if (!fromBitmap || !toBitmap) return;
  const host = ensureHost();
  if (!host) return;
  try {
    if (!webglSurface) {
      webglSurface = new WebglCurlRenderer(host, fromBitmap, toBitmap);
    } else {
      webglSurface.attach(host);
      webglSurface.setBitmaps(fromBitmap, toBitmap);
    }
    webglSurface.render(0, forward ? 'next' : 'prev');
    webglSurface.attach(host);
  } catch (err) {
    webglFailed = true;
    host.replaceChildren();
  }
}

export function getTurnState() {
  return {
    flipping,
    dragging,
    previewDirection,
    progress: visual?.progress ?? 0,
    curlKind: visual?.renderer.kind ?? null,
    requestedCurl: requestedCurlKind(),
  };
}

export function forceCurlKindForTest() {
  return requestedCurlKind();
}