import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROFILES, NETWORK_PROFILES } from './cases.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
    else out[key] = true;
  }
  return out;
}

async function startPreview(port, outDir) {
  const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' };
  if (outDir) env.PERF_OUT_DIR = outDir;
  const child = spawn(process.execPath, [astroBin, 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += String(d); });
  child.stderr.on('data', (d) => { log += String(d); });
  const baseUrl = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (child.exitCode != null) break;
    try { const res = await fetch(baseUrl + '/'); if (res.ok) break; } catch {}
    await sleep(150);
  }
  return {
    baseUrl,
    stop: async () => { try { child.kill('SIGTERM'); } catch {} await sleep(150); try { child.kill('SIGKILL'); } catch {} },
  };
}

function initScript() {
  if (window.__fx) return;
  const state = {
    frames: [], shifts: [], loaf: [], canvas: [],
    rec: null, refs: null, observations: [],
  };
  window.__fx = state;
  const now = () => performance.now();
  const rect = (r) => ({ x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) });

  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        state.shifts.push({
          t: now(), value: e.value, hadRecentInput: e.hadRecentInput,
          sources: (e.sources || []).map((s) => ({
            tag: s.node ? (s.node.className && typeof s.node.className === 'string' ? s.node.tagName + '.' + s.node.className.split(/\s+/).slice(0, 2).join('.') : s.node.tagName) : '?',
            prev: s.previousRect ? rect(s.previousRect) : null,
            cur: s.currentRect ? rect(s.currentRect) : null,
          })),
        });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        state.loaf.push({
          t: now(), dur: e.duration, blocking: e.blockingDuration,
          scripts: (e.scripts || []).map((s) => ({
            invoker: s.invoker, dur: s.duration, fn: s.sourceFunctionName, url: (s.sourceURL || '').split('/').pop(),
          })),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {}

  let canvasTouched = false;
  const proto = CanvasRenderingContext2D.prototype;
  const origPut = proto.putImageData;
  proto.putImageData = function (...args) {
    canvasTouched = true;
    const t0 = now();
    const res = origPut.apply(this, args);
    state.canvas.push({ t: t0, dur: +(now() - t0).toFixed(2), kind: 'putImageData' });
    return res;
  };
  const origClear = proto.clearRect;
  proto.clearRect = function (...args) {
    canvasTouched = true;
    return origClear.apply(this, args);
  };
  const origFillText = proto.fillText;
  proto.fillText = function (...args) {
    canvasTouched = true;
    return origFillText.apply(this, args);
  };
  const origDrawImage = proto.drawImage;
  proto.drawImage = function (...args) {
    canvasTouched = true;
    return origDrawImage.apply(this, args);
  };

  const origRAF = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => origRAF((ts) => {
    canvasTouched = false;
    const t0 = now();
    cb(ts);
    const dur = now() - t0;
    if (canvasTouched) state.canvas.push({ t: t0, dur: +dur.toFixed(2), kind: 'raf-canvas' });
  });

  const OrigRO = window.ResizeObserver;
  window.ResizeObserver = class extends OrigRO {
    constructor(cb) {
      super((entries, obs) => {
        canvasTouched = false;
        const t0 = now();
        cb(entries, obs);
        const dur = now() - t0;
        state.canvas.push({ t: t0, dur: +dur.toFixed(2), kind: canvasTouched ? 'resize-canvas' : 'resize' });
      });
    }
  };

  function pseudoOp(name) {
    try {
      const cs = getComputedStyle(document.documentElement, name);
      const v = parseFloat(cs.opacity);
      return Number.isFinite(v) ? +v.toFixed(3) : null;
    } catch { return null; }
  }

  function sample(rec) {
    const paper = document.querySelector('.sheet');
    const pad = document.querySelector('.book-pad');
    const content = document.querySelector('.page-content') || document.querySelector('#main');
    let vt = false;
    try { vt = document.documentElement.matches(':active-view-transition'); } catch {}
    const tab = document.querySelector('.book-tabs a[aria-current="page"]');
    return {
      t: +(now() - rec.t0).toFixed(2),
      path: location.pathname,
      vt,
      paper: paper ? rect(paper.getBoundingClientRect()) : null,
      pad: pad ? rect(pad.getBoundingClientRect()) : null,
      content: content ? rect(content.getBoundingClientRect()) : null,
      newOp: vt ? pseudoOp('::view-transition-new(content)') : null,
      oldOp: vt ? pseudoOp('::view-transition-old(content)') : null,
      rootNewOp: vt ? pseudoOp('::view-transition-new(root)') : null,
      deskW: document.querySelector('.desk-art')?.width ?? null,
      paperArtW: document.querySelector('.paper-art')?.width ?? null,
      activeTab: tab ? tab.textContent.trim() : null,
    };
  }

  function loop() {
    const rec = state.rec;
    if (rec && rec.running) {
      rec.frames.push(sample(rec));
    }
    origRAF(loop);
  }
  origRAF(loop);

  state.captureRefs = () => {
    state.refs = {
      header: document.querySelector('.topbar'),
      desk: document.querySelector('.desk-art'),
      pad: document.querySelector('.book-pad'),
      binding: document.querySelector('.binding'),
      sheet: document.querySelector('.sheet'),
      tabs: document.querySelector('.book-tabs'),
      paperArt: document.querySelector('.paper-art'),
    };
  };

  document.addEventListener('click', () => {
    if (state.rec) {
      state.rec.clickT = now();
      state.rec.clickWall = Date.now();
    }
  }, true);
  state.begin = (id) => {
    state.rec = { id, t0: now(), clickWall: Date.now(), running: true, frames: [] };
  };
  state.markClick = () => {
    if (state.rec) { state.rec.clickT = now(); state.rec.clickWall = Date.now(); }
  };
  state.end = () => {
    if (!state.rec) return null;
    state.rec.running = false;
    const rec = state.rec;
    state.rec = null;
    const refs = state.refs || {};
    const identity = {
      header: !!refs.header && document.querySelector('.topbar') === refs.header,
      desk: !!refs.desk && document.querySelector('.desk-art') === refs.desk,
      pad: !!refs.pad && document.querySelector('.book-pad') === refs.pad,
      binding: !!refs.binding && document.querySelector('.binding') === refs.binding,
      sheet: !!refs.sheet && document.querySelector('.sheet') === refs.sheet,
      tabs: !!refs.tabs && document.querySelector('.book-tabs') === refs.tabs,
      paperArt: !!refs.paperArt && document.querySelector('.paper-art') === refs.paperArt,
    };
    const out = {
      id: rec.id, start: rec.t0, click: rec.clickT ?? rec.t0, end: now(), clickWall: rec.clickWall,
      frames: rec.frames, identity,
    };
    state.frames.push(...rec.frames.map((f) => ({ ...f, id: rec.id, frameT: rec.t0 + f.t })));
    state.observations.push(out);
    return out;
  };
  state.frames = [];
  state.capture = () => {
    const refs = state.refs || {};
    return {
      header: !!refs.header && document.querySelector('.topbar') === refs.header,
      desk: !!refs.desk && document.querySelector('.desk-art') === refs.desk,
      pad: !!refs.pad && document.querySelector('.book-pad') === refs.pad,
      binding: !!refs.binding && document.querySelector('.binding') === refs.binding,
      sheet: !!refs.sheet && document.querySelector('.sheet') === refs.sheet,
      tabs: !!refs.tabs && document.querySelector('.book-tabs') === refs.tabs,
      paperArt: !!refs.paperArt && document.querySelector('.paper-art') === refs.paperArt,
    };
  };
}

async function waitSettle(page, ms = 750, maxMs = 8000) {
  const start = Date.now();
  let sawVt = false;
  while (Date.now() - start < maxMs) {
    try {
      const active = await page.evaluate(() => {
        try { return document.documentElement.matches(':active-view-transition'); } catch { return false; }
      });
      if (active) sawVt = true;
      if (!active) break;
    } catch {}
    await sleep(50);
  }
  await page.waitForLoadState('load').catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(ms);
  return sawVt;
}

async function clickNav(page, profile, href, label) {
  if (profile.isMobile) {
    const fab = page.locator('details.nav-fab > summary');
    if (await fab.isVisible().catch(() => false)) {
      await fab.tap();
      await page.waitForTimeout(200);
    }
    const link = page.locator('.nav-fab__menu a[href="' + href + '"]');
    await page.evaluate(() => window.__fx.markClick());
    await link.tap();
    return;
  }
  const link = page.locator('.topbar__nav a[href="' + href + '"]').first();
  await page.evaluate(() => window.__fx.markClick());
  await link.click();
}

function summarizeTransition(tr, profileId) {
  const frames = tr.frames || [];
  const start = tr.start;
  const end = tr.end;
  const click = tr.click;
  const win = frames.filter((f) => f.t >= 0);
  const intervals = [];
  for (let i = 1; i < win.length; i++) intervals.push(win[i].t - win[i - 1].t);
  const sorted = [...intervals].sort((a, b) => a - b);
  const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)] : null;
  const rectSeries = (key, prop) => win.map((f) => f[key] && f[key][prop]).filter((v) => typeof v === 'number');
  const range = (arr) => (arr.length ? +(Math.max(...arr) - Math.min(...arr)).toFixed(2) : 0);
  const paperW = rectSeries('paper', 'w');
  const paperH = rectSeries('paper', 'h');
  const paperX = rectSeries('paper', 'x');
  const paperY = rectSeries('paper', 'y');
  const contentW = rectSeries('content', 'w');
  const contentH = rectSeries('content', 'h');
  const contentX = rectSeries('content', 'x');
  const paperDims = [...new Set(paperW.map((w, i) => w.toFixed(1) + 'x' + paperH[i].toFixed(1)))];
  const contentDims = [...new Set(contentW.map((w, i) => w.toFixed(1) + 'x' + contentH[i].toFixed(1)))];
  const pathFrames = [];
  let lastPath = null;
  for (const f of win) {
    if (f.path !== lastPath) { pathFrames.push({ t: f.t, path: f.path }); lastPath = f.path; }
  }
  const clickRel = click - start;
  const vtFrames = win.filter((f) => f.vt);
  const lastVt = vtFrames.length ? vtFrames[vtFrames.length - 1].t : clickRel;
  const transFrames = win.filter((f) => f.t >= clickRel - 50 && f.t <= lastVt + 120);
  const transIntervals = [];
  for (let i = 1; i < transFrames.length; i++) transIntervals.push(transFrames[i].t - transFrames[i - 1].t);
  const transSorted = [...transIntervals].sort((a, b) => a - b);
  const transP95 = transSorted.length ? transSorted[Math.min(transSorted.length - 1, Math.ceil(0.95 * transSorted.length) - 1)] : null;
  return {
    clickRel: +clickRel.toFixed(1), vtEndRel: +lastVt.toFixed(1),
    transition: {
      frames: transFrames.length,
      meanInterval: transIntervals.length ? +(transIntervals.reduce((a, b) => a + b, 0) / transIntervals.length).toFixed(2) : null,
      p95Interval: transP95 != null ? +transP95.toFixed(2) : null,
      maxGap: transIntervals.length ? +Math.max(...transIntervals).toFixed(2) : null,
      long50: transIntervals.filter((v) => v > 50).length,
    }, profileId, id: tr.id, pathFrames, frameCount: win.length, meanInterval: intervals.length ? +(intervals.reduce((a, b) => a + b, 0) / intervals.length).toFixed(2) : null, p95Interval: p95 != null ? +p95.toFixed(2) : null, maxFrameGap: intervals.length ? +Math.max(...intervals).toFixed(2) : null, longFrames50: intervals.filter((v) => v > 50).length, longFrames100: intervals.filter((v) => v > 100).length, paperRangePx: { x: range(paperX), y: range(paperY), w: range(paperW), h: range(paperH) }, paperDims, contentDims, contentRangePx: { x: range(contentX), w: range(contentW), h: range(contentH) }, vtFrameCount: vtFrames.length, identity: tr.identity, clickToEndMs: +(end - click).toFixed(1) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outPath = path.resolve(ROOT, args.out || 'perf-results/flicker.json');
  const shotsDir = path.resolve(ROOT, args['shots-dir'] || path.join(path.dirname(outPath), 'flicker-shots'));
  const profileIds = String(args.profiles || 'desktop-slow,mobile-slow').split(',').map((s) => s.trim());
  const profiles = profileIds.map((id) => PROFILES[id]).filter(Boolean);
  const saveShots = !args['no-shots'];
  const port = Number(args.port || 4711);
  let preview = null;
  let baseUrl = args['base-url'];
  if (!baseUrl) {
    preview = await startPreview(port, args['out-dir']);
    baseUrl = preview.baseUrl;
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  if (saveShots) await fs.mkdir(shotsDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const report = { baseUrl, profiles: {} };
  const pairs = [
    { id: 'blog-archive', from: '/blog', to: '/archive', href: '/archive' },
    { id: 'archive-tags', from: '/archive', to: '/tags', href: '/tags' },
    { id: 'tags-blog', from: '/tags', to: '/blog', href: '/blog' },
  ];
  try {
    for (const profile of profiles) {
      const context = await browser.newContext({
        viewport: profile.viewport, deviceScaleFactor: profile.deviceScaleFactor,
        isMobile: profile.isMobile, hasTouch: profile.hasTouch, locale: 'zh-CN', colorScheme: 'light',
      });
      await context.addInitScript(initScript);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const client = await context.newCDPSession(page);
      await client.send('Network.enable');
      const net = NETWORK_PROFILES[profile.network] || NETWORK_PROFILES.none;
      await client.send('Network.emulateNetworkConditions', {
        offline: false, latency: net.latency, downloadThroughput: net.downloadThroughput, uploadThroughput: net.uploadThroughput,
      });
      await client.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });

      const profileReport = { profile: profile.id, transitions: [], errors };
      await page.goto(baseUrl + '/blog', { waitUntil: 'load', timeout: 30000 });
      await page.evaluate(() => document.fonts.ready).catch(() => {});
      await page.waitForTimeout(450);
      await page.evaluate(() => { window.__fx.frames.length = 0; });

      for (const pair of pairs) {
        await page.goto(baseUrl + pair.from, { waitUntil: 'load', timeout: 30000 });
        await page.evaluate(() => document.fonts.ready).catch(() => {});
        await page.waitForTimeout(500);
        await page.evaluate(() => window.__fx.captureRefs());
        await page.evaluate((id) => window.__fx.begin(id), pair.id);
        const shots = [];
        let shotIndex = 0;
        let clickWall = Date.now();
        const onFrame = async (ev) => {
          const meta = ev.metadata || {};
          const wall = meta.timestamp ? meta.timestamp * 1000 : Date.now();
          if (saveShots && wall >= clickWall - 80 && wall <= clickWall + 2400 && shotIndex < 90) {
            const file = profile.id + '-' + pair.id + '-f' + String(shotIndex).padStart(3, '0') + '.jpg';
            await fs.writeFile(path.join(shotsDir, file), Buffer.from(ev.data, 'base64')).catch(() => {});
            shots.push({ file, wall, rel: +(wall - clickWall).toFixed(1) });
            shotIndex++;
          }
          try { await client.send('Page.screencastFrameAck', { sessionId: ev.sessionId }); } catch {}
        };
        if (saveShots) {
          client.on('Page.screencastFrame', onFrame);
          await client.send('Page.startScreencast', { format: 'jpeg', quality: 62, maxWidth: 720, maxHeight: 720, everyNthFrame: 1 });
        }
        clickWall = await page.evaluate(() => Date.now());
        await clickNav(page, profile, pair.href, pair.to);
        await page.waitForURL((u) => u.pathname === pair.to, { timeout: 15000 }).catch(() => {});
        await waitSettle(page, 900);
        if (saveShots) {
          await client.send('Page.stopScreencast').catch(() => {});
          await sleep(120);
          client.off('Page.screencastFrame', onFrame);
        }
        const raw = await page.evaluate(() => {
          const obs = window.__fx.end();
          return {
            obs,
            shifts: window.__fx.shifts.slice(),
            loaf: window.__fx.loaf.slice(),
            canvas: window.__fx.canvas.slice(),
            frames: window.__fx.frames.slice(),
          };
        });
        const start = raw.obs.start;
        const end = raw.obs.end;
        const inWin = (t) => t >= start - 10 && t <= end + 20;
        const shifts = raw.shifts.filter((s) => s.t >= start - 30 && s.t <= end + 100);
        const loaf = raw.loaf.filter((l) => l.t + l.dur >= start - 10 && l.t <= end + 100);
        const canvas = raw.canvas.filter((c) => c.t >= start - 10 && c.t <= end + 60);
        const tr = {
          id: pair.id, from: pair.from, to: pair.to, start, click: raw.obs.click, end,
          clickWall: raw.obs.clickWall, frames: raw.obs.frames, identity: raw.obs.identity,
          shifts, loaf, canvas: canvas.map((c) => ({ ...c, t: +(c.t - start).toFixed(1) })),
          shots: shots.map((s) => ({ ...s, rel: +(s.wall - raw.obs.clickWall).toFixed(1) })),
        };
        const summary = summarizeTransition(tr, profile.id);
        const vtNew = tr.frames.filter((f) => f.vt && f.newOp != null).map((f) => f.newOp);
        const vtOld = tr.frames.filter((f) => f.vt && f.oldOp != null).map((f) => f.oldOp);
        summary.opacityTrace = { newMin: vtNew.length ? Math.min(...vtNew) : null, newMax: vtNew.length ? Math.max(...vtNew) : null, oldMin: vtOld.length ? Math.min(...vtOld) : null, oldMax: vtOld.length ? Math.max(...vtOld) : null, samples: tr.frames.filter((f) => f.vt).map((f) => ({ t: f.t, newOp: f.newOp, oldOp: f.oldOp, path: f.path })) };
        summary.layoutShift = { count: tr.shifts.length, sum: +tr.shifts.reduce((a, s) => a + s.value, 0).toFixed(4), cls: +tr.shifts.filter((s) => !s.hadRecentInput).reduce((a, s) => a + s.value, 0).toFixed(4), entries: tr.shifts };
        summary.loaf = { count: tr.loaf.length, maxMs: tr.loaf.length ? +Math.max(...tr.loaf.map((l) => l.dur)).toFixed(1) : 0, maxBlockingMs: tr.loaf.length ? +Math.max(...tr.loaf.map((l) => l.blocking || 0)).toFixed(1) : 0, totalMs: +tr.loaf.reduce((a, l) => a + l.dur, 0).toFixed(1), entries: tr.loaf.map((l) => ({ t: +(l.t - start).toFixed(1), dur: +l.dur.toFixed(1), blocking: +(l.blocking || 0).toFixed(1), top: (l.scripts || []).sort((a, b) => b.dur - a.dur).slice(0, 2) })) };
        summary.canvas = { count: tr.canvas.length, totalMs: +tr.canvas.reduce((a, c) => a + c.dur, 0).toFixed(1), maxMs: tr.canvas.length ? +Math.max(...tr.canvas.map((c) => c.dur)).toFixed(1) : 0, idleMaxMs: 0, entries: tr.canvas };
        const clickRel = summary.clickRel;
        const vtEndRel = summary.vtEndRel;
        const canvasVt = tr.canvas.filter((c) => c.t >= clickRel - 5 && c.t <= vtEndRel + 60);
        summary.canvasVt = { count: canvasVt.length, totalMs: +canvasVt.reduce((a, c) => a + c.dur, 0).toFixed(1), maxMs: canvasVt.length ? +Math.max(...canvasVt.map((c) => c.dur)).toFixed(1) : 0, entries: canvasVt };
        const canvasAfter = tr.canvas.filter((c) => c.t > vtEndRel + 60);
        summary.canvasAfter = { count: canvasAfter.length, totalMs: +canvasAfter.reduce((a, c) => a + c.dur, 0).toFixed(1) };
        const frameAtSettle = tr.frames[tr.frames.length - 1];
        summary.settled = frameAtSettle ? { path: frameAtSettle.path, paper: frameAtSettle.paper, content: frameAtSettle.content } : null;
        profileReport.transitions.push({ ...tr, summary, shotsSaved: tr.shots.length });
      }
      // reduce data: drop full frames? keep frames, they're useful
      report.profiles[profile.id] = profileReport;
      await context.close();
    }
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log('[flicker] wrote ' + outPath);
  for (const [pid, p] of Object.entries(report.profiles)) {
    for (const tr of p.transitions) {
      const s = tr.summary;
      console.log(pid.padEnd(13), tr.id.padEnd(13), 'vtFrames=' + s.transition.frames, 'p95=' + s.transition.p95Interval + 'ms', 'maxGap=' + s.transition.maxGap + 'ms', 'long50=' + s.transition.long50,
        'dims=' + s.paperDims.join('|'), 'content=' + s.contentDims.join('|'),
        'LS=' + s.layoutShift.sum, 'LoAF=' + s.loaf.maxMs, 'canvasVt=' + s.canvasVt.totalMs + 'ms/' + s.canvasVt.count,
        'canvasAfter=' + s.canvasAfter.totalMs + 'ms/' + s.canvasAfter.count,
        'persist=' + Object.entries(s.identity).filter(([, v]) => v).length + '/7');
    }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });