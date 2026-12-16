import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RATIO = 297 / 420;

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
  return { baseUrl, stop: async () => { try { child.kill('SIGTERM'); } catch {} await sleep(150); try { child.kill('SIGKILL'); } catch {} } };
}

const ROUTES = ['/', '/blog', '/archive', '/tags', '/search', '/about', '/projects', '/blog/example', '/404.html'];
const VIEWPORTS = [
  { id: 'desktop', width: 1440, height: 900, isMobile: false, dpr: 1 },
  { id: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, dpr: 2 },
  { id: 'landscape', width: 844, height: 390, isMobile: false, dpr: 1 },
];

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outPath = path.resolve(ROOT, args.out || 'perf-results/geometry.json');
  const port = Number(args.port || 4712);
  let preview = null;
  let baseUrl = args['base-url'];
  if (!baseUrl) { preview = await startPreview(port, args['out-dir']); baseUrl = preview.baseUrl; }
  const browser = await chromium.launch({ headless: true });
  const result = { baseUrl, ratio: RATIO, viewports: {}, routes: {} };
  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.isMobile || false, hasTouch: vp.hasTouch || false, locale: 'zh-CN', colorScheme: 'light' });
      const page = await context.newPage();
      const rows = [];
      for (const route of ROUTES) {
        await page.goto(baseUrl + route, { waitUntil: 'load', timeout: 30000 });
        await page.evaluate(() => document.fonts.ready).catch(() => {});
        await page.waitForTimeout(350);
        const m = await page.evaluate(() => {
          const q = (s) => document.querySelector(s);
          const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2), right: +b.right.toFixed(2), bottom: +b.bottom.toFixed(2) }; };
          const cs = getComputedStyle(document.documentElement);
          const tabs = [...document.querySelectorAll('.book-tabs a')].filter((a) => getComputedStyle(a).display !== 'none').map(r);
          return {
            sheet: r(q('.sheet')),
            pad: r(q('.book-pad')),
            spread: r(q('.book-spread')),
            binding: r(q('.binding')),
            pageContent: r(q('.page-content')),
            column: r(q('.column')),
            tabs,
            vw: window.innerWidth, vh: window.innerHeight,
            scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
            tokens: { pageW: cs.getPropertyValue('--page-w').trim(), pageH: cs.getPropertyValue('--page-h').trim() },
          };
        });
        const sheet = m.sheet;
        const ratioErr = sheet ? Math.abs((sheet.w / sheet.h) - RATIO) / RATIO : null;
        const inView = sheet ? (sheet.x >= -0.5 && sheet.y >= -0.5 && sheet.right <= m.vw + 0.5 && sheet.bottom <= m.vh + 0.5) : false;
        const tabsInView = m.tabs.every((t) => t.x >= -0.5 && t.y >= -0.5 && t.right <= m.vw + 0.5 && t.bottom <= m.vh + 0.5);
        const overflowX = m.scrollW - m.vw;
        const row = { route, ...m, ratioErr, inView, tabsInView, overflowX };
        rows.push(row);
      }
      // deviation relative to /blog
      const ref = rows.find((x) => x.route === '/blog')?.sheet;
      for (const row of rows) {
        if (ref && row.sheet) {
          row.deviation = {
            x: +Math.abs(row.sheet.x - ref.x).toFixed(2), y: +Math.abs(row.sheet.y - ref.y).toFixed(2),
            w: +Math.abs(row.sheet.w - ref.w).toFixed(2), h: +Math.abs(row.sheet.h - ref.h).toFixed(2),
          };
          row.maxDeviation = Math.max(row.deviation.x, row.deviation.y, row.deviation.w, row.deviation.h);
        }
      }
      result.viewports[vp.id] = { viewport: vp, rows };
      console.log('\n### ' + vp.id + ' ' + vp.width + 'x' + vp.height);
      for (const row of rows) {
        console.log(row.route.padEnd(12), 'sheet=' + (row.sheet ? [row.sheet.x, row.sheet.y, row.sheet.w, row.sheet.h].join(',') : 'null'),
          'ratioErr=' + (row.ratioErr != null ? (row.ratioErr * 100).toFixed(3) + '%' : 'null'),
          'inView=' + row.inView, 'tabsInView=' + row.tabsInView, 'overflowX=' + row.overflowX,
          'dev=' + (row.maxDeviation != null ? row.maxDeviation : 'null'),
          'tokens=' + JSON.stringify(row.tokens));
      }
      await context.close();
    }
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(result, null, 2));
  console.log('\n[geometry] wrote ' + outPath);
}
main().catch((e) => { console.error(e); process.exit(1); });
