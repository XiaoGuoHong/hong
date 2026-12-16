(() => {
  if (window.__hongPerf || window.top !== window) return;
  const origRAF = window.requestAnimationFrame.bind(window);
  const origCancelRAF = window.cancelAnimationFrame.bind(window);
  const STORE_KEY = '__hong_perf_active_v1';
  const epoch = () => performance.timeOrigin + performance.now();
  const nowWall = () => Date.now();
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const state = {
    docId: Math.random().toString(36).slice(2, 10),
    rec: null,
    completed: [],
    loaf: [],
    layoutShifts: [],
    lcp: [],
    softNavs: [],
    canvas: [],
    detachedPuts: [],
    rafLong: [],
    loopActive: false,
    loopId: 0,
  };

  function pushCapped(arr, value, cap) {
    arr.push(value);
    if (arr.length > cap) arr.splice(0, arr.length - cap);
  }

  function safeSessionGet(key) {
    try { return sessionStorage.getItem(key); } catch { return null; }
  }
  function safeSessionSet(key, value) {
    try { sessionStorage.setItem(key, value); } catch {}
  }
  function safeSessionRemove(key) {
    try { sessionStorage.removeItem(key); } catch {}
  }

  function newRec(action, meta) {
    const startTs = meta && typeof meta.startTs === 'number' ? meta.startTs : epoch();
    return {
      id: (meta && meta.id) || state.docId + '-' + Math.round(startTs),
      docId: state.docId,
      action,
      startTs,
      clickWall: nowWall(),
      sourceUrl: (meta && meta.sourceUrl) || location.href,
      targetUrl: (meta && meta.targetUrl) || null,
      linkText: meta && meta.linkText || null,
      linkHtml: meta && meta.linkHtml || null,
      mpa: Boolean(meta && meta.mpa),
      events: [],
      frames: [],
      swapped: Boolean(meta && meta.mpa),
      swapTs: meta && meta.mpa ? epoch() : null,
      pageLoadTs: meta && meta.mpa ? null : null,
      revealTs: null,
      revealCbTs: null,
      revealMode: null,
      revealOpacity: null,
      revealPseudo: null,
      vtFirstActiveTs: null,
      vtActiveEndTs: null,
      vtAnimStartTs: null,
      vtAnimMeta: null,
      vtNewPseudo: null,
      vtSeen: false,
      windowLoadTs: null,
    };
  }

  function storeMeta(rec) {
    safeSessionSet(STORE_KEY, JSON.stringify({
      id: rec.id,
      action: rec.action,
      startTs: rec.startTs,
      sourceUrl: rec.sourceUrl,
      targetUrl: rec.targetUrl,
      linkText: rec.linkText,
      linkHtml: rec.linkHtml,
      page: location.href,
    }));
  }

  function mark(name) {
    try { performance.mark(name); } catch {}
  }

  function startRec(action, meta = {}) {
    mark('hong:start');
    if (state.rec) {
      state.completed.push(state.rec);
      if (state.completed.length > 4) state.completed.shift();
    }
    const rec = newRec(action, meta);
    state.rec = rec;
    storeMeta(rec);
    ensureLoop();
    return rec;
  }

  function findVtPseudo() {
    let content = null, root = null, other = null;
    let animInfo = null;
    let anims;
    try { anims = document.getAnimations(); } catch { return null; }
    for (const a of anims) {
      const pe = a.effect && a.effect.pseudoElement;
      if (!pe) continue;
      let m = /^::view-transition-(new|old|group)\((.+)\)$/.exec(pe);
      if (!m) continue;
      const kind = m[1], name = m[2];
      if (kind === 'new') {
        if (name === 'content') content = pe;
        else if (name === 'root') root = pe;
        else if (!other) other = pe;
        if (!animInfo) animInfo = { pseudo: pe, startTime: a.startTime, currentTime: a.currentTime, duration: null, delay: 0 };
        if (name === 'content' || name === 'root') {
          const timing = a.effect ? a.effect.getTiming() : {};
          animInfo = { pseudo: pe, startTime: a.startTime, currentTime: a.currentTime, duration: timing.duration, delay: timing.delay || 0 };
        }
      }
    }
    return { pseudo: content || root || other, animInfo, hasNew: Boolean(content || root || other) };
  }

  function tick(ts) {
    state.loopId = 0;
    const rec = state.rec;
    if (!rec) { state.loopActive = false; return; }
    const frameTs = performance.timeOrigin + ts;
    const cbTs = epoch();
    let activeVT = false;
    try { activeVT = document.documentElement.matches(':active-view-transition'); } catch {}
    let opacity = null;
    let oldOpacity = null;
    let animStart = null;

    if (activeVT) {
      rec.vtSeen = true;
      if (rec.vtFirstActiveTs == null) rec.vtFirstActiveTs = frameTs;
      const info = findVtPseudo();
      if (info && info.pseudo) {
        if (!rec.vtNewPseudo || rec.vtNewPseudo !== info.pseudo) rec.vtNewPseudo = info.pseudo;
        try {
          const cs = getComputedStyle(document.documentElement, info.pseudo);
          const v = parseFloat(cs.opacity);
          if (Number.isFinite(v)) opacity = v;
          const oldPseudo = info.pseudo.replace('::view-transition-new(', '::view-transition-old(');
          const ocs = getComputedStyle(document.documentElement, oldPseudo);
          const ov = parseFloat(ocs.opacity);
          if (Number.isFinite(ov)) oldOpacity = ov;
        } catch {}
        if (info.animInfo) {
          animStart = info.animInfo.startTime;
          if (animStart != null) {
            if (rec.vtAnimStartTs == null) {
              rec.vtAnimStartTs = performance.timeOrigin + animStart;
              mark('hong:vt-anim-start');
            }
            if (!rec.vtAnimMeta) {
              rec.vtAnimMeta = {
                pseudo: info.animInfo.pseudo,
                startTimeEpoch: performance.timeOrigin + animStart,
                duration: info.animInfo.duration,
                delay: info.animInfo.delay,
              };
            }
          }
        }
        if (rec.swapped && rec.revealTs == null && opacity != null && opacity > 0.01) {
          rec.revealTs = frameTs;
          rec.revealCbTs = cbTs;
          rec.revealMode = 'vt-opacity';
          rec.revealOpacity = opacity;
          rec.revealPseudo = info.pseudo;
          mark('hong:reveal');
        }
      }
    } else if (rec.vtSeen) {
      if (rec.vtActiveEndTs == null) {
        rec.vtActiveEndTs = frameTs;
        mark('hong:vt-end');
      }
    }

    if (rec.swapped && rec.revealTs == null && !activeVT) {
      // No view transition is active at/after swap. First presented frame is the new page.
      rec.revealTs = frameTs;
      rec.revealCbTs = cbTs;
      rec.revealMode = 'no-vt';
      mark('hong:reveal');
    }

    rec.frames.push({
      ts: Math.round(frameTs * 100) / 100,
      cb: Math.round(cbTs * 100) / 100,
      path: location.pathname + location.search,
      vt: activeVT,
      op: opacity,
      old: oldOpacity,
      swapped: rec.swapped,
      an: animStart != null ? Math.round((performance.timeOrigin + animStart) * 100) / 100 : null,
    });
    if (rec.frames.length > 900) rec.frames.shift();

    if (epoch() - rec.startTs > 20000) {
      state.loopActive = false;
      return;
    }
    state.loopId = origRAF(tick);
  }

  function ensureLoop() {
    if (state.loopActive) return;
    state.loopActive = true;
    state.loopId = origRAF(tick);
  }
  function stopLoop() {
    state.loopActive = false;
    if (state.loopId) {
      origCancelRAF(state.loopId);
      state.loopId = 0;
    }
  }

  // ---------------- page instrumentation ----------------
  const astroEvents = [
    'astro:before-preparation',
    'astro:after-preparation',
    'astro:before-swap',
    'astro:after-swap',
    'astro:page-load',
  ];
  for (const name of astroEvents) {
    document.addEventListener(name, (event) => {
      if (!state.rec) {
        if (name === 'astro:before-preparation' || name === 'astro:after-swap' || name === 'astro:page-load') {
          startRec('astro', { sourceUrl: location.href, targetUrl: event && event.to ? String(event.to) : null });
        } else return;
      }
      const rec = state.rec;
      mark('hong:' + name);
      const entry = { name, ts: epoch(), rel: performance.now() };
      if (event) {
        if (event.direction) entry.direction = event.direction;
        if (event.navigationType) entry.navigationType = event.navigationType;
        if (event.from) entry.from = String(event.from);
        if (event.to) entry.to = String(event.to);
        if (event.info) entry.info = event.info;
      }
      rec.events.push(entry);
      if (name === 'astro:after-swap') {
        rec.swapped = true;
        rec.swapTs = entry.ts;
        rec.swapPath = location.pathname;
      } else if (name === 'astro:page-load') {
        rec.pageLoadTs = entry.ts;
        rec.pageLoadPath = location.pathname;
      } else if (name === 'astro:before-preparation') {
        if (!rec.targetUrl && event && event.to) rec.targetUrl = String(event.to);
      }
    });
  }

  window.addEventListener('load', () => {
    if (state.rec) {
      state.rec.windowLoadTs = epoch();
      if (!state.rec.pageLoadTs && state.rec.mpa) state.rec.pageLoadTs = epoch();
    }
  }, true);

  document.addEventListener('click', (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target instanceof Element ? e.target : null;
    const a = target ? target.closest('a[href]') : null;
    if (!a) return;
    const hrefAttr = a.getAttribute('href');
    if (!hrefAttr) return;
    if (a.hasAttribute('download')) return;
    if (a.dataset && a.dataset.astroReload !== undefined) return;
    const targetAttr = a.getAttribute('target');
    if (targetAttr && targetAttr !== '_self') return;
    let url;
    try { url = new URL(a.href, location.href); } catch { return; }
    if (!/^https?:$/.test(url.protocol)) return;
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
    const now = epoch();
    startRec('click', {
      startTs: now,
      sourceUrl: location.href,
      targetUrl: url.href,
      linkText: (a.textContent || '').trim().slice(0, 80),
      linkHtml: a.outerHTML.slice(0, 240),
    });
  }, true);

  window.addEventListener('popstate', () => {
    if (state.rec && (state.rec.action === 'back' || state.rec.action === 'forward' || state.rec.action === 'traverse')) {
      state.rec.targetUrl = location.href;
      return;
    }
    if (state.rec && state.rec.action === 'click' && !state.rec.mpa) return;
    startRec('traverse', { targetUrl: location.href, sourceUrl: location.href });
  }, true);

  // ---------------- Performance observers ----------------
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        pushCapped(state.layoutShifts, {
          ts: performance.timeOrigin + e.startTime,
          startTime: e.startTime,
          value: e.value,
          hadRecentInput: e.hadRecentInput,
          lastInputTime: e.lastInputTime,
          sources: (e.sources || []).slice(0, 6).map((s) => ({
            node: s.node ? (s.node.tagName || '') + (s.node.id ? '#' + s.node.id : '') + (typeof s.node.className === 'string' && s.node.className ? '.' + s.node.className.trim().split(/\s+/).slice(0, 3).join('.') : '') : null,
            previousRect: s.previousRect ? { x: s.previousRect.x, y: s.previousRect.y, w: s.previousRect.width, h: s.previousRect.height } : null,
            currentRect: s.currentRect ? { x: s.currentRect.x, y: s.currentRect.y, w: s.currentRect.width, h: s.currentRect.height } : null,
          })),
        }, 300);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}

  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        pushCapped(state.loaf, {
          ts: performance.timeOrigin + e.startTime,
          startTime: e.startTime,
          duration: e.duration,
          blockingDuration: e.blockingDuration,
          renderStart: e.renderStart,
          styleAndLayoutStart: e.styleAndLayoutStart,
          firstUIEventTimestamp: e.firstUIEventTimestamp,
          scripts: (e.scripts || []).slice(0, 16).map((s) => ({
            name: s.name,
            entryType: s.entryType,
            startTime: s.startTime,
            duration: s.duration,
            invoker: s.invoker,
            invokerType: s.invokerType,
            sourceURL: s.sourceURL,
            sourceFunctionName: s.sourceFunctionName,
            sourceCharPosition: s.sourceCharPosition,
            forcedStyleAndLayoutDuration: s.forcedStyleAndLayoutDuration,
            pauseDuration: s.pauseDuration,
            window: s.window,
            windowAttribution: s.windowAttribution,
          })),
        }, 200);
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {}

  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        pushCapped(state.lcp, {
          ts: performance.timeOrigin + e.startTime,
          startTime: e.startTime,
          renderTime: e.renderTime,
          loadTime: e.loadTime,
          size: e.size,
          url: e.url || '',
          element: e.element ? (e.element.tagName || '') + (e.element.id ? '#' + e.element.id : '') : null,
          navigationId: e.navigationId,
          id: e.id,
        }, 80);
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {}

  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        pushCapped(state.softNavs, {
          ts: performance.timeOrigin + e.startTime,
          name: e.name,
          startTime: e.startTime,
          duration: e.duration,
          navigationId: e.navigationId,
          interactionId: e.interactionId,
          entryType: e.entryType,
        }, 80);
      }
    }).observe({ type: 'soft-navigation', buffered: true });
  } catch {}

  // ---------------- Canvas / rAF timing ----------------
  let activeWrap = null;
  const origPutImageData = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (...args) {
    const t0 = performance.now();
    let result;
    try {
      result = origPutImageData.apply(this, args);
      return result;
    } finally {
      const dur = performance.now() - t0;
      if (activeWrap) {
        activeWrap.sawPut = true;
        activeWrap.putMs += dur;
      } else {
        pushCapped(state.detachedPuts, { ts: epoch(), dur }, 120);
      }
    }
  };

  const OrigResizeObserver = window.ResizeObserver;
  if (OrigResizeObserver) {
    function WrappedResizeObserver(cb) {
      return new OrigResizeObserver(function (entries, observer) {
        const t0 = performance.now();
        const wrap = { kind: 'resize-observer', sawPut: false, putMs: 0 };
        const prev = activeWrap;
        activeWrap = wrap;
        try {
          return cb(entries, observer);
        } finally {
          if (activeWrap === wrap) activeWrap = prev;
          const dur = performance.now() - t0;
          if (wrap.sawPut) {
            pushCapped(state.canvas, { ts: epoch(), kind: 'resize-observer', dur, putMs: wrap.putMs }, 600);
          } else if (dur >= 2) {
            pushCapped(state.rafLong, { ts: epoch(), dur, kind: 'resize-observer' }, 200);
          }
        }
      });
    }
    WrappedResizeObserver.prototype = OrigResizeObserver.prototype;
    try { window.ResizeObserver = WrappedResizeObserver; } catch {}
  }

  window.requestAnimationFrame = function (cb) {
    if (typeof cb !== 'function') return origRAF(cb);
    return origRAF(function (ts) {
      const t0 = performance.now();
      const frameEpoch = performance.timeOrigin + ts;
      const wrap = { kind: 'raf', sawPut: false, putMs: 0 };
      const prev = activeWrap;
      activeWrap = wrap;
      try {
        return cb(ts);
      } finally {
        if (activeWrap === wrap) activeWrap = prev;
        const dur = performance.now() - t0;
        if (wrap.sawPut) {
          pushCapped(state.canvas, { ts: epoch(), frameTs: frameEpoch, kind: 'raf', dur, putMs: wrap.putMs }, 600);
        } else if (dur >= 2) {
          pushCapped(state.rafLong, { ts: epoch(), dur, kind: 'raf' }, 200);
        }
      }
    });
  };

  // ---------------- MPA continuation ----------------
  const storedRaw = safeSessionGet(STORE_KEY);
  if (storedRaw) {
    try {
      const meta = JSON.parse(storedRaw);
      if (meta && typeof meta.startTs === 'number' && epoch() - meta.startTs < 20000 && !state.rec) {
        const rec = newRec(meta.action, {
          id: meta.id,
          startTs: meta.startTs,
          sourceUrl: meta.sourceUrl,
          targetUrl: meta.targetUrl || location.href,
          linkText: meta.linkText,
          linkHtml: meta.linkHtml,
          mpa: true,
        });
        rec.swapped = true;
        rec.swapTs = epoch();
        rec.mpaStartTs = performance.timeOrigin;
        state.rec = rec;
        rec.events.push({ name: 'mpa-document-created', ts: epoch(), rel: performance.now() });
        ensureLoop();
      }
    } catch {}
  }

  function collectResult() {
    const rec = state.rec;
    const startTs = rec ? rec.startTs - 20 : 0;
    const out = rec ? JSON.parse(JSON.stringify(rec)) : null;
    const navEntry = performance.getEntriesByType('navigation')[0];
    const result = {
      rec: out,
      loaf: state.loaf.filter((e) => e.ts >= startTs),
      layoutShifts: state.layoutShifts.filter((e) => e.ts >= startTs),
      lcp: state.lcp.filter((e) => e.ts >= startTs),
      softNavs: state.softNavs.filter((e) => e.ts >= startTs),
      canvas: state.canvas.filter((e) => e.ts >= startTs),
      detachedPuts: state.detachedPuts.filter((e) => e.ts >= startTs),
      rafLong: state.rafLong.filter((e) => e.ts >= startTs),
      canvasIdle: state.canvas.slice(-30),
      doc: {
        href: location.href,
        title: document.title,
        timeOrigin: performance.timeOrigin,
        nav: navEntry ? {
          type: navEntry.type,
          startTime: navEntry.startTime,
          domContentLoadedEventEnd: navEntry.domContentLoadedEventEnd,
          loadEventEnd: navEntry.loadEventEnd,
          responseStart: navEntry.responseStart,
          responseEnd: navEntry.responseEnd,
        } : null,
        supportedEntryTypes: PerformanceObserver.supportedEntryTypes,
      },
    };
    if (rec) {
      state.completed.push(rec);
    }
    state.rec = null;
    stopLoop();
    safeSessionRemove(STORE_KEY);
    return result;
  }

  window.__hongPerf = {
    version: 1,
    docId: state.docId,
    get rec() { return state.rec; },
    startRec,
    armTraverse(action = 'traverse') {
      return startRec(action, { targetUrl: location.href, sourceUrl: location.href });
    },
    done() {
      const rec = state.rec;
      if (!rec) return false;
      if (!rec.swapped || rec.revealTs == null) {
        if (epoch() - rec.startTs > 15000) return true;
        return false;
      }
      let vtActive = false;
      try { vtActive = document.documentElement.matches(':active-view-transition'); } catch {}
      if (vtActive) return false;
      const end = Math.max(rec.pageLoadTs || rec.windowLoadTs || 0, rec.vtActiveEndTs || 0, rec.revealTs || 0);
      return epoch() > end + 400;
    },
    state() {
      const rec = state.rec;
      return rec ? {
        action: rec.action,
        startTs: rec.startTs,
        swapped: rec.swapped,
        revealTs: rec.revealTs,
        pageLoadTs: rec.pageLoadTs,
        vtActiveEndTs: rec.vtActiveEndTs,
        events: rec.events,
        elapsed: epoch() - rec.startTs,
      } : null;
    },
    getResult: collectResult,
    initialSnapshot() {
      const nav = performance.getEntriesByType('navigation')[0];
      const resources = performance.getEntriesByType('resource').map((r) => ({
        name: r.name,
        initiatorType: r.initiatorType,
        transferSize: r.transferSize,
        encodedBodySize: r.encodedBodySize,
        decodedBodySize: r.decodedBodySize,
        duration: r.duration,
        startTime: r.startTime,
        responseEnd: r.responseEnd,
      }));
      let loadedFonts = 0, fontFaces = 0;
      try {
        const faces = [...document.fonts];
        fontFaces = faces.length;
        loadedFonts = faces.filter((f) => f.status === 'loaded').length;
      } catch {}
      return {
        href: location.href,
        title: document.title,
        dpr: devicePixelRatio,
        viewport: { w: innerWidth, h: innerHeight },
        fonts: { faces: fontFaces, loaded: loadedFonts, status: document.fonts.status },
        resources,
        nav: nav ? { type: nav.type, domContentLoadedEventEnd: nav.domContentLoadedEventEnd, loadEventEnd: nav.loadEventEnd, responseStart: nav.responseStart, responseEnd: nav.responseEnd, transferSize: nav.transferSize } : null,
        canvasIdle: state.canvas.slice(-30),
        connection: navigator.connection ? { effectiveType: navigator.connection.effectiveType, rtt: navigator.connection.rtt, downlink: navigator.connection.downlink, saveData: navigator.connection.saveData } : null,
        htmlAttrs: {
          theme: document.documentElement.getAttribute('data-theme'),
          notebook: document.documentElement.getAttribute('data-notebook'),
        },
        softNavSupported: PerformanceObserver.supportedEntryTypes.includes('soft-navigation'),
      };
    },
  };
})();
