import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2); const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; } else out[key] = true;
  }
  return out;
}
async function startPreview(port) {
  const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
  const child = spawn(process.execPath, [astroBin, 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], { cwd: ROOT, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const baseUrl = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) { try { const res = await fetch(baseUrl + '/'); if (res.ok) break; } catch {} await sleep(150); }
  return { baseUrl, stop: async () => { try { child.kill('SIGTERM'); } catch {} await sleep(120); try { child.kill('SIGKILL'); } catch {} } };
}
function installProbe() {
  window.__cp = { active: false, frames: [], work: [], loaf: [], start: 0, end: 0, done: false };
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => origRaf((ts) => {
    const t0 = performance.now();
    try { cb(ts); } finally { const d = performance.now() - t0; if (window.__cp.active && d > 0.1) window.__cp.work.push(+d.toFixed(2)); }
  });
  const loop = (ts) => { if (window.__cp.active) window.__cp.frames.push(ts); origRaf(loop); };
  origRaf(loop);
  try { new PerformanceObserver((list) => { for (const e of list.getEntries()) if (window.__cp.active) window.__cp.loaf.push({ dur: +e.duration.toFixed(1), blocking: +(e.blockingDuration || 0).toFixed(1) }); }).observe({ type: 'long-animation-frame', buffered: false }); } catch {}
  window.__cp.beginRec = () => { const c = window.__cp; c.active = true; c.frames = []; c.work = []; c.loaf = []; c.start = performance.now(); c.end = 0; c.done = false; };
  window.__cp.stopRec = () => { const c = window.__cp; c.active = false; c.end = performance.now(); return { frames: c.frames, work: c.work, loaf: c.loaf, start: c.start, end: c.end }; };
  document.addEventListener('hong:flip-start', () => { const c = window.__cp; c.flipStart = performance.now(); c.flipFrames = []; c.flipWork = []; c.flipLoaf = []; c.flipActive = true; c.done = false; }, true);
  document.addEventListener('hong:flip-complete', (e) => { const c = window.__cp; c.flipActive = false; c.flipEnd = performance.now(); c.done = true; c.detail = e.detail; }, true);
  // separate loop for flip phase capture
  const loop2 = (ts) => { const c = window.__cp; if (c.flipActive) { c.flipFrames.push(ts); } origRaf(loop2); };
  origRaf(loop2);
  const origWrap = window.requestAnimationFrame;
  // work during flip is already captured when __cp.active; add flipWork capture via wrapper replacement not needed for drag; enable active during flip capture manually by begin before release.
}
function pct(arr, q) { if (!arr || !arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((q / 100) * s.length) - 1))]; }
function stats(raw, startKey = 'start', endKey = 'end') {
  const frames = raw.frames || [];
  const iv = [];
  for (let i = 1; i < frames.length; i++) iv.push(frames[i] - frames[i - 1]);
  const work = raw.work || [];
  const loaf = raw.loaf || [];
  return {
    frames: frames.length,
    durationMs: raw.end ? +(raw.end - raw.start).toFixed(1) : null,
    meanInterval: iv.length ? +(iv.reduce((a, b) => a + b, 0) / iv.length).toFixed(2) : null,
    p95Interval: iv.length ? +pct(iv, 95).toFixed(2) : null,
    maxInterval: iv.length ? +Math.max(...iv).toFixed(2) : null,
    slowFrames33: iv.filter((v) => v > 25).length,
    workP95: work.length ? +pct(work, 95).toFixed(2) : 0,
    workMax: work.length ? +Math.max(...work).toFixed(2) : 0,
    loafCount: loaf.length,
    loafMax: loaf.length ? Math.max(...loaf.map((l) => l.dur)) : 0,
  };
}
async function runPerf(browser, baseUrl, kind) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(baseUrl + '/blog/example?curl=' + kind, { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  await page.evaluate(installProbe);
  const zone = await page.locator('.turn-zone--next').boundingBox();
  const zx = zone.x + zone.width / 2, zy = zone.y + zone.height / 2;
  // preview recording
  await page.evaluate(() => window.__cp.beginRec());
  await page.mouse.move(zx, zy);
  await page.waitForTimeout(430);
  const preview = await page.evaluate(() => { const c = window.__cp; const r = window.__cp.stopRec(); return { ...r, state: window.__hongTurnState?.() || null, layerCls: document.querySelector('.flip-layer')?.firstElementChild?.className || '' }; });
  const previewStats = { ...stats(preview), state: preview.state, layerCls: preview.layerCls };
  // leave to reset
  await page.mouse.move(60, 60);
  await page.waitForTimeout(650);
  // drag recording (same trajectory)
  const sheet = await page.locator('.sheet').boundingBox();
  const sx = sheet.x + sheet.width * 0.58, sy = sheet.y + sheet.height * 0.58;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.evaluate(() => window.__cp.beginRec());
  const marks = {};
  for (let i = 1; i <= 14; i++) {
    await page.mouse.move(sx - i * 15, sy);
    await page.waitForTimeout(18);
    if (i === 5) marks.p25 = await page.evaluate(() => +(window.__hongTurnState?.().progress ?? 0).toFixed(3));
    if (i === 10) marks.p50 = await page.evaluate(() => +(window.__hongTurnState?.().progress ?? 0).toFixed(3));
  }
  const drag = await page.evaluate(() => window.__cp.stopRec());
  const dragStats = { ...stats(drag), progressAtMarks: marks };
  // release -> flip completion captured via flip events (also start active for work/loaf)
  await page.evaluate(() => { const c = window.__cp; c.active = true; c.flipFrames = []; c.flipActive = false; c.done = false; });
  await page.mouse.up();
  await page.waitForFunction(() => window.__cp.done, null, { timeout: 2500 }).catch(() => {});
  await page.waitForTimeout(80);
  const flipRaw = await page.evaluate(() => { const c = window.__cp; c.active = false; return { frames: c.flipFrames || [], work: c.work || [], loaf: c.loaf || [], start: c.flipStart || 0, end: c.flipEnd || 0, detail: c.detail || null, indicator: document.querySelector('.page-indicator')?.textContent, cur: document.querySelector('.page.is-current')?.dataset.pageIndex, fallback: window.__hongCurlFallback || null }; });
  const flipStats = { ...stats(flipRaw), detail: flipRaw.detail, indicator: flipRaw.indicator, cur: flipRaw.cur, fallback: flipRaw.fallback };
  const dom = await page.evaluate(() => ({ layerNodes: document.querySelectorAll('.flip-layer *').length, gl: !!document.querySelector('.curl-gl'), css: !!document.querySelector('.curl-css') }));
  await page.close();
  return { preview: previewStats, drag: dragStats, flip: flipStats, dom, errors };
}
async function runVisual(browser, baseUrl, kind, shotsDir) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(baseUrl + '/blog/example?curl=' + kind, { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const zone = await page.locator('.turn-zone--next').boundingBox();
  const zx = zone.x + zone.width / 2, zy = zone.y + zone.height / 2;
  await page.mouse.move(zx, zy);
  await page.waitForTimeout(380);
  const hoverState = await page.evaluate(() => ({ progress: +(window.__hongTurnState?.().progress ?? 0).toFixed(3), curl: window.__hongTurnState?.().curlKind }));
  await page.screenshot({ path: path.join(shotsDir, kind + '-hover.jpg'), type: 'jpeg', quality: 78 });
  await page.mouse.move(60, 60);
  await page.waitForTimeout(600);
  const sheet = await page.locator('.sheet').boundingBox();
  const sx = sheet.x + sheet.width * 0.58, sy = sheet.y + sheet.height * 0.58;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  let mid = null, deep = null;
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(sx - i * 15, sy);
    await page.waitForTimeout(22);
    if (i === 5) { mid = await page.evaluate(() => +(window.__hongTurnState?.().progress ?? 0).toFixed(3)); await page.waitForTimeout(60); await page.screenshot({ path: path.join(shotsDir, kind + '-drag-25.jpg'), type: 'jpeg', quality: 78 }); }
    if (i === 10) { deep = await page.evaluate(() => +(window.__hongTurnState?.().progress ?? 0).toFixed(3)); await page.waitForTimeout(60); await page.screenshot({ path: path.join(shotsDir, kind + '-drag-50.jpg'), type: 'jpeg', quality: 78 }); }
  }
  // cancel by slow reverse? just release, state may finish; reload not needed
  await page.mouse.up();
  await page.close();
  return { hoverState, progressAt25: mid, progressAt50: deep };
}
async function codeComplexity() {
  const src = await fs.readFile(path.join(ROOT, 'src/scripts/curl.ts'), 'utf8');
  const css = await fs.readFile(path.join(ROOT, 'src/styles/notebook.css'), 'utf8');
  const countLines = (text) => text.split('\n').length;
  const cssClass = (name, nextName) => {
    const a = src.indexOf('export class ' + name);
    const b = nextName ? src.indexOf('export class ' + nextName, a + 1) : src.indexOf('export function createCurlRenderer');
    return countLines(src.slice(a, b > a ? b : undefined));
  };
  const cssRendererLines = cssClass('CssCurlRenderer', 'WebglCurlRenderer');
  const webglRendererLines = cssClass('WebglCurlRenderer', null);
  const shaderLines = countLines(src.slice(src.indexOf('const LEAF_VERT'), src.indexOf('export class WebglCurlRenderer')));
  const curlCssStart = css.indexOf('[data-notebook] .curl-css');
  const curlCssEnd = css.indexOf('html.is-turning .page-content');
  const curlCssLines = countLines(css.slice(curlCssStart, curlCssEnd));
  return {
    css: { rendererTsLines: cssRendererLines, cssRuleLines: curlCssLines, totalLines: cssRendererLines + curlCssLines, gpuShaders: 0, externalDeps: 0 },
    webgl: { rendererTsLines: webglRendererLines, shaderLines, fixedGridVertices: 21 * 27, totalLines: webglRendererLines + curlCssLines, gpuShaders: 2, externalDeps: 0 },
  };
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outPath = path.resolve(ROOT, args.out || 'perf-results/curl-compare.json');
  const shotsDir = path.resolve(ROOT, args['shots-dir'] || 'perf-results/screenshots/curl-compare');
  const port = Number(args.port || 4741);
  let preview = null;
  const baseUrl = args['base-url'] || (preview = await startPreview(port)).baseUrl;
  await fs.mkdir(shotsDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const report = { baseUrl, renderers: {} };
  try {
    for (const kind of ['css', 'webgl']) {
      const perf = await runPerf(browser, baseUrl, kind);
      const visual = await runVisual(browser, baseUrl, kind, shotsDir);
      report.renderers[kind] = { perf, visual };
      console.log('\n###', kind);
      console.log('preview', JSON.stringify(perf.preview));
      console.log('drag', JSON.stringify(perf.drag));
      console.log('flip', JSON.stringify(perf.flip));
      console.log('visual', JSON.stringify(visual));
      console.log('dom', JSON.stringify(perf.dom), 'errors', perf.errors.length);
    }
    report.complexity = await codeComplexity();
    console.log('\ncomplexity', JSON.stringify(report.complexity));
    const shots = (await fs.readdir(shotsDir)).filter((f) => f.endsWith('.jpg')).sort();
    report.screenshots = shots;
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log('\n[curl-compare] wrote ' + outPath);
}
main().catch((e) => { console.error(e); process.exit(1); });