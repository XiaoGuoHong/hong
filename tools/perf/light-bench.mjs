import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROFILES, NETWORK_PROFILES } from './cases.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const LIGHT_PROFILES = {
  ...PROFILES,
  'desktop-dpr2': {
    ...PROFILES['desktop-slow'],
    id: 'desktop-dpr2',
    deviceScaleFactor: 2,
    network: 'none',
  },
};

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
    else out[key] = true;
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startPreview(port, distDir) {
  const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' };
  if (distDir) env.PERF_OUT_DIR = path.resolve(ROOT, distDir);
  const child = spawn(process.execPath, [astroBin, 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += String(d); });
  child.stderr.on('data', (d) => { log += String(d); });
  const baseUrl = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (child.exitCode != null) break;
    try {
      const res = await fetch(baseUrl + '/');
      if (res.ok) {
        return {
          baseUrl,
          stop: async () => {
            try { child.kill('SIGTERM'); } catch {}
            await sleep(150);
            try { child.kill('SIGKILL'); } catch {}
          },
        };
      }
    } catch {}
    await sleep(150);
  }
  child.kill('SIGKILL');
  throw new Error('Preview failed to start:\n' + log);
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const round = (v, d = 2) => (v == null || !Number.isFinite(v) ? v ?? null : Math.round(v * 10 ** d) / 10 ** d);

// Thresholds derived from the pre-change 60s baseline (baseline.json) and the
// 60fps frame budget (16.67ms). See perf-results/NAV-LIGHT-REPORT.md.
export const ACCEPTANCE = {
  frameBudgetMs: 1000 / 60,
  p50IntervalMsMax: 17.5,
  p95IntervalMsMax: 33.5,
  p99IntervalMsMax: 50.5,
  droppedFrameRateVs60Max: 0.25,
  workP95MsMax: 16.7,
  loafMaxMsMax: 50,
  heapSlopeMBPerMinMax: 1,
  baselineCanvasPixels: {
    'desktop-slow': 176 * 110,
    'desktop-fast': 176 * 110,
    'desktop-dpr2': 176 * 110,
    'mobile-slow': 98 * 213,
    'mobile-fast': 98 * 213,
  },
};

export function evaluateAcceptance(summary, effectInfo = null, profileId = null) {
  const canvas = effectInfo && effectInfo.canvas;
  const baselinePixels = profileId ? ACCEPTANCE.baselineCanvasPixels[profileId] : null;
  const clarity = !canvas || baselinePixels == null ? true : canvas.width * canvas.height >= baselinePixels;
  const checks = {
    p50: summary.p50IntervalMs != null && summary.p50IntervalMs <= ACCEPTANCE.p50IntervalMsMax,
    p95: summary.p95IntervalMs != null && summary.p95IntervalMs <= ACCEPTANCE.p95IntervalMsMax,
    p99: summary.p99IntervalMs != null && summary.p99IntervalMs <= ACCEPTANCE.p99IntervalMsMax,
    droppedFrames: summary.droppedFrameRateVs60 != null && summary.droppedFrameRateVs60 <= ACCEPTANCE.droppedFrameRateVs60Max,
    mainThreadFrameWork: summary.workP95Ms == null || summary.workP95Ms <= ACCEPTANCE.workP95MsMax,
    longAnimationFrames: summary.loafMaxMs <= ACCEPTANCE.loafMaxMsMax,
    memoryGrowth: summary.heapSlopeMBPerMin <= ACCEPTANCE.heapSlopeMBPerMinMax,
    clarity,
  };
  return { thresholds: ACCEPTANCE, checks, pass: Object.values(checks).every(Boolean) };
}

