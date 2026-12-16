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
function simulateSpring(stiffness, damping, mass, from, to, restDelta, restSpeed) {
  let x = from, v = 0, t = 0, peak = from;
  const dt = 1 / 60;
  while (t < 2) {
    for (let i = 0; i < 2; i++) { const h = dt / 2; const a = (-stiffness * (x - to) - damping * v) / mass; v += a * h; x += v * h; }
    t += dt;
    if (x > peak) peak = x;
    if (Math.abs(to - x) < restDelta && Math.abs(v) < restSpeed) return { settleMs: Math.round(t * 1000), frames: Math.round(t * 60), overshootPct: +(((peak - to) / Math.abs(to - from || 1)) * 100).toFixed(2), finalOvershoot: +(((peak - to) / 1) * 100).toFixed(2) };
  }
  return { settleMs: 2000, frames: 120, overshootPct: 0, finalOvershoot: 0 };
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outPath = path.resolve(ROOT, args.out || 'perf-results/controls.json');
  const port = Number(args.port || 4742);
  let preview = null;
  const baseUrl = args['base-url'] || (preview = await startPreview(port)).baseUrl;
  const springCandidates = [];
  for (const [stiffness, damping] of [[180, 25], [220, 27], [260, 30], [300, 32], [340, 34]]) {
    springCandidates.push({
      stiffness, damping, mass: 1,
      flip: simulateSpring(stiffness, damping, 1, 0, 1, 0.0025, 0.08),
      preview: simulateSpring(stiffness, damping, 1, 0, 0.12, 0.0005, 0.01),
    });
  }
  const browser = await chromium.launch({ headless: true });
  let hotspot = null;
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
    await page.waitForTimeout(1300);
    const zone = await page.locator('.turn-zone--next').boundingBox();
    const sheet = await page.locator('.sheet').boundingBox();
    const insideX = zone.x + 6, insideY = zone.y + zone.height * 0.75;
    await page.mouse.move(insideX, insideY);
    await page.waitForTimeout(320);
    const entered = await page.evaluate(() => ({ layer: document.querySelector('.flip-layer')?.classList.contains('is-active'), progress: +(window.__hongTurnState?.().progress ?? 0).toFixed(3) }));
    // leave by 8px across left edge (inside hysteresis margin) and hold
    await page.mouse.move(zone.x - 8, insideY);
    await page.waitForTimeout(180);
    const inMargin = await page.evaluate(() => ({ layer: document.querySelector('.flip-layer')?.classList.contains('is-active'), progress: +(window.__hongTurnState?.().progress ?? 0).toFixed(3) }));
    // move 24px outside -> should collapse after leave delay
    await page.mouse.move(zone.x - 24, insideY);
    await page.waitForTimeout(760);
    const outside = await page.evaluate(() => ({ layer: document.querySelector('.flip-layer')?.classList.contains('is-active'), progress: +(window.__hongTurnState?.().progress ?? 0).toFixed(3) }));
    hotspot = {
      sheet: { w: +sheet.width.toFixed(1), h: +sheet.height.toFixed(1) },
      zone: { w: +zone.width.toFixed(1), h: +zone.height.toFixed(1), widthRatio: +(zone.width / sheet.width).toFixed(3), heightRatio: +(zone.height / sheet.height).toFixed(3) },
      candidates: [
        { ratio: '18% x 22%', w: +(sheet.width * 0.18).toFixed(0), h: +(sheet.height * 0.22).toFixed(0) },
        { ratio: '24% x 28%', w: +(sheet.width * 0.24).toFixed(0), h: +(sheet.height * 0.28).toFixed(0) },
        { ratio: '30% x 34%', w: +(sheet.width * 0.30).toFixed(0), h: +(sheet.height * 0.34).toFixed(0) },
      ],
      entered, inMargin, outside,
      hysteresis: { leaveMarginPx: 12, leaveDelayMs: 90 },
      params: { previewTarget: 0.12, dismissThreshold: 0.35, flickVelocity: 0.55, dragStartPx: 8, dragProgressDistanceRatio: 0.55 },
    };
    await page.close();
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  const report = { springCandidates, recommendedSpring: { stiffness: 300, damping: 32, mass: 1 }, hotspot };
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log('[controls] wrote ' + outPath);
}
main().catch((e) => { console.error(e); process.exit(1); });