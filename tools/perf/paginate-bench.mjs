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
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
    else out[key] = true;
  }
  return out;
}

async function startPreview(port) {
  const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
  const child = spawn(process.execPath, [astroBin, 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ROOT, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const baseUrl = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try { const res = await fetch(baseUrl + '/'); if (res.ok) break; } catch {}
    await sleep(150);
  }
  return { baseUrl, stop: async () => { try { child.kill('SIGTERM'); } catch {} await sleep(120); try { child.kill('SIGKILL'); } catch {} } };
}

function inspectFn() {
  const pages = [...document.querySelectorAll('.page:not(.paginator-measure)')];
  let issues = 0;
  let fillSum = 0;
  let capacityRows = 0;
  let usedRows = 0;
  const perPage = [];
  for (const page of pages) {
    const body = page.querySelector('.page-body');
    const row = parseFloat(getComputedStyle(body).lineHeight) || 20;
    const capRows = Math.floor((body.clientHeight + 0.5) / row);
    let used = 0;
    for (const child of Array.from(body.children)) {
      let h = 0;
      for (const el of child.matches('.page-body > *') ? [child] : Array.from(child.children)) h += el.getBoundingClientRect().height;
      used += h;
    }
    const usedR = Math.round(used / row);
    capacityRows += capRows;
    usedRows += Math.min(capRows, usedR);
    fillSum += Math.min(1, used / (body.clientHeight || 1));
    if (body.scrollHeight > body.clientHeight + 1) issues++;
    perPage.push({ page: page.dataset.pageIndex, capRows, usedRows: usedR, overflow: Math.max(0, body.scrollHeight - body.clientHeight) });
  }
  return {
    pages: pages.length,
    issues,
    fillPct: pages.length ? +((fillSum / pages.length) * 100).toFixed(1) : 0,
    capacityRows,
    usedRows,
    perPage,
    metrics: window.__hongPaginator?.metrics() || null,
    measureContainer: !!document.querySelector('.paginator-measure'),
    textLen: (document.querySelector('.page-content')?.textContent || '').replace(/\s+/g, ' ').trim().length,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outPath = path.resolve(ROOT, args.out || 'perf-results/paginate-bench.json');
  const port = Number(args.port || 4740);
  let preview = null;
  const baseUrl = args['base-url'] || (preview = await startPreview(port)).baseUrl;
  const browser = await chromium.launch({ headless: true });
  const report = { baseUrl, viewports: {} };
  try {
    for (const vp of [
      { id: 'desktop', width: 1440, height: 900, isMobile: false, dpr: 1, alt: { width: 390, height: 844 } },
      { id: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, dpr: 2, alt: { width: 1440, height: 900 } },
      { id: 'landscape', width: 844, height: 390, isMobile: false, dpr: 1, alt: { width: 390, height: 844 } },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.isMobile, hasTouch: vp.hasTouch || false, locale: 'zh-CN' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready).catch(() => {});
      await page.waitForTimeout(900);
      const initial = await page.evaluate(inspectFn);
      const cacheOn = await page.evaluate(() => {
        const p = window.__hongPaginator;
        const times = [];
        for (let i = 0; i < 6; i++) { const t0 = performance.now(); p.repaginate('cache-on'); times.push(+(performance.now() - t0).toFixed(2)); }
        return { times, metrics: p.metrics() };
      });
      const cacheOff = await page.evaluate(() => {
        const p = window.__hongPaginator;
        p.setCacheEnabled(false);
        const times = [];
        for (let i = 0; i < 6; i++) { const t0 = performance.now(); p.repaginate('cache-off'); times.push(+(performance.now() - t0).toFixed(2)); }
        const metrics = p.metrics();
        p.setCacheEnabled(true);
        return { times, metrics };
      });
      // block-only variant
      await page.goto(baseUrl + '/blog/example?paginate=block', { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready).catch(() => {});
      await page.waitForTimeout(800);
      const blockOnly = await page.evaluate(inspectFn);
      // resize reflow timing (desktop->mobile->desktop sizes in same page)
      await page.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
      await page.waitForTimeout(800);
      const reflow = [];
      for (const target of [vp.alt, { width: vp.width, height: vp.height }]) {
        const beforeKey = await page.evaluate(() => window.__hongPaginator.metrics().geometryKey);
        const t0 = Date.now();
        await page.setViewportSize({ width: target.width, height: target.height });
        await page.waitForFunction((prev) => window.__hongPaginator.metrics().geometryKey !== prev, beforeKey, { timeout: 3000 }).catch(() => {});
        const elapsed = Date.now() - t0;
        await page.waitForTimeout(120);
        const m = await page.evaluate(inspectFn);
        reflow.push({ to: target, elapsedMs: elapsed, pages: m.pages, issues: m.issues, geometry: m.metrics?.geometry, paginateMs: m.metrics?.ms });
      }
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(300);
      // search stress reflow
      await page.goto(baseUrl + '/search', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      await page.locator('#q').fill('示例');
      await page.waitForTimeout(200);
      const searchStress = await page.evaluate(() => {
        const res = document.getElementById('results');
        const orig = res.querySelector('.hit');
        for (let i = 0; i < 30; i++) { const c = orig.cloneNode(true); res.appendChild(c); }
        const t0 = performance.now();
        document.dispatchEvent(new CustomEvent('hong:search-updated'));
        const ms = +(performance.now() - t0).toFixed(2);
        const pages = document.querySelectorAll('.page:not(.paginator-measure)').length;
        return { ms, pages, hits: document.querySelectorAll('.hit').length, metrics: window.__hongPaginator.metrics() };
      });
      report.viewports[vp.id] = { initial, cacheOn, cacheOff, blockOnly, reflow, searchStress, errors };
      console.log('\n###', vp.id);
      console.log('line-split initial:', 'pages=' + initial.pages, 'fill=' + initial.fillPct + '%', 'issues=' + initial.issues, 'measure=' + initial.measureContainer, 'initMs=' + initial.metrics?.ms);
      console.log('cache on  ms:', JSON.stringify(cacheOn.times));
      console.log('cache off ms:', JSON.stringify(cacheOff.times));
      console.log('block-only:', 'pages=' + blockOnly.pages, 'fill=' + blockOnly.fillPct + '%', 'issues=' + blockOnly.issues, 'perPage=' + JSON.stringify(blockOnly.perPage));
      console.log('reflow:', JSON.stringify(reflow));
      console.log('search stress:', JSON.stringify(searchStress));
      await ctx.close();
    }
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log('\n[paginate-bench] wrote ' + outPath);
}
main().catch((e) => { console.error(e); process.exit(1); });