function installProbe() {
  const P = {
    active: false,
    frames: [],
    work: [],
    opStats: {},
    opCount: 0,
    loaf: [],
    longtasks: [],
    vtOps: 0,
    startTs: 0,
    endTs: 0,
    isVt: () => {
      try { return document.documentElement.matches(':active-view-transition'); } catch { return false; }
    },
  };
  window.__lb = P;
  const origRaf = window.requestAnimationFrame.bind(window);
  P.origRaf = origRaf;

  window.requestAnimationFrame = (cb) => origRaf((ts) => {
    if (!P.active) return cb(ts);
    const t0 = performance.now();
    try {
      return cb(ts);
    } finally {
      const d = performance.now() - t0;
      P.work.push(d);
    }
  });

  const wrapProto = (proto, names, kind) => {
    if (!proto) return;
    for (const name of names) {
      const orig = proto[name];
      if (!orig || orig.__lbWrapped) continue;
      const wrapped = function (...args) {
        if (!P.active) return orig.apply(this, args);
        const t0 = performance.now();
        const target = this && this.canvas ? this.canvas : null;
        const cls = target && target.className ? String(target.className) : '';
        let isVt = false;
        try { isVt = P.isVt(); } catch {}
        try {
          return orig.apply(this, args);
        } finally {
          const ms = performance.now() - t0;
          const key = kind + ':' + name;
          const st = P.opStats[key] || (P.opStats[key] = { count: 0, totalMs: 0, maxMs: 0 });
          st.count++;
          st.totalMs += ms;
          if (ms > st.maxMs) st.maxMs = ms;
          P.opCount++;
          if (isVt) P.vtOps++;
        }
      };
      wrapped.__lbWrapped = true;
      proto[name] = wrapped;
    }
  };

  wrapProto(window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype, ['putImageData'], '2d');
  for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    wrapProto(ctor && ctor.prototype, ['drawArrays', 'drawElements'], 'gl');
  }

  const installObserver = (type, bucket) => {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!P.active || e.startTime < P.startTs - 1) continue;
          if (type === 'long-animation-frame') {
            P[bucket].push({
              start: +(e.startTime - P.startTs).toFixed(1),
              dur: +(e.duration || 0).toFixed(1),
              blocking: +(e.blockingDuration || 0).toFixed(1),
            });
          } else {
            P[bucket].push({
              start: +(e.startTime - P.startTs).toFixed(1),
              dur: +(e.duration || 0).toFixed(1),
            });
          }
        }
      }).observe({ type, buffered: false });
    } catch {}
  };
  installObserver('long-animation-frame', 'loaf');
  installObserver('longtask', 'longtasks');

  const loop = (ts) => {
    if (P.active) P.frames.push(ts);
    P.loopId = origRaf(loop);
  };
  P.loopId = origRaf(loop);

  P.start = () => {
    P.active = true;
    P.startTs = performance.now();
    P.endTs = 0;
    P.frames = [];
    P.work = [];
    P.opStats = {};
    P.opCount = 0;
    P.loaf = [];
    P.longtasks = [];
    P.vtOps = 0;
  };
  P.stop = () => {
    P.active = false;
    P.endTs = performance.now();
    const opStats = {};
    for (const [k, v] of Object.entries(P.opStats)) {
      opStats[k] = { count: v.count, totalMs: +v.totalMs.toFixed(3), maxMs: +v.maxMs.toFixed(3) };
    }
    return {
      frames: P.frames.map((t) => +t.toFixed(2)),
      work: P.work.map((v) => +v.toFixed(3)),
      opCount: P.opCount,
      opStats,
      loaf: P.loaf,
      longtasks: P.longtasks,
      vtOps: P.vtOps,
      durationMs: +(P.endTs - P.startTs).toFixed(1),
    };
  };
}

