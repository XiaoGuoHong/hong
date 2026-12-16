import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PROFILES, NETWORK_PROFILES, resolveCases, resolveProfiles } from './cases.mjs';
import { summarizeSample } from './metrics.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startPreview(port) {
  const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
  const child = spawn(process.execPath, [astroBin, 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ROOT,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += String(d); });
  child.stderr.on('data', (d) => { log += String(d); });
  const baseUrl = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 20000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode != null) break;
    try {
      const res = await fetch(baseUrl + '/');
      if (res.ok) { ready = true; break; }
    } catch {}
    await sleep(150);
  }
  if (!ready) {
    child.kill('SIGTERM');
    throw new Error('Preview server did not start on ' + baseUrl + '\n' + log);
  }
  return {
    baseUrl,
    log,
    async stop() {
      try { child.kill('SIGTERM'); } catch {}
      await sleep(150);
      try { child.kill('SIGKILL'); } catch {}
    },
  };
}

function attachNetwork(cdp) {
  const reqs = new Map();
  let lastActivity = Date.now();
  const touch = () => { lastActivity = Date.now(); };

  cdp.on('Network.requestWillBeSent', (e) => {
    touch();
    if (/^(data|blob):/i.test(e.request.url)) return;
    const offset = e.wallTime != null ? e.wallTime * 1000 - e.timestamp * 1000 : 0;
    const prev = reqs.get(e.requestId);
    const r = prev || { id: e.requestId, offset };
    r.offset = offset;
    r.url = e.request.url;
    r.method = e.request.method;
    r.type = e.type;
    r.documentURL = e.documentURL;
    r.initiator = e.initiator ? {
      type: e.initiator.type,
      url: e.initiator.url,
      lineNumber: e.initiator.lineNumber,
      functionName: e.initiator.stack?.callFrames?.[0]?.functionName,
      callUrl: e.initiator.stack?.callFrames?.[0]?.url,
    } : null;
    r.startEpoch = e.wallTime != null ? e.wallTime * 1000 : offset + e.timestamp * 1000;
    r.startMono = e.timestamp * 1000;
    r.priority = e.request.initialPriority;
    const headers = e.request.headers || {};
    for (const k of Object.keys(headers)) {
      if (/^(purpose|sec-purpose|sec-fetch-dest|sec-fetch-mode)$/i.test(k)) {
        r.headers = r.headers || {};
        r.headers[k.toLowerCase()] = headers[k];
      }
    }
    if (prev && e.redirectResponse) {
      // keep recording final request; mark redirect chain
      r.redirected = true;
    }
    reqs.set(e.requestId, r);
  });

  cdp.on('Network.requestWillBeSentExtraInfo', (e) => {
    touch();
    const r = reqs.get(e.requestId);
    if (r && e.headers) {
      for (const k of Object.keys(e.headers)) {
        if (/^(purpose|sec-purpose)$/i.test(k)) {
          r.headers = r.headers || {};
          r.headers[k.toLowerCase()] = e.headers[k];
        }
      }
    }
  });

  cdp.on('Network.responseReceived', (e) => {
    touch();
    const r = reqs.get(e.requestId);
    if (!r) return;
    const resp = e.response;
    r.status = resp.status;
    r.statusText = resp.statusText;
    r.mimeType = resp.mimeType;
    r.fromDiskCache = Boolean(resp.fromDiskCache);
    r.fromPrefetchCache = Boolean(resp.fromPrefetchCache);
    r.fromServiceWorker = Boolean(resp.fromServiceWorker);
    r.protocol = resp.protocol;
    r.responseMono = e.timestamp * 1000;
    const timing = resp.timing;
    let headerDelta = e.timestamp * 1000 - r.startMono;
    if (timing && timing.requestTime != null && timing.receiveHeadersEnd != null) {
      const requestOffset = timing.requestTime * 1000 - r.startMono;
      headerDelta = requestOffset + timing.receiveHeadersEnd;
    }
    r.responseEpoch = r.startEpoch + Math.max(0, headerDelta);
    r.responseEncodedLength = resp.encodedDataLength;
    r.responseTiming = resp.timing ? {
      requestTime: resp.timing.requestTime ? resp.timing.requestTime * 1000 : null,
      sendStart: resp.timing.sendStart,
      receiveHeadersEnd: resp.timing.receiveHeadersEnd,
    } : null;
  });

  cdp.on('Network.requestServedFromCache', (e) => {
    touch();
    const r = reqs.get(e.requestId);
    if (r) r.servedFromCache = true;
  });

  cdp.on('Network.loadingFinished', (e) => {
    touch();
    const r = reqs.get(e.requestId);
    if (!r) return;
    r.finishMono = e.timestamp * 1000;
    const delta = r.finishMono - r.startMono;
    r.finishEpoch = r.startEpoch + (Number.isFinite(delta) && delta >= 0 ? delta : 0);
    r.encodedDataLength = e.encodedDataLength;
    r.done = true;
  });

  cdp.on('Network.loadingFailed', (e) => {
    touch();
    const r = reqs.get(e.requestId);
    if (!r) return;
    const failDelta = e.timestamp * 1000 - r.startMono;
    r.finishEpoch = r.startEpoch + (Number.isFinite(failDelta) && failDelta >= 0 ? failDelta : 0);
    r.failed = true;
    r.canceled = Boolean(e.canceled);
    r.errorText = e.errorText;
    r.done = true;
  });

  function inflight() {
    let n = 0;
    for (const r of reqs.values()) if (!r.done) n++;
    return n;
  }

  return {
    list() {
      return [...reqs.values()].map((r) => ({ ...r }));
    },
    inflight,
    lastActivity: () => lastActivity,
    async idle(quietMs = 400, timeoutMs = 10000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (inflight() === 0 && Date.now() - lastActivity >= quietMs) return true;
        await sleep(50);
      }
      return false;
    },
  };
}

