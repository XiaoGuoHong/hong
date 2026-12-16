import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const k = a.slice(2);
    const v = argv[i + 1];
    if (v !== undefined && !v.startsWith('--')) { out[k] = v; i++; } else out[k] = true;
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const variants = args._;

async function startPreview(distDir, port) {
  const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
  const child = spawn(process.execPath, [astroBin, 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ROOT,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', PERF_OUT_DIR: distDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const baseUrl = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { const res = await fetch(baseUrl + '/'); if (res.ok) return { baseUrl, stop: async () => { try { child.kill('SIGTERM'); } catch {} await sleep(120); try { child.kill('SIGKILL'); } catch {} } }; } catch {}
    await sleep(120);
  }
  child.kill('SIGKILL');
  throw new Error('preview failed ' + distDir);
}

const outDir = path.join(ROOT, 'perf-results/screenshots');
await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
let port = 4900;
for (const name of variants) {
  const [variant, query] = name.split('@');
  const distDir = path.join(ROOT, 'perf/variants', variant, 'dist');
  const preview = await startPreview(distDir, port++);
  try {
    const delays = String(args.delays || '90,220,420').split(',').map(Number);
    for (const delay of delays) {
      for (const profile of String(args.profiles || 'desktop').split(',')) {
        const isMobile = profile === 'mobile';
        const context = await browser.newContext({ viewport: isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: isMobile ? 2 : 1, isMobile, hasTouch: isMobile, locale: 'zh-CN', colorScheme: 'light' });
        const page = await context.newPage();
        await page.goto(preview.baseUrl + '/' + (query ? '?' + query : ''), { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(700);
        if (isMobile) await page.locator('.book-list a[href="/archive"]').tap();
        else await page.locator('.book-list a[href="/archive"]').click();
        await page.waitForTimeout(delay);
        const file = path.join(outDir, `${variant}${query ? '-' + query.replace(/[^a-z0-9]+/gi, '_') : ''}-${profile}-${delay}ms.png`);
        await page.screenshot({ path: file, animations: 'allow', caret: 'hide' });
        await context.close();
        console.log('shot', path.basename(file));
      }
    }
  } finally {
    await preview.stop();
  }
}
await browser.close();