function summarizeRaw(raw) {
  const frames = raw.frames || [];
  const intervals = [];
  for (let i = 1; i < frames.length; i++) intervals.push(frames[i] - frames[i - 1]);
  const sorted = [...intervals].sort((a, b) => a - b);
  const BUDGET = 1000 / 60;
  let missing = 0;
  for (const dt of intervals) missing += Math.max(0, Math.round(dt / BUDGET) - 1);
  const totalFrames = intervals.length + missing;
  const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const work = [...(raw.work || [])].sort((a, b) => a - b);
  const opStats = raw.opStats || {};
  const opByKind = {};
  let opsTotalMs = 0;
  let opsMaxMs = 0;
  for (const [k, v] of Object.entries(opStats)) {
    opByKind[k] = { count: v.count, totalMs: +v.totalMs.toFixed(2), maxMs: +v.maxMs.toFixed(3) };
    opsTotalMs += v.totalMs;
    if (v.maxMs > opsMaxMs) opsMaxMs = v.maxMs;
  }
  const opMs = [];
  const maxOf = (arr) => arr.reduce((m, v) => (v > m ? v : m), -Infinity);
  const loaf = raw.loaf || [];
  const longtasks = raw.longtasks || [];
  const durSec = raw.durationMs / 1000;
  return {
    frameCount: intervals.length + 1,
    durationSec: round(durSec, 2),
    meanIntervalMs: round(mean(intervals)),
    p50IntervalMs: round(percentile(sorted, 50)),
    p95IntervalMs: round(percentile(sorted, 95)),
    p99IntervalMs: round(percentile(sorted, 99)),
    maxIntervalMs: round(sorted.length ? sorted[sorted.length - 1] : null),
    minIntervalMs: round(sorted.length ? sorted[0] : null),
    effectiveFps: round(mean(intervals) ? 1000 / mean(intervals) : null),
    droppedFramesVs60: missing,
    droppedFrameRateVs60: round(totalFrames ? missing / totalFrames : null, 4),
    over16_7Rate: round(intervals.length ? intervals.filter((d) => d > 16.7).length / intervals.length : null, 4),
    over25Rate: round(intervals.length ? intervals.filter((d) => d > 25).length / intervals.length : null, 4),
    over33Rate: round(intervals.length ? intervals.filter((d) => d > 33.4).length / intervals.length : null, 4),
    over50Rate: round(intervals.length ? intervals.filter((d) => d > 50).length / intervals.length : null, 4),
    workCount: work.length,
    workP50Ms: round(percentile(work, 50), 3),
    workP95Ms: round(percentile(work, 95), 3),
    workP99Ms: round(percentile(work, 99), 3),
    workMaxMs: round(work.length ? work[work.length - 1] : null, 3),
    opsCount: raw.opCount || 0,
    opsPerFrame: round(intervals.length ? (raw.opCount || 0) / Math.max(1, intervals.length) : null, 3),
    opsTotalMs: round(opsTotalMs, 2),
    opsMaxMs: round(opsMaxMs, 3),
    opsByKind: opByKind,
    loafCount: loaf.length,
    loafMaxMs: round(loaf.length ? maxOf(loaf.map((e) => e.dur)) : 0),
    loafMaxBlockingMs: round(loaf.length ? maxOf(loaf.map((e) => e.blocking)) : 0),
    loafTotalMs: round(loaf.reduce((a, e) => a + e.dur, 0), 1),
    longTaskCount: longtasks.length,
    longTaskMaxMs: round(longtasks.length ? maxOf(longtasks.map((e) => e.dur)) : 0),
    vtOps: raw.vtOps || 0,
    frameIntervals: intervals.map((v) => +v.toFixed(2)),
    frameWork: raw.work || [],
    loaf,
    longtasks,
    opsByKindRaw: undefined,
  };
}