async function waitFonts(page, timeoutMs = 15000) {
  let timer;
  try {
    await Promise.race([
      page.evaluate(() => document.fonts.ready.then(() => true)),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('fonts timeout')), timeoutMs); }),
    ]);
  } catch {}
  clearTimeout(timer);
}

async function waitForInitialReady(page, network) {
  await page.evaluate(() => document.readyState === 'complete' || new Promise((r) => window.addEventListener('load', r, { once: true })));
  await waitFonts(page, 20000);
  await network.idle(450, 10000);
  await page.waitForTimeout(350);
}

async function chooseTarget(page, spec) {
  async function find() {
    return await page.evaluate(({ href, prefer }) => {
      const target = new URL(href, location.href);
      const matches = [...document.querySelectorAll('a[href]')].filter((a) => {
        let u;
        try { u = new URL(a.href, location.href); } catch { return false; }
        if (u.origin !== location.origin || u.pathname !== target.pathname || u.search !== target.search) return false;
        if (a.hasAttribute('download')) return false;
        if (a.dataset && a.dataset.astroReload !== undefined) return false;
        const r = a.getBoundingClientRect();
        const cs = getComputedStyle(a);
        if (r.width < 2 || r.height < 2) return false;
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return false;
        if (a.closest('details:not([open])')) return false;
        if (a.closest('[hidden]')) return false;
        return true;
      });
      if (!matches.length) return null;
      let chosen = null;
      for (const sel of prefer || []) {
        const pref = matches.find((a) => a.matches(sel) || a.closest(sel));
        if (pref) { chosen = pref; break; }
      }
      if (!chosen) chosen = matches[0];
      document.querySelectorAll('[data-hong-perf-target]').forEach((el) => el.removeAttribute('data-hong-perf-target'));
      chosen.setAttribute('data-hong-perf-target', '1');
      const rect = chosen.getBoundingClientRect();
      return {
        text: (chosen.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
        html: chosen.outerHTML.slice(0, 240),
        href: chosen.href,
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
        viaNavFab: Boolean(chosen.closest('.nav-fab')),
      };
    }, { href: spec.href, prefer: spec.prefer || [] });
  }
  let found = await find();
  let openedFab = false;
  if (!found) {
    const fab = page.locator('details.nav-fab > summary');
    if (await fab.isVisible().catch(() => false)) {
      await fab.click();
      openedFab = true;
      await page.waitForTimeout(220);
      found = await find();
    }
  }
  if (!found) throw new Error('No visible link found for ' + spec.href + ' on ' + page.url());
  return { ...found, openedFab };
}

async function activateTarget(page, profile, hoverWaitMs = 0) {
  const loc = page.locator('[data-hong-perf-target="1"]');
  if (profile.hasTouch && profile.isMobile) {
    await loc.tap({ timeout: 15000 });
    return 'tap';
  }
  if (hoverWaitMs > 0) {
    await loc.hover({ timeout: 10000 });
    await page.waitForTimeout(hoverWaitMs);
    await loc.click({ timeout: 15000 });
    return 'hover-click';
  }
  await loc.click({ timeout: 15000 });
  return 'click';
}

async function waitDone(page, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const ok = await page.evaluate(() => Boolean(window.__hongPerf && window.__hongPerf.done && window.__hongPerf.done()));
      if (ok) return true;
    } catch {}
    await sleep(70);
  }
  return false;
}

