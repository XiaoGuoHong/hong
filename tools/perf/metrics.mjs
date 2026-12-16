function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function round(v, digits = 1) {
  if (v == null || !Number.isFinite(v)) return v == null ? null : v;
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

function pathMatches(url, targetPath) {
  if (!url || !targetPath) return false;
  try {
    const u = new URL(url);
    let p = u.pathname;
    if (targetPath.endsWith('/') && targetPath !== '/') p = p.replace(/\/$/, '');
    let t = targetPath;
    if (t.endsWith('/') && t !== '/') t = t.replace(/\/$/, '');
    return p === t;
  } catch {
    return false;
  }
}

export function summarizeSample(sample) {
  const raw = sample.raw;
  if (!raw || !raw.rec) {
    return {
      ok: false,
      error: sample.setupError || sample.fatalError || 'no-recording',
      timedOut: Boolean(sample.timedOut),
    };
  }
  const rec = raw.rec;
  const start = rec.startTs;
  const events = {};
  for (const ev of rec.events || []) {
    const short = ev.name.replace('astro:', '');
    if (events[short] == null) events[short] = round(ev.ts - start, 1);
    else events[short + '_last'] = round(ev.ts - start, 1);
  }
  const swapTs = rec.swapTs;
  const revealTs = rec.revealTs;
  const pageLoadTs = rec.pageLoadTs || rec.windowLoadTs;
  const vtEndTs = rec.vtActiveEndTs;
  const vtAnimEnd = rec.vtAnimMeta ? rec.vtAnimMeta.startTimeEpoch + (rec.vtAnimMeta.duration || 0) + (rec.vtAnimMeta.delay || 0) : null;
  const transitionEnd = vtEndTs || vtAnimEnd || pageLoadTs || (revealTs ? revealTs + 300 : start + 500);

  // Frame intervals during the visual transition window
  const frames = rec.frames || [];
  const winFrames = frames.filter((f) => f.ts >= start - 10 && f.ts <= transitionEnd + 40);
  const intervals = [];
  for (let i = 1; i < winFrames.length; i++) intervals.push(winFrames[i].ts - winFrames[i - 1].ts);
  const firstFrameMs = winFrames.length ? winFrames[0].ts - start : null;
  const longFrames50 = intervals.filter((v) => v > 50).length;
  const longFrames50Total = intervals.filter((v) => v > 50).reduce((a, b) => a + (b - 16.67), 0);
  const vtFrames = frames.filter((f) => f.vt);
  const preRevealFrames = revealTs ? frames.filter((f) => f.ts >= start && f.ts <= revealTs) : [];

  // Long animation frames
  const loafAll = raw.loaf || [];
  const loafTransition = loafAll.filter((e) => e.ts <= transitionEnd && e.ts + e.duration >= start);
  const loafDurations = loafTransition.map((e) => e.duration);
  const loafMax = loafDurations.length ? Math.max(...loafDurations) : 0;
  const loafBlockingMax = loafTransition.reduce((m, e) => Math.max(m, e.blockingDuration || 0), 0);
  const loafAllSum = loafAll.reduce((a, e) => a + e.duration, 0);

  // Layout shifts
  const shifts = raw.layoutShifts || [];
  const shiftsAll = shifts.filter((e) => e.ts >= start - 30);
  const shiftsDuring = shiftsAll.filter((e) => e.ts <= transitionEnd + 40);
  const shiftsAfter = shiftsAll.filter((e) => e.ts > transitionEnd + 40);
  const layoutShiftSum = shiftsAll.reduce((a, e) => a + e.value, 0);
  const cls = shiftsAll.filter((e) => !e.hadRecentInput).reduce((a, e) => a + e.value, 0);
  const layoutShiftDuringSum = shiftsDuring.reduce((a, e) => a + e.value, 0);
  const layoutShiftAfterSum = shiftsAfter.reduce((a, e) => a + e.value, 0);

  // Canvas / rAF timings
  const canvasAll = raw.canvas || [];
  const canvasDuring = canvasAll.filter((e) => e.ts >= start - 10 && e.ts <= transitionEnd + 60);
  const canvasAfter = canvasAll.filter((e) => e.ts > transitionEnd + 60);
  const canvasDuringDurations = canvasDuring.map((e) => e.dur);
  const canvasAfterDurations = canvasAfter.map((e) => e.dur);
  const canvasIdleDurations = (raw.canvasIdle || []).map((e) => e.dur);
  const firstCanvasAfterSwap = swapTs && canvasAll.length ? canvasAll.find((e) => e.ts >= swapTs && e.ts <= swapTs + 3000) : null;
  const resizeDraws = canvasDuring.filter((e) => e.kind === 'resize-observer');

  // Network waterfall
  const reqs = raw.networkRequests || [];
  const targetPath = (() => {
    try { return new URL(rec.targetUrl || rec.finalUrl || sample.raw.finalUrl || '', 'http://x').pathname; } catch { return null; }
  })();
  const finalPath = (() => {
    try { return new URL(raw.finalUrl || sample.finalUrl || '', 'http://x').pathname; } catch { return null; }
  })();
  const expectedPath = sample.expectedPath || finalPath;
  const isTarget = (url) => pathMatches(url, expectedPath) || (targetPath && pathMatches(url, targetPath));
  const navEndForNet = Math.max(transitionEnd, pageLoadTs || 0, revealTs || 0) + 5000;
  const navReqs = reqs.filter((r) => r.startEpoch != null && r.startEpoch >= start - 15 && r.startEpoch <= navEndForNet);
  const beforeReqs = reqs.filter((r) => r.startEpoch != null && r.startEpoch < start - 15);
  const isPrefetchHint = (r) => {
    const hs = JSON.stringify(r.headers || {}).toLowerCase();
    return hs.includes('prefetch') || (r.initiator && /prefetch/i.test(String(r.initiator.type)));
  };
  const prefetchBefore = beforeReqs.filter(isPrefetchHint);
  const targetBefore = beforeReqs.filter((r) => isTarget(r.url) && isPrefetchHint(r));
  const htmlReq = navReqs.find((r) => isTarget(r.url) && (r.type === 'Fetch' || r.type === 'Document'));
  const prefetchHit = Boolean(
    (htmlReq && (htmlReq.fromPrefetchCache || htmlReq.servedFromCache)) ||
    (htmlReq && htmlReq.fromDiskCache && targetBefore.length > 0) ||
    (!htmlReq && targetBefore.length > 0)
  );
  const htmlBytes = htmlReq ? (htmlReq.encodedDataLength || 0) : 0;
  const prefetchReuse = Boolean(
    prefetchHit ||
    (targetBefore.length > 0 && htmlReq && htmlBytes > 0 && htmlBytes < 600) ||
    (targetBefore.length > 0 && !htmlReq)
  );
  // If fetch reused a completed prefetch, Chrome may not emit a new request at all; treat any target prefetch before click as hit when html fetch duration ~0
  const navDuring = navReqs.filter((r) => r.startEpoch <= transitionEnd + 60);
  const navAfter = navReqs.filter((r) => r.startEpoch > transitionEnd + 60);
  const prefetchDuring = navReqs.filter((r) => {
    const hs = JSON.stringify(r.headers || {}).toLowerCase();
    return hs.includes('prefetch') && r.type !== 'Font';
  });
  const navBytes = navReqs.reduce((a, r) => a + (r.encodedDataLength || r.responseEncodedLength || 0), 0);
  const navDuringBytes = navDuring.reduce((a, r) => a + (r.encodedDataLength || r.responseEncodedLength || 0), 0);
  const fontReqs = navReqs.filter((r) => r.type === 'Font');
  const fontDuring = fontReqs.filter((r) => r.startEpoch <= transitionEnd + 60);
  const uniquePrefetch = new Map();
  for (const r of [...prefetchBefore, ...targetBefore]) uniquePrefetch.set((r.id || '') + '|' + r.url, r);
  const prefetchBytes = [...uniquePrefetch.values()].reduce((a, r) => a + (r.encodedDataLength || 0), 0);

  // Initial load summary
  const initial = sample.initial || {};
  const initRes = initial.resources || [];
  const initFonts = initRes.filter((r) => /woff2?|ttf|otf/.test(r.name));
  const initSummary = {
    loadedFonts: initial.fonts?.loaded ?? null,
    fontFaces: initial.fonts?.faces ?? null,
    fontRequests: initFonts.length,
    fontBytes: initFonts.reduce((a, r) => a + (r.transferSize || 0), 0),
    resourceCount: initRes.length,
    resourceBytes: initRes.reduce((a, r) => a + (r.transferSize || 0), 0),
    connection: initial.connection || null,
  };

  // Soft navigation / LCP
  const lcpAll = raw.lcp || [];
  const lcpAfter = lcpAll.filter((e) => e.ts >= start - 15);
  let softLcpMs = null;
  if (lcpAfter.length) {
    const best = lcpAfter.reduce((a, b) => ((b.size || 0) > (a.size || 0) ? b : a));
    softLcpMs = best.ts - start;
  }
  const softNavs = (raw.softNavs || []).filter((e) => e.ts >= start - 15);

  const summary = {
    ok: !sample.setupError && !sample.fatalError,
    timedOut: Boolean(sample.timedOut),
    action: rec.action,
    mpa: Boolean(rec.mpa),
    finalPath: finalPath,
    expectedPath,
    pathOk: finalPath === expectedPath,
    events,
    beforePreparationMs: events['before-preparation'] ?? null,
    afterPreparationMs: events['after-preparation'] ?? null,
    beforeSwapMs: events['before-swap'] ?? null,
    afterSwapMs: events['after-swap'] ?? round(swapTs ? swapTs - start : null, 1),
    pageLoadMs: round(pageLoadTs ? pageLoadTs - start : null, 1),
    vtFirstActiveMs: round(rec.vtFirstActiveTs ? rec.vtFirstActiveTs - start : null, 1),
    vtAnimStartMs: round(rec.vtAnimStartTs ? rec.vtAnimStartTs - start : null, 1),
    vtEndMs: round(vtEndTs ? vtEndTs - start : null, 1),
    transitionMs: round(transitionEnd - start, 1),
    firstContentRevealMs: round(revealTs ? revealTs - start : null, 1),
    swapToRevealMs: round(revealTs && swapTs ? revealTs - swapTs : null, 1),
    swapToVtAnimStartMs: round(rec.vtAnimStartTs && swapTs ? rec.vtAnimStartTs - swapTs : null, 1),
    vtAnimStartToRevealMs: round(revealTs && rec.vtAnimStartTs ? revealTs - rec.vtAnimStartTs : null, 1),
    htmlFetchToPreparationMs: null,
    revealMode: rec.revealMode || null,
    revealPseudo: rec.revealPseudo || null,
    revealOpacity: rec.revealOpacity != null ? round(rec.revealOpacity, 3) : null,
    vtAnimMeta: rec.vtAnimMeta || null,
    firstFrameMs: round(firstFrameMs, 1),
    frameCountTransition: winFrames.length,
    frameMeanIntervalMs: round(mean(intervals), 2),
    frameP95IntervalMs: round(percentile(intervals, 95), 2),
    maxFrameGapMs: round(intervals.length ? Math.max(...intervals) : null, 1),
    longFrames50,
    longFrames50TotalMs: round(longFrames50Total, 1),
    longFrames100: intervals.filter((v) => v > 100).length,
    framesOver34: intervals.filter((v) => v > 34).length,
    vtFrameCount: vtFrames.length,
    preRevealFrameCount: preRevealFrames.length,
    loafCountTransition: loafTransition.length,
    loafTotalMsTransition: round(loafDurations.reduce((a, b) => a + b, 0), 1),
    loafMaxDurationMs: round(loafMax, 1),
    loafMaxBlockingMs: round(loafBlockingMax, 1),
    loafCountWindow: loafAll.length,
    loafTotalMsWindow: round(loafAllSum, 1),
    layoutShiftCount: shiftsAll.length,
    layoutShiftSum: round(layoutShiftSum, 4),
    cls: round(cls, 4),
    layoutShiftDuringSum: round(layoutShiftDuringSum, 4),
    layoutShiftAfterSum: round(layoutShiftAfterSum, 4),
    canvasIdleMeanMs: round(mean(canvasIdleDurations), 2),
    canvasIdleMaxMs: round(canvasIdleDurations.length ? Math.max(...canvasIdleDurations) : null, 2),
    canvasDuringCount: canvasDuring.length,
    canvasDuringTotalMs: round(canvasDuringDurations.reduce((a, b) => a + b, 0), 1),
    canvasDuringMeanMs: round(mean(canvasDuringDurations), 2),
    canvasDuringMaxMs: round(canvasDuringDurations.length ? Math.max(...canvasDuringDurations) : null, 2),
    canvasDuringRafCount: canvasDuring.filter((e) => e.kind === 'raf').length,
    canvasDuringResizeCount: resizeDraws.length,
    canvasDuringResizeMaxMs: round(resizeDraws.length ? Math.max(...resizeDraws.map((e) => e.dur)) : null, 2),
    canvasAfterMeanMs: round(mean(canvasAfterDurations), 2),
    canvasAfterMaxMs: round(canvasAfterDurations.length ? Math.max(...canvasAfterDurations) : null, 2),
    swapToFirstCanvasDrawMs: firstCanvasAfterSwap ? round(firstCanvasAfterSwap.ts - swapTs, 1) : null,
    htmlRequest: htmlReq ? {
      startMs: round(htmlReq.startEpoch - start, 1),
      responseMs: round(htmlReq.responseEpoch != null ? htmlReq.responseEpoch - start : null, 1),
      finishMs: round(htmlReq.finishEpoch != null ? htmlReq.finishEpoch - start : null, 1),
      durationMs: round(htmlReq.finishEpoch != null ? htmlReq.finishEpoch - htmlReq.startEpoch : null, 1),
      fromPrefetchCache: Boolean(htmlReq.fromPrefetchCache),
      fromDiskCache: Boolean(htmlReq.fromDiskCache),
      servedFromCache: Boolean(htmlReq.servedFromCache),
      bytes: htmlReq.encodedDataLength || htmlReq.responseEncodedLength || 0,
    } : null,
    htmlFetchToPreparationMs: htmlReq && htmlReq.finishEpoch != null && events['after-preparation'] != null ? round(events['after-preparation'] - (htmlReq.finishEpoch - start), 1) : null,
    prefetchHit,
    prefetchReuse,
    prefetchBeforeCount: prefetchBefore.length,
    targetPrefetchBeforeCount: targetBefore.length,
    prefetchBytesBefore: prefetchBytes,
    prefetchDuringCount: prefetchDuring.length,
    prefetchDuringBytes: prefetchDuring.reduce((a, r) => a + (r.encodedDataLength || 0), 0),
    navRequestCount: navReqs.length,
    navTransferBytes: navBytes,
    navDuringBytes,
    navFontCount: fontReqs.length,
    navFontBytes: fontReqs.reduce((a, r) => a + (r.encodedDataLength || 0), 0),
    navFontDuringCount: fontDuring.length,
    navFontFirstStartMs: fontReqs.length ? round(Math.min(...fontReqs.map((r) => r.startEpoch)) - start, 1) : null,
    navFontLastFinishMs: fontReqs.length ? round(Math.max(...fontReqs.map((r) => r.finishEpoch || r.startEpoch)) - start, 1) : null,
    navAfterCount: navAfter.length,
    navSlowest: navReqs
      .filter((r) => r.finishEpoch != null)
      .sort((a, b) => (b.finishEpoch - start) - (a.finishEpoch - start))
      .slice(0, 6)
      .map((r) => ({
        name: r.url.split('/').pop(),
        type: r.type,
        startMs: round(r.startEpoch - start, 1),
        finishMs: round(r.finishEpoch - start, 1),
        bytes: r.encodedDataLength || 0,
        cache: r.fromPrefetchCache ? 'prefetch' : r.fromDiskCache ? 'disk' : r.servedFromCache ? 'mem' : 'net',
      })),
    initial: initSummary,
    softLcpMs: round(softLcpMs, 1),
    softNavCount: softNavs.length,
    frameErrors: sample.pageErrors?.length || 0,
    consoleErrors: sample.consoleErrors?.length || 0,
  };
  return summary;
}

export function aggregate(samples) {
  // Group by profile+case, plus overall per profile. Returns {groups, profiles}.
  const groups = new Map();
  for (const s of samples) {
    const key = s.profile + '|' + s.caseId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const out = {};
  const med = (arr) => percentile(arr.filter((v) => v != null && Number.isFinite(v)), 50);
  const pick = (s) => s.summary || {};
  for (const [key, list] of groups) {
    const ok = list.filter((s) => pick(s).ok);
    const vals = (field) => ok.map((s) => pick(s)[field]);
    const numeric = (field) => vals(field).filter((v) => typeof v === 'number');
    const medField = (field) => round(med(numeric(field)), 2);
    const group = {
      profile: list[0].profile,
      caseId: list[0].caseId,
      rounds: list.length,
      ok: ok.length,
      pathOk: ok.filter((s) => pick(s).pathOk).length,
      metrics: {},
    };
    const fields = [
      'beforePreparationMs', 'afterSwapMs', 'pageLoadMs', 'vtFirstActiveMs', 'vtAnimStartMs', 'vtEndMs',
      'transitionMs', 'firstContentRevealMs', 'swapToRevealMs', 'swapToVtAnimStartMs', 'vtAnimStartToRevealMs', 'htmlFetchToPreparationMs', 'swapToFirstCanvasDrawMs',
      'frameMeanIntervalMs', 'frameP95IntervalMs', 'maxFrameGapMs', 'longFrames50', 'longFrames100', 'framesOver34',
      'loafCountTransition', 'loafMaxDurationMs', 'loafMaxBlockingMs', 'loafTotalMsTransition',
      'layoutShiftSum', 'cls', 'layoutShiftDuringSum', 'layoutShiftAfterSum', 'layoutShiftCount',
      'canvasIdleMeanMs', 'canvasIdleMaxMs', 'canvasDuringCount', 'canvasDuringTotalMs', 'canvasDuringMeanMs',
      'canvasDuringMaxMs', 'canvasDuringResizeCount', 'canvasDuringResizeMaxMs', 'canvasAfterMeanMs', 'canvasAfterMaxMs',
      'navRequestCount', 'navTransferBytes', 'navDuringBytes', 'navFontCount', 'navFontBytes', 'navFontFirstStartMs',
      'navFontLastFinishMs', 'prefetchBytesBefore', 'softLcpMs', 'firstFrameMs', 'revealOpacity',
    ];
    for (const f of fields) group.metrics[f] = { median: medField(f), values: numeric(f).map((v) => round(v, 2)) };
    group.prefetchHitRate = ok.length ? ok.filter((s) => pick(s).prefetchHit).length / ok.length : 0;
    group.prefetchReuseRate = ok.length ? ok.filter((s) => pick(s).prefetchReuse).length / ok.length : 0;
    group.pathOkAll = ok.every((s) => pick(s).pathOk);
    group.revealModes = [...new Set(ok.map((s) => pick(s).revealMode))];
    out[key] = group;
  }
  return out;
}