async function effectInfo(page) {
  return await page.evaluate(() => {
    const desk = document.querySelector('.desk-art');
    const cs = desk ? getComputedStyle(desk) : null;
    const canvas = desk && desk.tagName === 'CANVAS' ? desk : null;
    let glInfo = null;
    if (canvas) {
      try {
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        if (gl) {
          glInfo = {
            drawingBufferWidth: gl.drawingBufferWidth,
            drawingBufferHeight: gl.drawingBufferHeight,
            renderer: gl.getParameter(gl.RENDERER),
            vendor: gl.getParameter(gl.VENDOR),
          };
        }
      } catch {}
    }
    const animations = (document.getAnimations ? document.getAnimations() : [])
      .map((a) => {
        try {
          return { name: a.animationName || a.id || '', playState: a.playState };
        } catch { return { name: '', playState: a.playState }; }
      })
      .filter((a) => a.name && !/view-transition/i.test(a.name));
    return {
      deskTag: desk ? desk.tagName : null,
      deskClass: desk ? String(desk.className) : null,
      paperArt: Boolean(document.querySelector('.paper-art')),
      cssAnimations: animations.slice(0, 20),
      canvas: canvas ? {
        width: canvas.width,
        height: canvas.height,
        clientWidth: canvas.clientWidth,
        clientHeight: canvas.clientHeight,
        backingScaleX: canvas.clientWidth ? +(canvas.width / canvas.clientWidth).toFixed(3) : null,
        backingScaleY: canvas.clientHeight ? +(canvas.height / canvas.clientHeight).toFixed(3) : null,
      } : null,
      gl: glInfo,
      opacity: cs ? cs.opacity : null,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      theme: document.documentElement.getAttribute('data-theme'),
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
}

async function perfMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const out = {};
  for (const m of metrics) out[m.name] = m.value;
  return out;
}

async function countWindow(page, ms) {
  await page.evaluate(() => window.__lb.start());
  await page.waitForTimeout(ms);
  const raw = await page.evaluate(() => window.__lb.stop());
  const state = await page.evaluate(() => {
    const animations = (document.getAnimations ? document.getAnimations() : [])
      .map((a) => { try { return { name: a.animationName || a.id || '', state: a.playState }; } catch { return null; } })
      .filter((a) => a && a.name && !/view-transition/i.test(a.name));
    const desk = document.querySelector('.desk-art');
    return {
      cssAnimations: animations.slice(0, 20),
      deskPausedAttr: desk ? desk.getAttribute('data-paused') : null,
      deskInlinePlayState: desk ? desk.style.getPropertyValue('--light-play-state') : null,
    };
  });
  return {
    frames: raw.frames.length,
    ops: raw.opCount || 0,
    opsMs: +Object.values(raw.opStats || {}).reduce((a, v) => a + v.totalMs, 0).toFixed(2),
    rafCallbacks: raw.work.length,
    state,
  };
}

async function runMain({ browser, baseUrl, profile, curveSec, shotsDir, variant }) {
  const context = await browser.newContext({
    viewport: profile.viewport,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    hasTouch: profile.hasTouch,
    locale: 'zh-CN',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    serviceWorkers: 'block',
  });
  await context.addInitScript(installProbe);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  if (profile.network !== 'none') {
    const net = NETWORK_PROFILES[profile.network];
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: net.latency,
      downloadThroughput: net.downloadThroughput,
      uploadThroughput: net.uploadThroughput,
    });
  }
  await page.goto(baseUrl + '/', { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(1400);
  const info = await effectInfo(page);
  let screenshot = null;

  await page.evaluate(() => window.__lb.start());
  const startedAt = Date.now();
  const curve = [];
  let prev = await perfMetrics(cdp);
  let prevWall = startedAt;
  for (let sec = 1; sec <= curveSec; sec++) {
    await page.waitForTimeout(1000);
    const m = await perfMetrics(cdp);
    const wall = Date.now();
    const dtWall = Math.max(1, wall - prevWall);
    const point = {
      tSec: sec,
      taskMs: +((m.TaskDuration - prev.TaskDuration) * 1000).toFixed(2),
      scriptMs: +((m.ScriptDuration - prev.ScriptDuration) * 1000).toFixed(2),
      layoutMs: +((m.LayoutDuration - prev.LayoutDuration) * 1000).toFixed(2),
      styleMs: +((m.RecalcStyleDuration - prev.RecalcStyleDuration) * 1000).toFixed(2),
      heapUsedMB: +((m.JSHeapUsedSize || 0) / 1048576).toFixed(3),
      heapTotalMB: +((m.JSHeapTotalSize || 0) / 1048576).toFixed(3),
      nodes: m.Nodes ?? null,
      listeners: m.JSEventListeners ?? null,
      documents: m.Documents ?? null,
      frames: m.Frames ?? null,
      wallMs: dtWall,
    };
    point.cpuPercent = +(point.taskMs / dtWall * 100).toFixed(2);
    point.scriptPercent = +(point.scriptMs / dtWall * 100).toFixed(2);
    curve.push(point);
    prev = m;
    prevWall = wall;
  }
  const raw = await page.evaluate(() => window.__lb.stop());
  if (shotsDir) {
    await fs.mkdir(shotsDir, { recursive: true });
    screenshot = path.join(shotsDir, `${variant}-${profile.id}.png`);
    await page.screenshot({ path: screenshot });
  }
  const summary = summarizeRaw(raw);
  const cpuVals = curve.map((c) => c.cpuPercent);
  const heapVals = curve.map((c) => c.heapUsedMB);
  const summaryCurve = {
    cpuMeanPercent: round(cpuVals.reduce((a, b) => a + b, 0) / Math.max(1, cpuVals.length)),
    cpuPeakPercent: round(Math.max(...cpuVals, 0)),
    scriptMeanPercent: round(curve.reduce((a, c) => a + c.scriptPercent, 0) / Math.max(1, curve.length)),
    heapStartMB: heapVals[0] ?? null,
    heapEndMB: heapVals[heapVals.length - 1] ?? null,
    heapPeakMB: round(Math.max(...heapVals, 0)),
    heapDeltaMB: round((heapVals[heapVals.length - 1] ?? 0) - (heapVals[0] ?? 0), 3),
    heapSlopeMBPerMin: round(((heapVals[heapVals.length - 1] ?? 0) - (heapVals[0] ?? 0)) / Math.max(1, curveSec / 60), 3),
    nodesStart: curve[0]?.nodes ?? null,
    nodesEnd: curve[curve.length - 1]?.nodes ?? null,
  };
  const mergedSummary = { ...summary, ...summaryCurve, errors: errors.length, screenshot: screenshot ? path.relative(ROOT, screenshot) : null };
  const acceptance = evaluateAcceptance(mergedSummary, info, profile.id);
  const result = {
    profile: profile.id,
    config: { viewport: profile.viewport, dpr: profile.deviceScaleFactor, cpu: profile.cpu, network: profile.network },
    effectInfo: info,
    acceptance,
    summary: mergedSummary,
    curve,
    frameIntervals: summary.frameIntervals,
    frameWork: summary.frameWork.length > 500 ? summary.frameWork.slice(0, 500) : summary.frameWork,
    loaf: summary.loaf,
    longtasks: summary.longtasks,
  };
  delete result.summary.frameIntervals;
  delete result.summary.frameWork;
  delete result.summary.loaf;
  delete result.summary.longtasks;
  delete result.summary.opsByKindRaw;
  result.errors = errors;
  await context.close();
  return result;
}

async function runBehavior({ browser, baseUrl, profile, variant }) {
  const out = {};
  const open = async (opts = {}) => {
    const context = await browser.newContext({
      viewport: profile.viewport,
      deviceScaleFactor: profile.deviceScaleFactor,
      isMobile: profile.isMobile,
      hasTouch: profile.hasTouch,
      locale: 'zh-CN',
      colorScheme: opts.colorScheme || 'light',
      reducedMotion: opts.reducedMotion || 'no-preference',
      serviceWorkers: 'block',
    });
    if (opts.darkStorage) {
      await context.addInitScript(() => { try { localStorage.setItem('hong:theme', 'dark'); } catch {} });
    }
    await context.addInitScript(installProbe);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(baseUrl + '/', { waitUntil: 'load', timeout: 60000 });
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(900);
    return { context, page, errors };
  };

  {
    const { context, page, errors } = await open();
    const active = await countWindow(page, 700);
    await page.evaluate(() => {
      try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); } catch {}
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(150);
    const hidden = await countWindow(page, 700);
    await page.evaluate(() => {
      try { delete document.hidden; } catch {}
      try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); } catch {}
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(250);
    const resumed = await countWindow(page, 700);
    await page.evaluate(() => {
      const desk = document.querySelector('.desk-art');
      if (desk) desk.style.transform = 'translateY(200vh)';
    });
    await page.waitForTimeout(250);
    const offscreen = await countWindow(page, 700);
    await page.evaluate(() => {
      const desk = document.querySelector('.desk-art');
      if (desk) desk.style.transform = '';
    });
    await page.waitForTimeout(250);
    const restored = await countWindow(page, 700);
    out.hiddenTab = { active, hidden, resumed, offscreen, restored, errors };
    await context.close();
  }
  {
    const { context, page, errors } = await open({ reducedMotion: 'reduce' });
    const paused = await countWindow(page, 800);
    const motionTitle = await page.locator('[data-motion]').getAttribute('title').catch(() => null);
    out.reducedMotion = { paused, motionTitle, errors };
    await context.close();
  }
  {
    const { context, page, errors } = await open({ colorScheme: 'dark', darkStorage: true });
    const info = await effectInfo(page);
    const paused = await countWindow(page, 500);
    out.darkTheme = { info, sample: paused, errors };
    await context.close();
  }
  {
    const { context, page, errors } = await open();
    const before = await effectInfo(page);
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.waitForTimeout(600);
    const mid = await effectInfo(page);
    const midSample = await countWindow(page, 500);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    const after = await effectInfo(page);
    const afterSample = await countWindow(page, 500);
    out.resize = { before, mid, midSample, after, afterSample, errors };
    await context.close();
  }
  {
    const { context, page, errors } = await open();
    await page.evaluate(() => {
      document.addEventListener('astro:before-preparation', () => { window.__lbStartNav = performance.now(); }, { once: true });
    });
    await page.evaluate(() => window.__lb.start());
    await page.locator('.book-list a[href="/archive"]').first().click();
    await page.waitForURL('**/archive', { timeout: 15000 });
    await page.waitForTimeout(900);
    const raw = await page.evaluate(() => window.__lb.stop());
    const summary = summarizeRaw(raw);
    out.transition = {
      vtOps: raw.vtOps,
      ops: raw.opCount || 0,
      opsMs: summary.opsTotalMs,
      loafCount: summary.loafCount,
      loafMaxMs: summary.loafMaxMs,
      errors,
    };
    await context.close();
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const variant = args.variant || args._[0] || 'production';
  const curveSec = Number(args['curve-sec'] || 60);
  const behaviorProfile = args['behavior-profile'] || 'desktop-slow';
  const profiles = String(args.profiles || 'desktop-slow,mobile-slow').split(',').map((s) => s.trim()).filter(Boolean);
  const port = Number(args.port || 4800 + Math.floor(Math.random() * 400));
  const distDir = args.dist || null;
  const outPath = path.resolve(ROOT, args.out || `perf-results/light/${variant}.json`);
  const shotsDir = args['no-shots'] ? null : args['shots-dir'] ? path.resolve(ROOT, args['shots-dir']) : path.join(ROOT, 'perf-results/light/shots');
  let preview = null;
  let baseUrl = args['base-url'];
  if (!baseUrl) {
    preview = await startPreview(port, distDir);
    baseUrl = preview.baseUrl;
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-precise-memory-info'],
  });
  const meta = {
    variant,
    label: args.label || variant,
    dist: distDir,
    baseUrl,
    startedAt: new Date().toISOString(),
    browserVersion: browser.version(),
    nodeVersion: process.version,
    platform: process.platform + ' ' + process.arch,
    curveSec,
    profiles,
    behaviorProfile,
    env: {
      PUBLIC_PERF_VARIANT: process.env.PUBLIC_PERF_VARIANT || null,
      PERF_OUT_DIR: process.env.PERF_OUT_DIR || null,
    },
  };
  const result = { meta, profiles: {}, behavior: null };
  try {
    for (const id of profiles) {
      const profile = LIGHT_PROFILES[id];
      if (!profile) throw new Error('Unknown profile: ' + id);
      console.log(`[light-bench] ${variant} profile=${id} curveSec=${curveSec}`);
      const r = await runMain({ browser, baseUrl, profile, curveSec, shotsDir, variant });
      result.profiles[id] = r;
      console.log(`[light-bench] ${variant} ${id} p50=${r.summary.p50IntervalMs} p95=${r.summary.p95IntervalMs} p99=${r.summary.p99IntervalMs} drop=${r.summary.droppedFrameRateVs60} workP95=${r.summary.workP95Ms} loaf=${r.summary.loafMaxMs} cpu=${r.summary.cpuMeanPercent}% heapDelta=${r.summary.heapDeltaMB}MB`);
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      result.meta.finishedAt = new Date().toISOString();
      await fs.writeFile(outPath, JSON.stringify(result, null, 1));
    }
    if (!args['skip-behavior']) {
      const bp = LIGHT_PROFILES[behaviorProfile];
      console.log(`[light-bench] ${variant} behavior profile=${behaviorProfile}`);
      result.behavior = await runBehavior({ browser, baseUrl, profile: bp, variant });
      console.log('[light-bench] behavior hiddenActiveOps=' + result.behavior.hiddenTab.active.ops + ' hiddenOps=' + result.behavior.hiddenTab.hidden.ops + ' offscreenOps=' + result.behavior.hiddenTab.offscreen.ops + ' transitionVtOps=' + result.behavior.transition.vtOps);
    }
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  result.meta.finishedAt = new Date().toISOString();
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(result, null, 1));
  console.log('[light-bench] wrote ' + outPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