async function postActionSettle(page, network) {
  await waitFonts(page, 12000);
  await network.idle(350, 6000);
  await page.waitForTimeout(450);
}

async function runSetup(page, network, profile, caseDef) {
  for (const step of caseDef.setup || []) {
    if (step.click) {
      await chooseTarget(page, { href: step.click, prefer: step.prefer || [] });
      await activateTarget(page, profile, 0);
      await waitDone(page, 20000);
      await waitFonts(page, 12000);
      await network.idle(300, 8000);
      await page.waitForTimeout(150);
    } else if (step.traverse) {
      await page.evaluate((t) => window.__hongPerf && window.__hongPerf.armTraverse(t), step.traverse || 'traverse');
      if (step.traverse === 'forward') await page.goForward({ timeout: 20000 }).catch(() => {});
      else await page.goBack({ timeout: 20000 }).catch(() => {});
      await waitDone(page, 20000);
      await waitFonts(page, 12000);
      await network.idle(300, 8000);
      await page.waitForTimeout(150);
    }
  }
  try {
    await page.evaluate(() => {
      if (window.__hongPerf && window.__hongPerf.rec) window.__hongPerf.getResult();
      document.querySelectorAll('[data-hong-perf-target]').forEach((el) => el.removeAttribute('data-hong-perf-target'));
    });
  } catch {}
  await network.idle(250, 6000);
  await page.waitForTimeout(250);
}

const TRACE_CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'toplevel',
  'blink.user_timing',
  'v8.execute',
  'loading',
].join(',');

async function startTrace(cdp) {
  const events = [];
  const onData = (e) => { for (const ev of e.value) events.push(ev); };
  cdp.on('Tracing.dataCollected', onData);
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  cdp.once('Tracing.tracingComplete', () => resolveDone());
  await cdp.send('Tracing.start', { categories: TRACE_CATEGORIES });
  return async () => {
    await cdp.send('Tracing.end');
    await done;
    cdp.off('Tracing.dataCollected', onData);
    return events;
  };
}

async function runSample({ browser, baseUrl, profile, caseDef, round, hoverMs = 0, trace = false, traceDir }) {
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
  await context.addInitScript({ path: path.join(__dirname, 'instrument.js') });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  const netConf = NETWORK_PROFILES[profile.network];
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: netConf.latency,
    downloadThroughput: netConf.downloadThroughput,
    uploadThroughput: netConf.uploadThroughput,
  });
  const network = attachNetwork(cdp);

  const startedAt = new Date().toISOString();
  let timedOut = false;
  let setupError = null;
  let traceFile = null;
  let stopTrace = null;
  let initial = null;
  let actionInfo = null;
  let raw = null;
  let finalUrl = null;
  let actionError = null;
  try {
    await page.goto(baseUrl + caseDef.start, { waitUntil: 'load', timeout: 60000 });
    await waitForInitialReady(page, network);
    initial = await page.evaluate(() => window.__hongPerf.initialSnapshot());
    initial.networkRequests = network.list();

    await runSetup(page, network, profile, caseDef);
    initial.afterSetupUrl = page.url();

    if (trace) stopTrace = await startTrace(cdp);

    if (caseDef.action === 'click') {
      actionInfo = await chooseTarget(page, { href: caseDef.href, prefer: caseDef.prefer });
      const mode = await activateTarget(page, profile, hoverMs);
      actionInfo.mode = mode;
      actionInfo.hoverMs = hoverMs;
    } else if (caseDef.action === 'traverse') {
      await page.evaluate((t) => window.__hongPerf.armTraverse(t), caseDef.traverse);
      const p = caseDef.traverse === 'forward' ? page.goForward({ timeout: 20000 }) : page.goBack({ timeout: 20000 });
      await p.catch(() => {});
      actionInfo = { mode: 'traverse-' + caseDef.traverse };
    }

    const ok = await waitDone(page, 20000);
    if (!ok) timedOut = true;
    await postActionSettle(page, network);
    raw = await page.evaluate(() => window.__hongPerf.getResult());
    finalUrl = page.url();
    raw.finalUrl = finalUrl;
    raw.networkRequests = network.list();
    raw.initialRequests = initial.networkRequests;
  } catch (err) {
    setupError = String(err && err.stack ? err.stack : err);
    try {
      if (!raw) raw = await page.evaluate(() => window.__hongPerf.getResult());
    } catch {}
    try { finalUrl = page.url(); } catch {}
  } finally {
    if (stopTrace) {
      try {
        const events = await stopTrace();
        await fs.mkdir(traceDir, { recursive: true });
        traceFile = path.join(traceDir, `${profile.id}-${caseDef.id}-r${round}.json.gz`);
        fsSync.writeFileSync(traceFile, zlib.gzipSync(JSON.stringify({ traceEvents: events })));
      } catch (e) {
        traceFile = null;
      }
    }
    await context.close().catch(() => {});
  }

  const sample = {
    profile: profile.id,
    caseId: caseDef.id,
    round,
    startedAt,
    completedAt: new Date().toISOString(),
    hoverMs,
    timedOut,
    setupError,
    actionError,
    pageErrors,
    consoleErrors,
    actionInfo,
    finalUrl,
    expectedPath: caseDef.expectPath,
    traceFile: traceFile ? path.relative(ROOT, traceFile) : null,
    initial,
    raw,
  };
  sample.summary = summarizeSample(sample);
  return sample;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const runName = args.run || 'run';
  const outPath = path.resolve(ROOT, args.out || `perf-results/${runName}.json`);
  const rounds = Number(args.rounds || 3);
  const concurrency = Math.max(1, Number(args.concurrency || 2));
  const port = Number(args.port || 4399);
  const hoverMs = Number(args.hover || 0);
  const cases = resolveCases(args.cases || 'all');
  const profiles = resolveProfiles(args.profiles || 'all');
  const traceSet = new Set(String(args.trace || '').split(',').map((s) => s.trim()).filter(Boolean));
  const traceDir = path.resolve(ROOT, args.traceDir || 'perf-results/traces');

  let preview = null;
  let baseUrl = args['base-url'];
  if (!baseUrl) {
    preview = await startPreview(port);
    baseUrl = preview.baseUrl;
  }

  const browser = await chromium.launch({ headless: true });
  const browserVersion = browser.version();

  const queue = [];
  for (const profile of profiles) {
    for (const caseDef of cases) {
      for (let round = 1; round <= rounds; round++) {
        queue.push({ profile, caseDef, round });
      }
    }
  }

  const samples = [];
  const meta = {
    run: runName,
    label: args.label || runName,
    startedAt: new Date().toISOString(),
    baseUrl,
    browserVersion,
    nodeVersion: process.version,
    platform: process.platform + ' ' + process.arch,
    rounds,
    concurrency,
    hoverMs,
    profiles: profiles.map((p) => ({ id: p.id, viewport: p.viewport, dpr: p.deviceScaleFactor, mobile: p.isMobile, hasTouch: p.hasTouch, cpu: p.cpu, network: p.network, networkParams: NETWORK_PROFILES[p.network] })),
    cases: cases.map((c) => ({ id: c.id, start: c.start, action: c.action, href: c.href, traverse: c.traverse, expectPath: c.expectPath })),
    env: {
      perfOutDir: process.env.PERF_OUT_DIR || null,
      variant: process.env.PERF_VARIANT || null,
      publicPerfVariant: process.env.PUBLIC_PERF_VARIANT || null,
    },
    previewHeaders: null,
  };
  try {
    const res = await fetch(baseUrl + '/');
    meta.previewHeaders = Object.fromEntries(res.headers.entries());
    const resAsset = await fetch(baseUrl + '/favicon.svg');
    meta.previewAssetHeaders = Object.fromEntries(resAsset.headers.entries());
  } catch {}
  await fs.mkdir(path.dirname(outPath), { recursive: true });

  let next = 0;
  let completed = 0;
  const total = queue.length;
  console.log(`[measure] run=${runName} baseUrl=${baseUrl} samples=${total} concurrency=${concurrency} browser=${browserVersion}`);

  async function worker(workerId) {
    while (true) {
      const idx = next++;
      if (idx >= queue.length) break;
      const { profile, caseDef, round } = queue[idx];
      const key = `${profile.id}:${caseDef.id}:${round}`;
      const trace = traceSet.has(key) || traceSet.has(profile.id + ':' + caseDef.id) || traceSet.has(caseDef.id);
      const t0 = Date.now();
      let sample;
      try {
        sample = await runSample({ browser, baseUrl, profile, caseDef, round, hoverMs, trace, traceDir });
      } catch (err) {
        sample = {
          profile: profile.id,
          caseId: caseDef.id,
          round,
          startedAt: new Date().toISOString(),
          fatalError: String(err && err.stack ? err.stack : err),
        };
      }
      samples.push(sample);
      completed++;
      console.log(`[measure] ${completed}/${total} w${workerId} ${key} ${Date.now() - t0}ms reveal=${sample.summary?.firstContentRevealMs ?? '-'} maxGap=${sample.summary?.maxFrameGapMs ?? '-'} cls=${sample.summary?.layoutShiftSum ?? '-'} err=${sample.setupError ? 'yes' : sample.timedOut ? 'timeout' : 'no'}`);
      samples.sort((a, b) => {
        const pa = profiles.findIndex((p) => p.id === a.profile);
        const pb = profiles.findIndex((p) => p.id === b.profile);
        if (pa !== pb) return pa - pb;
        const ca = cases.findIndex((c) => c.id === a.caseId);
        const cb = cases.findIndex((c) => c.id === b.caseId);
        if (ca !== cb) return ca - cb;
        return a.round - b.round;
      });
      await fs.writeFile(outPath, JSON.stringify({ meta: { ...meta, completed, total }, samples }, null, 1));
    }
  }

  try {
    await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i + 1)));
    meta.finishedAt = new Date().toISOString();
    await fs.writeFile(outPath, JSON.stringify({ meta: { ...meta, completed, total }, samples }, null, 1));
    console.log('[measure] wrote ' + outPath);
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
