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
    cwd: ROOT,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += String(d); });
  child.stderr.on('data', (d) => { log += String(d); });
  const baseUrl = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode != null) break;
    try {
      const res = await fetch(baseUrl + '/');
      if (res.ok) return { baseUrl, stop: async () => { try { child.kill('SIGTERM'); } catch {} await sleep(120); try { child.kill('SIGKILL'); } catch {} } };
    } catch {}
    await sleep(120);
  }
  child.kill('SIGKILL');
  throw new Error('Preview failed to start:\n' + log);
}

async function waitSettled(page, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const ready = await page.evaluate(() => document.readyState === 'complete' && !document.documentElement.matches(':active-view-transition'));
      if (ready) {
        await page.waitForTimeout(250);
        return;
      }
    } catch {}
    await sleep(80);
  }
}

const results = { checks: [], failed: 0, passed: 0 };
function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  results.checks.push({ name, ok, detail });
  if (ok) results.passed++;
  else results.failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}


const RATIO = 297 / 420;
const ALL_ROUTES = ['/', '/blog', '/archive', '/tags', '/search', '/about', '/projects', '/blog/example', '/404.html'];
const GEOMETRY_VIEWPORTS = [
  { id: 'desktop', width: 1440, height: 900, isMobile: false, hasTouch: false, dpr: 1 },
  { id: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, dpr: 2 },
  { id: 'landscape', width: 844, height: 390, isMobile: false, hasTouch: false, dpr: 1 },
];

function probeInstallFn() {
  if (window.__vProbe) return;
  const p = { active: false, frames: [], canvasDrawsVt: 0, canvasDrawsAll: 0, vtCount: 0, shifts: [], savedRefs: null };
  window.__vProbe = p;
  const isVt = () => { try { return document.documentElement.matches(':active-view-transition'); } catch { return false; } };
  const wrapProto = (proto, names) => {
    if (!proto) return;
    for (const name of names) {
      const orig = proto[name];
      if (!orig || orig.__vWrapped) continue;
      const wrapped = function (...args) {
        if (p.active && this && this.canvas && this.canvas.matches && this.canvas.matches('.desk-art')) {
          p.canvasDrawsAll++;
          if (isVt()) p.canvasDrawsVt++;
        }
        return orig.apply(this, args);
      };
      wrapped.__vWrapped = true;
      proto[name] = wrapped;
    }
  };
  wrapProto(CanvasRenderingContext2D.prototype, ['clearRect', 'fillText', 'putImageData', 'drawImage']);
  for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    wrapProto(ctor && ctor.prototype, ['drawArrays', 'drawElements', 'clear']);
  }
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (p.active) p.shifts.push({ t: e.startTime, value: e.value }); }).observe({ type: 'layout-shift', buffered: false });
  } catch {}
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; };
  const pseudoOp = (name) => { try { const v = parseFloat(getComputedStyle(document.documentElement, name).opacity); return Number.isFinite(v) ? +v.toFixed(3) : null; } catch { return null; } };
  const loop = () => {
    if (p.active) {
      const vt = isVt();
      if (vt) p.vtCount++;
      const h = document.querySelector('.topbar');
      const hcs = h ? getComputedStyle(h) : null;
      const hr = rect(h);
      const headerVisible = Boolean(h && hr && hr.w > 10 && hr.h > 10 && hcs && hcs.display !== 'none' && hcs.visibility !== 'hidden' && parseFloat(hcs.opacity) > 0.9);
      p.frames.push({ t: +performance.now().toFixed(1), vt, path: location.pathname, sheet: rect(document.querySelector('.sheet')), pad: rect(document.querySelector('.book-pad')), content: rect(document.querySelector('.page-content')), header: hr, headerVisible, headerOpacity: hcs ? parseFloat(hcs.opacity) : null, newOp: vt ? pseudoOp('::view-transition-new(content)') : null, oldOp: vt ? pseudoOp('::view-transition-old(content)') : null });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  p.start = () => {
    p.active = true; p.frames = []; p.canvasDrawsVt = 0; p.canvasDrawsAll = 0; p.vtCount = 0; p.shifts = [];
    p.savedRefs = { header: document.querySelector('.topbar'), desk: document.querySelector('.desk-art'), pad: document.querySelector('.book-pad'), binding: document.querySelector('.binding'), sheet: document.querySelector('.sheet'), tabs: document.querySelector('.book-tabs') };
  };
  p.stop = () => {
    p.active = false;
    const r = p.savedRefs || {};
    const identity = {
      header: !!r.header && document.querySelector('.topbar') === r.header,
      desk: !!r.desk && document.querySelector('.desk-art') === r.desk,
      pad: !!r.pad && document.querySelector('.book-pad') === r.pad,
      binding: !!r.binding && document.querySelector('.binding') === r.binding,
      sheet: !!r.sheet && document.querySelector('.sheet') === r.sheet,
      tabs: !!r.tabs && document.querySelector('.book-tabs') === r.tabs,
    };
    return { frames: p.frames, identity, canvasDrawsVt: p.canvasDrawsVt, canvasDrawsAll: p.canvasDrawsAll, vtCount: p.vtCount, shifts: p.shifts };
  };
}

function analyzeNavRuns(runs, requireHeaderVisible) {
  let identityAll = true;
  const badIdentity = [];
  let maxSheetDev = 0;
  let maxContentDev = 0;
  let maxPadDev = 0;
  let maxHeaderDev = 0;
  let headerVisibleAll = true;
  let contentMissing = 0;
  let canvasVt = 0;
  let shifts = 0;
  let vtFrames = 0;
  const delta = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h));
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    for (const [k, ok] of Object.entries(r.identity)) {
      if (!ok) { identityAll = false; badIdentity.push(i + ':' + k); }
    }
    canvasVt += r.canvasDrawsVt;
    shifts += r.shifts.length;
    const frames = r.frames;
    const ref = frames[frames.length - 1];
    if (!ref) continue;
    for (const f of frames) {
      if (f.vt) vtFrames++;
      if (f.sheet && ref.sheet) maxSheetDev = Math.max(maxSheetDev, delta(f.sheet, ref.sheet));
      if (f.content && ref.content) maxContentDev = Math.max(maxContentDev, delta(f.content, ref.content));
      if (f.pad && ref.pad) maxPadDev = Math.max(maxPadDev, delta(f.pad, ref.pad));
      if (f.header && ref.header) maxHeaderDev = Math.max(maxHeaderDev, delta(f.header, ref.header));
      if (!f.content) contentMissing++;
      if (f.vt) {
        if (!f.headerVisible) headerVisibleAll = false;
        if (f.header && ref.header && delta(f.header, ref.header) > 0.6) headerVisibleAll = false;
      }
    }
  }
  return {
    identityAll, badIdentity, maxSheetDev: +maxSheetDev.toFixed(2), maxContentDev: +maxContentDev.toFixed(2), maxPadDev: +maxPadDev.toFixed(2), maxHeaderDev: +maxHeaderDev.toFixed(2),
    headerVisibleAll: requireHeaderVisible ? headerVisibleAll : true, contentMissing, canvasVt, shifts, vtFrames,
  };
}

function geometryMeasureFn() {
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2) }; };
  const tabs = [...document.querySelectorAll('.book-tabs a, .book-tabs .book-tab')].filter((a) => {
    const cs = getComputedStyle(a);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = a.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  }).map(rect);
  return {
    sheet: rect(document.querySelector('.sheet')),
    pad: rect(document.querySelector('.book-pad')),
    content: rect(document.querySelector('.page-content')),
    tabs,
    vw: window.innerWidth,
    vh: window.innerHeight,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
  };
}

function visibleTextFn() {
  const pc = document.querySelector('.page-content');
  if (!pc) return '';
  const walker = document.createTreeWalker(pc, NodeFilter.SHOW_TEXT);
  let out = '';
  let node;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (parent && parent.closest('script,style,noscript,template')) continue;
    out += node.data + ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

function paginationInspectFn() {
  const pages = [...document.querySelectorAll('.page:not(.paginator-measure)')];
  const issues = [];
  for (const page of pages) {
    const body = page.querySelector('.page-body');
    if (!body) continue;
    if (body.scrollHeight > body.clientHeight + 1) issues.push({ page: page.dataset.pageIndex, kind: 'scroll', sh: body.scrollHeight, ch: body.clientHeight });
    const br = body.getBoundingClientRect();
    for (const el of Array.from(body.querySelectorAll('*'))) {
      if (el.closest('script,style,noscript,template,.paginator-measure')) continue;
      if (el.classList.contains('visually-hidden')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed') continue;
      let anc = el.parentElement;
      let clipped = false;
      while (anc && anc !== body) {
        const acs = getComputedStyle(anc);
        if (/(auto|scroll)/.test(acs.overflowX + acs.overflowY)) { clipped = true; break; }
        anc = anc.parentElement;
      }
      if (clipped) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (r.bottom > br.bottom + 1.5 || r.right > br.right + 1.5 || r.left < br.left - 1.5 || r.top < br.top - 1.5) {
        issues.push({ page: page.dataset.pageIndex, tag: el.tagName, cls: (el.className || '').toString().slice(0, 24), top: +(r.top - br.top).toFixed(1), bottom: +(r.bottom - br.bottom).toFixed(1), left: +(r.left - br.left).toFixed(1), right: +(r.right - br.right).toFixed(1) });
        break;
      }
    }
  }
  const pc = document.querySelector('.page-content');
  let text = '';
  if (pc) {
    const walker = document.createTreeWalker(pc, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (parent && parent.closest('script,style,noscript,template')) continue;
      text += node.data + ' ';
    }
    text = text.replace(/\s+/g, ' ').trim();
  }
  return {
    pages: pages.length,
    current: document.querySelector('.page.is-current')?.dataset.pageIndex ?? null,
    issueCount: issues.length,
    issues: issues.slice(0, 6),
    text,
    indicator: document.querySelector('.page-indicator')?.textContent || '',
  };
}

function flipProbeInstallFn() {
  window.__flip = { active: false, frames: [], work: [], loaf: [], canvasDraws: 0, start: 0, end: 0, done: false, detail: null };
  const isVt = () => false;
  const wrapProto = (proto, names) => {
    if (!proto) return;
    for (const name of names) {
      const orig = proto[name];
      if (!orig || orig.__fWrapped) continue;
      const wrapped = function (...args) {
        if (window.__flip.active && this && this.canvas && this.canvas.matches && this.canvas.matches('.desk-art')) window.__flip.canvasDraws++;
        return orig.apply(this, args);
      };
      wrapped.__fWrapped = true;
      proto[name] = wrapped;
    }
  };
  wrapProto(CanvasRenderingContext2D.prototype, ['clearRect', 'fillText', 'putImageData', 'drawImage']);
  for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    wrapProto(ctor && ctor.prototype, ['drawArrays', 'drawElements', 'clear']);
  }
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => origRaf((ts) => {
    const t0 = performance.now();
    try { cb(ts); } finally {
      const dur = performance.now() - t0;
      if (window.__flip.active && dur > 0.1) window.__flip.work.push(+dur.toFixed(2));
    }
  });
  const loop = (ts) => { if (window.__flip.active) window.__flip.frames.push(ts); origRaf(loop); };
  origRaf(loop);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.startTime + e.duration >= window.__flip.start - 5 && e.startTime <= (window.__flip.end || Infinity)) {
          window.__flip.loaf.push({ dur: +e.duration.toFixed(1), blocking: +(e.blockingDuration || 0).toFixed(1) });
        }
      }
    }).observe({ type: 'long-animation-frame', buffered: false });
  } catch {}
  document.addEventListener('hong:flip-start', () => {
    const f = window.__flip;
    f.active = true; f.frames = []; f.work = []; f.canvasDraws = 0; f.start = performance.now(); f.end = 0; f.done = false; f.detail = null;
  }, true);
  document.addEventListener('hong:flip-complete', (e) => {
    const f = window.__flip;
    f.active = false; f.end = performance.now(); f.done = true; f.detail = e.detail;
  }, true);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const port = Number(args.port || 4700);
  let preview = null;
  let baseUrl = args['base-url'];
  if (!baseUrl) {
    preview = await startPreview(port);
    baseUrl = preview.baseUrl;
  }
  const outPath = path.resolve(ROOT, args.out || 'perf-results/verify.json');
  const browser = await chromium.launch({ headless: true });
  results.baseUrl = baseUrl;
  results.browserVersion = browser.version();
  try {
    // 1. All routes reachable
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const routes = [
        ['/', 200, () => document.querySelector('h1')?.textContent?.includes('笔记本')],
        ['/archive', 200, () => document.querySelector('h1')?.textContent?.includes('归档')],
        ['/blog', 200, () => document.querySelector('h1')?.textContent?.includes('文章')],
        ['/blog/example', 200, () => document.querySelector('h1')?.textContent?.includes('示例')],
        ['/tags', 200, () => document.querySelector('h1')?.textContent?.includes('标签')],
        ['/search', 200, () => document.querySelector('h1')?.textContent?.includes('搜索')],
        ['/about', 200, () => document.querySelector('h1')?.textContent?.includes('关于')],
        ['/projects', 200, () => document.querySelector('h1')?.textContent?.includes('作品')],
        ['/404.html', 200, () => document.body.textContent.includes('找不到这一页')],
        ['/rss.xml', 200, () => document.body.textContent.includes('<rss')],
        ['/this-page-does-not-exist', 404, () => document.body.textContent.includes('找不到这一页')],
      ];
      for (const [route, expectedStatus, testFn] of routes) {
        const res = await page.goto(baseUrl + route, { waitUntil: 'load', timeout: 30000 });
        const status = res?.status();
        let ok = status === expectedStatus;
        if (ok && !route.endsWith('.xml')) ok = await page.evaluate(testFn).catch(() => false);
        if (ok && route.endsWith('.xml')) ok = (await page.content()).includes('<rss');
        check('route ' + route, ok, 'status=' + status);
      }
      check('no page errors on route scan', errors.length === 0, errors.join(' | ').slice(0, 300));
      await context.close();
    }

    // 2. Desktop interactions
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

      await page.goto(baseUrl + '/', { waitUntil: 'load' });
      await waitSettled(page);
      check('desktop initial theme is light', (await page.getAttribute('html', 'data-theme')) === 'light');

      await page.locator('[data-theme-toggle]').click();
      check('theme toggle switches to dark', (await page.getAttribute('html', 'data-theme')) === 'dark');
      check('theme stored in localStorage', (await page.evaluate(() => localStorage.getItem('hong:theme'))) === 'dark');
      check('dark theme sets color-scheme', (await page.evaluate(() => document.documentElement.style.colorScheme)) === 'dark');

      // Navigate through links using ClientRouter/MPA
      await page.locator('.book-list a[href="/archive"]').click();
      await page.waitForURL('**/archive');
      await waitSettled(page);
      check('home -> archive navigation', page.url().endsWith('/archive'));
      check('theme persists across navigation', (await page.getAttribute('html', 'data-theme')) === 'dark');
      const archiveBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      check('dark theme applied after swap', archiveBg === 'rgb(23, 25, 26)' || archiveBg === 'rgb(18, 19, 22)', archiveBg);
      check('active nav link updated', (await page.locator('.topbar__link[aria-current="page"]').innerText()).includes('归档'));

      await page.locator('.timeline a[href="/blog/example"]').click();
      await page.waitForURL('**/blog/example');
      await waitSettled(page);
      check('archive -> article navigation', page.url().endsWith('/blog/example'));
      check('article content rendered', (await page.locator('article.doc h1').innerText()).includes('示例'));

      await page.goBack();
      await page.waitForURL('**/archive');
      await waitSettled(page);
      check('history back to archive', page.url().endsWith('/archive') && (await page.locator('h1').innerText()).includes('归档'));
      await page.goForward();
      await page.waitForURL('**/blog/example');
      await waitSettled(page);
      check('history forward to article', page.url().endsWith('/blog/example') && (await page.locator('article.doc h1').innerText()).includes('示例'));
      await page.goBack();
      await page.waitForURL('**/archive');
      await waitSettled(page);
      await page.goBack();
      await page.waitForURL((u) => u.pathname === '/');
      await waitSettled(page);
      check('history back to home', new URL(page.url()).pathname === '/' && (await page.locator('h1').innerText()).includes('笔记本'));

      // Theme toggle back to light
      await page.locator('[data-theme-toggle]').click();
      check('theme toggle switches back to light', (await page.getAttribute('html', 'data-theme')) === 'light');

      // Search via topbar and inline script after navigation
      await page.locator('header a[href="/search"]').click();
      await page.waitForURL('**/search');
      await waitSettled(page);
      await page.locator('#q').fill('示例');
      await page.waitForTimeout(150);
      const hits = await page.locator('#results .hit').count();
      const statusText = await page.locator('#search-status').innerText();
      check('search works after client navigation', hits > 0 && statusText.includes('篇'), 'hits=' + hits + ' status=' + statusText);

      // About and projects via client navigation
      await page.locator('header a[href="/about"]').click();
      await page.waitForURL('**/about');
      await waitSettled(page);
      check('search -> about navigation', page.url().endsWith('/about'));

      // Direct refresh inner route
      await page.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
      await waitSettled(page);
      await page.reload({ waitUntil: 'load' });
      await waitSettled(page);
      check('direct refresh keeps route/content', page.url().endsWith('/blog/example') && (await page.locator('article.doc h1').innerText()).includes('示例'));

      // 404 -> home link transition
      await page.goto(baseUrl + '/404.html', { waitUntil: 'load' });
      await waitSettled(page);
      await page.locator('.doc a[href="/"]').click();
      await page.waitForURL((u) => u.pathname === '/');
      await waitSettled(page);
      check('404 -> home navigation', new URL(page.url()).pathname === '/' && (await page.locator('h1').innerText()).includes('笔记本'));

      // Reduced motion is tested separately below; desktop errors
      check('no desktop runtime errors', errors.length === 0, errors.join(' | ').slice(0, 400));
      await context.close();
    }

    // 3. Reduced motion
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce' });
      await context.addInitScript({ path: path.join(__dirname, 'instrument.js') });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(baseUrl + '/', { waitUntil: 'load' });
      await waitSettled(page);
      check('reduced-motion media query active', await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
      const motionTitle = await page.locator('[data-motion]').getAttribute('title');
      check('reduced motion pauses notebook by default', motionTitle === '播放渐变', 'title=' + motionTitle);
      await page.locator('.book-list a[href="/archive"]').click();
      await page.waitForURL('**/archive');
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const ok = await page.evaluate(() => window.__hongPerf && window.__hongPerf.done()).catch(() => false);
        if (ok) break;
        await sleep(80);
      }
      const raw = await page.evaluate(() => window.__hongPerf.getResult());
      const rec = raw.rec;
      const reduceMs = rec && rec.revealTs ? rec.revealTs - rec.startTs : null;
      const vtFrames = rec ? rec.frames.filter((f) => f.vt).length : null;
      check('reduced motion transition completes without visible animation', reduceMs != null && reduceMs < 350 && (vtFrames == null || vtFrames <= 6), 'reveal=' + (reduceMs != null ? Math.round(reduceMs) : null) + 'ms vtFrames=' + vtFrames);
      check('reduced motion no runtime errors', errors.length === 0, errors.join(' | ').slice(0, 300));
      await context.close();
    }

    // 4. Mobile navigation menu and layout
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', colorScheme: 'light' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(baseUrl + '/', { waitUntil: 'load' });
      await waitSettled(page);
      check('mobile topbar nav hidden', !(await page.locator('.topbar__nav').isVisible()));
      check('mobile nav fab visible', await page.locator('details.nav-fab > summary').isVisible());
      await page.locator('details.nav-fab > summary').tap();
      await page.waitForTimeout(150);
      check('mobile nav menu opens', await page.evaluate(() => document.querySelector('details.nav-fab').open && document.body.classList.contains('nav-open')));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      check('mobile nav closes with Escape', await page.evaluate(() => !document.querySelector('details.nav-fab').open && !document.body.classList.contains('nav-open')));
      await page.locator('details.nav-fab > summary').tap();
      await page.waitForTimeout(120);
      await page.locator('[data-nav-scrim]').click({ position: { x: 20, y: 400 } });
      await page.waitForTimeout(120);
      check('mobile nav closes with scrim', await page.evaluate(() => !document.querySelector('details.nav-fab').open && !document.body.classList.contains('nav-open')));
      await page.locator('details.nav-fab > summary').tap();
      await page.waitForTimeout(150);
      await page.locator('.nav-fab__menu a[href="/archive"]').tap();
      await page.waitForURL('**/archive');
      await waitSettled(page);
      check('mobile menu link navigates and closes', page.url().endsWith('/archive') && await page.evaluate(() => !document.querySelector('details.nav-fab').open && !document.body.classList.contains('nav-open')));

      await page.locator('[data-theme-toggle]').tap();
      check('mobile theme toggle works', (await page.getAttribute('html', 'data-theme')) === 'dark');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check('mobile page has no horizontal scroll', overflow <= 1, 'overflow=' + overflow);
      check('no mobile runtime errors', errors.length === 0, errors.join(' | ').slice(0, 300));
      await context.close();
    }

    // 5. Persistent shell / flicker checks
    {
      const pct = (arr, q) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((q / 100) * s.length) - 1))]; };
      const desktopPairs = [['/blog', '/archive'], ['/archive', '/tags'], ['/tags', '/blog']];
      results.nav = {};
      const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
      const dpage = await dctx.newPage();
      const derr = [];
      dpage.on('pageerror', (e) => derr.push(String(e)));
      await dpage.goto(baseUrl + '/blog', { waitUntil: 'load' });
      await waitSettled(dpage);
      await dpage.evaluate(probeInstallFn);
      const druns = [];
      for (const [, to] of desktopPairs) {
        await dpage.evaluate(() => window.__vProbe.start());
        await dpage.locator('.topbar__nav a[href="' + to + '"]').click();
        await dpage.waitForURL('**' + to);
        await waitSettled(dpage);
        druns.push(await dpage.evaluate(() => window.__vProbe.stop()));
      }
      const da = analyzeNavRuns(druns, true);
      results.nav.desktop = da;
      const dmax = Math.max(da.maxSheetDev, da.maxContentDev, da.maxPadDev, da.maxHeaderDev);
      check('nav desktop persists shell DOM', da.identityAll, da.badIdentity.join(',') || '6/6 persistent');
      check('nav desktop paper and content rect stable', dmax <= 0.5, 'sheetDev=' + da.maxSheetDev + ' contentDev=' + da.maxContentDev + ' padDev=' + da.maxPadDev + ' headerDev=' + da.maxHeaderDev);
      check('nav desktop no flicker frames', da.vtFrames > 0 && da.headerVisibleAll && da.contentMissing === 0 && da.shifts === 0 && dmax <= 0.5, 'vtFrames=' + da.vtFrames + ' headerVisible=' + da.headerVisibleAll + ' contentMissing=' + da.contentMissing + ' shifts=' + da.shifts);
      check('nav desktop no canvas redraw during transition', da.canvasVt === 0, 'canvasDrawsVt=' + da.canvasVt);
      await dctx.close();

      const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', colorScheme: 'light' });
      const mpage = await mctx.newPage();
      const merr = [];
      mpage.on('pageerror', (e) => merr.push(String(e)));
      await mpage.goto(baseUrl + '/blog', { waitUntil: 'load' });
      await waitSettled(mpage);
      await mpage.evaluate(probeInstallFn);
      const mruns = [];
      for (const [, to] of desktopPairs) {
        await mpage.locator('details.nav-fab > summary').tap();
        await mpage.waitForTimeout(160);
        await mpage.evaluate(() => window.__vProbe.start());
        await mpage.locator('.nav-fab__menu a[href="' + to + '"]').tap();
        await mpage.waitForURL('**' + to);
        await waitSettled(mpage);
        mruns.push(await mpage.evaluate(() => window.__vProbe.stop()));
      }
      const ma = analyzeNavRuns(mruns, true);
      results.nav.mobile = ma;
      const mmax = Math.max(ma.maxSheetDev, ma.maxContentDev, ma.maxPadDev, ma.maxHeaderDev);
      check('nav mobile persists shell and rect stable', ma.identityAll && mmax <= 0.5 && ma.contentMissing === 0, 'identity=' + ma.identityAll + ' maxDev=' + mmax.toFixed(2) + ' bad=' + ma.badIdentity.join(','));
      check('nav mobile no flicker frames', ma.vtFrames > 0 && ma.headerVisibleAll && ma.shifts === 0, 'vtFrames=' + ma.vtFrames + ' header=' + ma.headerVisibleAll + ' shifts=' + ma.shifts);
      check('nav mobile no canvas redraw during transition', ma.canvasVt === 0, 'canvasDrawsVt=' + ma.canvasVt);
      check('nav probes no runtime errors', derr.length === 0 && merr.length === 0, [...derr, ...merr].join(' | ').slice(0, 300));
      await mctx.close();

      // 6. Geometry checks
      results.geometry = {};
      for (const vp of GEOMETRY_VIEWPORTS) {
        const gctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.isMobile, hasTouch: vp.hasTouch, locale: 'zh-CN', colorScheme: 'light' });
        const gpage = await gctx.newPage();
        const rows = [];
        for (const route of ALL_ROUTES) {
          await gpage.goto(baseUrl + route, { waitUntil: 'load' });
          await gpage.evaluate(() => document.fonts.ready).catch(() => {});
          await gpage.waitForTimeout(280);
          const m = await gpage.evaluate(geometryMeasureFn);
          rows.push({ route, ...m });
        }
        const ref = (rows.find((r) => r.route === '/blog') || rows[0]).sheet;
        let maxDev = 0;
        let maxRatioErr = 0;
        let allInView = true;
        let allTabsInView = true;
        let maxOverflow = 0;
        for (const r of rows) {
          const s = r.sheet;
          if (!s) { allInView = false; continue; }
          maxDev = Math.max(maxDev, Math.abs(s.x - ref.x), Math.abs(s.y - ref.y), Math.abs(s.w - ref.w), Math.abs(s.h - ref.h));
          maxRatioErr = Math.max(maxRatioErr, Math.abs((s.w / s.h - RATIO) / RATIO));
          if (!(s.x >= -0.5 && s.y >= -0.5 && s.right <= r.vw + 0.5 && s.bottom <= r.vh + 0.5)) allInView = false;
          if (!r.tabs.every((t) => t.x >= -0.5 && t.right <= r.vw + 0.5 && t.y >= -0.5 && t.bottom <= r.vh + 0.5)) allTabsInView = false;
          maxOverflow = Math.max(maxOverflow, r.overflowX);
        }
        results.geometry[vp.id] = { maxDev: +maxDev.toFixed(2), maxRatioErrPct: +(maxRatioErr * 100).toFixed(4), allInView, allTabsInView, maxOverflow, sheet: ref };
        check('geometry ' + vp.id + ' all routes A3 and inside viewport', maxDev <= 1 && maxRatioErr < 0.001 && allInView && allTabsInView && maxOverflow <= 1, 'routes=' + rows.length + ' maxRectDev=' + maxDev.toFixed(2) + 'px ratioErr=' + (maxRatioErr * 100).toFixed(4) + '% inView=' + allInView + ' tabsInView=' + allTabsInView + ' overflowX=' + maxOverflow + ' sheet=' + ref.w + 'x' + ref.h);
        await gctx.close();
      }

      // 7. Pagination content, overflow, resize, search, keyboard, focus
      results.pagination = {};
      for (const vp of [
        { id: 'desktop', width: 1440, height: 900, isMobile: false, hasTouch: false, dpr: 1 },
        { id: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, dpr: 2 },
      ]) {
        const srcCtx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.isMobile, hasTouch: vp.hasTouch, locale: 'zh-CN', javaScriptEnabled: false });
        const spage = await srcCtx.newPage();
        const sources = {};
        for (const route of ALL_ROUTES) {
          await spage.goto(baseUrl + route, { waitUntil: 'load' });
          sources[route] = await spage.evaluate(visibleTextFn);
        }
        await srcCtx.close();
        const pctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.isMobile, hasTouch: vp.hasTouch, locale: 'zh-CN', colorScheme: 'light' });
        const ppage = await pctx.newPage();
        const perr = [];
        ppage.on('pageerror', (e) => perr.push(String(e)));
        const mismatches = [];
        const overflowIssues = [];
        const pageCounts = {};
        for (const route of ALL_ROUTES) {
          await ppage.goto(baseUrl + route, { waitUntil: 'load' });
          await ppage.evaluate(() => document.fonts.ready).catch(() => {});
          await ppage.waitForTimeout(380);
          const info = await ppage.evaluate(paginationInspectFn);
          pageCounts[route] = info.pages;
          if (info.text !== sources[route]) mismatches.push(route + ' src=' + sources[route].length + ' got=' + info.text.length);
          if (info.issueCount > 0) overflowIssues.push({ route, issues: info.issues });
        }
        results.pagination[vp.id] = { mismatches, overflowIssues, pageCounts };
        check('pagination content exactly once (' + vp.id + ')', mismatches.length === 0 && (pageCounts['/blog/example'] || 0) > 1, 'mismatches=' + mismatches.length + ' articlePages=' + pageCounts['/blog/example'] + ' ' + mismatches.slice(0, 2).join('; '));
        check('pagination no overflow (' + vp.id + ')', overflowIssues.length === 0 && perr.length === 0, 'issues=' + overflowIssues.length + ' pages=' + JSON.stringify(pageCounts) + (overflowIssues.length ? ' first=' + JSON.stringify(overflowIssues[0]).slice(0, 180) : ''));
        await pctx.close();
      }

      // resize reflow
      {
        const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
        const rpage = await rctx.newPage();
        await rpage.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
        await waitSettled(rpage);
        const before = await rpage.evaluate(paginationInspectFn);
        const geoBefore = await rpage.evaluate(geometryMeasureFn);
        await rpage.setViewportSize({ width: 390, height: 844 });
        await rpage.waitForTimeout(750);
        const mid = await rpage.evaluate(paginationInspectFn);
        const geoMid = await rpage.evaluate(geometryMeasureFn);
        await rpage.setViewportSize({ width: 1440, height: 900 });
        await rpage.waitForTimeout(750);
        const after = await rpage.evaluate(paginationInspectFn);
        const geoAfter = await rpage.evaluate(geometryMeasureFn);
        const ratioMidErr = Math.abs((geoMid.sheet.w / geoMid.sheet.h - RATIO) / RATIO);
        const ok = before.text === mid.text && mid.text === after.text && mid.issueCount === 0 && after.issueCount === 0 && before.pages > 1 && mid.pages > 1 && ratioMidErr < 0.001 && Math.abs(geoMid.sheet.w - geoBefore.sheet.w) > 10;
        results.pagination.resize = { before: { pages: before.pages, sheet: geoBefore.sheet }, mid: { pages: mid.pages, sheet: geoMid.sheet, ratioErr: ratioMidErr }, after: { pages: after.pages, sheet: geoAfter.sheet } };
        check('pagination reflow preserves content on resize', ok, 'pages=' + before.pages + '->' + mid.pages + '->' + after.pages + ' sheetW=' + geoBefore.sheet.w + '->' + geoMid.sheet.w + '->' + geoAfter.sheet.w + ' textEqual=' + (before.text === mid.text && mid.text === after.text));
        await rctx.close();
      }

      // search dynamic
      {
        const sctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
        const spage = await sctx.newPage();
        const serr = [];
        spage.on('pageerror', (e) => serr.push(String(e)));
        await spage.goto(baseUrl + '/search', { waitUntil: 'load' });
        await waitSettled(spage);
        await spage.evaluate((src) => { window.__inspectPagination = new Function('return (' + src + ')')(); }, paginationInspectFn.toString());
        await spage.locator('#q').click();
        await spage.locator('#q').fill('示例');
        await spage.waitForTimeout(280);
        const s1 = await spage.evaluate(() => ({ hits: document.querySelectorAll('.hit').length, resultsHits: document.querySelectorAll('#results .hit').length, status: document.querySelector('#search-status')?.textContent || '', active: document.activeElement?.id || '', info: window.__inspectPagination() }));
        await spage.locator('#q').fill('不存在xyz');
        await spage.waitForTimeout(280);
        const s2 = await spage.evaluate(() => ({ hits: document.querySelectorAll('.hit').length, status: document.querySelector('#search-status')?.textContent || '', active: document.activeElement?.id || '', info: window.__inspectPagination() }));
        await spage.locator('#q').fill('示例');
        await spage.waitForTimeout(250);
        const stress = await spage.evaluate(async () => {
          const res = document.getElementById('results');
          const orig = res.querySelector('.hit');
          for (let i = 0; i < 30; i++) { const c = orig.cloneNode(true); const title = c.querySelector('.hit__title'); if (title && title.firstChild) title.firstChild.textContent = '条目 ' + i + ' '; res.appendChild(c); }
          document.dispatchEvent(new CustomEvent('hong:search-updated'));
          await new Promise((r) => setTimeout(r, 320));
          return { pages: document.querySelectorAll('.page:not(.paginator-measure)').length, hits: document.querySelectorAll('.hit').length, active: document.activeElement?.id || '', info: window.__inspectPagination() };
        });
        await spage.locator('#q').fill('zzz');
        await spage.waitForTimeout(280);
        const s3 = await spage.evaluate(() => ({ hits: document.querySelectorAll('.hit').length, status: document.querySelector('#search-status')?.textContent || '', active: document.activeElement?.id || '', info: window.__inspectPagination() }));
        const ok = s1.hits === 1 && s1.resultsHits === 1 && s1.status.includes('篇') && s1.active === 'q' && s2.hits === 0 && s2.status.includes('没有匹配') && s2.active === 'q' && stress.pages > 1 && stress.hits === 31 && stress.info.issueCount === 0 && stress.active === 'q' && s3.hits === 0 && s3.active === 'q';
        results.pagination.search = { s1: { hits: s1.hits, pages: s1.info.pages }, s2: { hits: s2.hits, status: s2.status }, stress: { pages: stress.pages, hits: stress.hits, issues: stress.info.issueCount }, cleared: { hits: s3.hits, pages: s3.info.pages } };
        check('pagination search dynamic results reflow', ok, 'hits=' + s1.hits + '/' + s2.hits + '/' + stress.hits + '/' + s3.hits + ' stressPages=' + stress.pages + ' issues=' + stress.info.issueCount + ' focus=' + s1.active + ',' + stress.active + ',' + s3.active + ' errors=' + serr.length);
        await sctx.close();
      }

      // keyboard + focus
      {
        const kctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
        const kpage = await kctx.newPage();
        await kpage.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
        await waitSettled(kpage);
        await kpage.waitForTimeout(500);
        const start = await kpage.evaluate(paginationInspectFn);
        const total = start.pages;
        for (let i = 1; i < total; i++) {
          await kpage.keyboard.press(i % 2 === 0 ? 'ArrowRight' : 'PageDown');
          await kpage.waitForFunction((want) => Number(document.querySelector('.page.is-current')?.dataset.pageIndex) === want, i, { timeout: 2500 }).catch(() => {});
        }
        const end = await kpage.evaluate(paginationInspectFn);
        const lastOk = total > 1 && end.current === String(total - 1) && end.indicator.trim() === total + ' / ' + total && end.text === start.text;
        await kpage.evaluate(() => { const p0 = document.querySelector('.page[data-page-index="0"] a, .page[data-page-index="0"] button, .page[data-page-index="0"] input'); p0?.focus(); });
        await kpage.waitForTimeout(150);
        const focusPage0 = await kpage.evaluate(() => ({ cur: document.querySelector('.page.is-current')?.dataset.pageIndex, activePage: document.activeElement?.closest('.page')?.dataset.pageIndex }));
        await kpage.evaluate((idx) => { const p = document.querySelector('.page[data-page-index="' + idx + '"] a, .page[data-page-index="' + idx + '"] button, .page[data-page-index="' + idx + '"] input'); p?.focus(); }, String(total - 1));
        await kpage.waitForTimeout(150);
        const focusLast = await kpage.evaluate(() => ({ cur: document.querySelector('.page.is-current')?.dataset.pageIndex, activePage: document.activeElement?.closest('.page')?.dataset.pageIndex }));
        const focusOk = focusPage0.cur === '0' && focusPage0.activePage === '0' && focusLast.cur === String(total - 1) && focusLast.activePage === String(total - 1);
        results.pagination.keyboard = { total, endCurrent: end.current, indicator: end.indicator, focusPage0, focusLast };
        check('pagination keyboard reaches last page', lastOk, 'pages=' + total + ' current=' + end.current + ' indicator=' + end.indicator);
        check('pagination focus switches page in DOM order', focusOk, JSON.stringify(focusPage0) + ' -> ' + JSON.stringify(focusLast));
        await kctx.close();
      }

      // 8. Reduced motion flip
      {
        const rrctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce' });
        const rrp = await rrctx.newPage();
        await rrp.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
        await waitSettled(rrp);
        await rrp.waitForTimeout(500);
        const zone = await rrp.locator('.turn-zone--next').boundingBox();
        await rrp.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2);
        await rrp.waitForTimeout(250);
        const hover = await rrp.evaluate(() => ({ layer: !!document.querySelector('.flip-layer.is-active'), curl: !!document.querySelector('.curl-css, .curl-gl'), progress: window.__hongTurnState?.().progress ?? null, indicator: document.querySelector('.page-indicator')?.textContent }));
        await rrp.mouse.click(zone.x + zone.width / 2, zone.y + zone.height / 2);
        await rrp.waitForTimeout(90);
        const clicked = await rrp.evaluate(() => ({ layer: !!document.querySelector('.flip-layer.is-active'), curl: !!document.querySelector('.curl-css, .curl-gl'), indicator: document.querySelector('.page-indicator')?.textContent, cur: document.querySelector('.page.is-current')?.dataset.pageIndex }));
        await rrp.keyboard.press('ArrowLeft');
        await rrp.waitForTimeout(90);
        const keyed = await rrp.evaluate(() => ({ layer: !!document.querySelector('.flip-layer.is-active'), curl: !!document.querySelector('.curl-css, .curl-gl'), indicator: document.querySelector('.page-indicator')?.textContent, cur: document.querySelector('.page.is-current')?.dataset.pageIndex }));
        const ok = hover.layer === false && hover.curl === false && hover.indicator.trim() === '1 / 2' && clicked.layer === false && clicked.curl === false && clicked.cur === '1' && clicked.indicator.trim() === '2 / 2' && keyed.layer === false && keyed.curl === false && keyed.cur === '0';
        results.reducedFlip = { hover, clicked, keyed };
        check('reduced-motion page flip has no curl and switches directly', ok, JSON.stringify({ hover, clicked, keyed }).slice(0, 260));
        await rrctx.close();
      }

      // 9. Flip interactions and frame trace (desktop, default production renderer)
      {
        const fctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
        const fp = await fctx.newPage();
        const ferr = [];
        fp.on('pageerror', (e) => ferr.push(String(e)));
        await fp.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
        await waitSettled(fp);
        await fp.waitForTimeout(1300);
        const idle = await fp.evaluate(() => new Promise((resolve) => {
          const arr = []; let last = 0; let count = 0;
          const loop = (ts) => { if (last) arr.push(ts - last); last = ts; if (++count < 31) requestAnimationFrame(loop); else resolve(arr); };
          requestAnimationFrame(loop);
        }));
        const idleP95 = +pct(idle, 95).toFixed(2);
        await fp.evaluate(flipProbeInstallFn);
        const zone = await fp.locator('.turn-zone--next').boundingBox();
        await fp.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2);
        await fp.waitForTimeout(320);
        const hoverState = await fp.evaluate(() => ({ layer: document.querySelector('.flip-layer')?.classList.contains('is-active'), curl: document.querySelector('.flip-layer')?.firstElementChild?.className || '', progress: +(window.__hongTurnState?.().progress ?? 0).toFixed(3), turn: window.__hongTurnState?.() }));
        const hoverOk = hoverState.layer && /curl-(gl|css)/.test(hoverState.curl) && hoverState.progress > 0.04;
        await fp.mouse.move(60, 60);
        await fp.waitForTimeout(600);
        const leftState = await fp.evaluate(() => ({ layer: document.querySelector('.flip-layer')?.classList.contains('is-active'), progress: window.__hongTurnState?.().progress ?? 0 }));
        // drag cancel (slow short drag)
        const sheet = await fp.locator('.sheet').boundingBox();
        const sx = sheet.x + sheet.width * 0.5;
        const sy = sheet.y + sheet.height * 0.55;
        await fp.mouse.move(sx, sy);
        await fp.mouse.down();
        for (let i = 1; i <= 5; i++) { await fp.mouse.move(sx - i * 10, sy); await fp.waitForTimeout(45); }
        await fp.waitForTimeout(60);
        await fp.mouse.up();
        await fp.waitForTimeout(520);
        const cancelState = await fp.evaluate(() => ({ layer: document.querySelector('.flip-layer')?.classList.contains('is-active'), cur: document.querySelector('.page.is-current')?.dataset.pageIndex, indicator: document.querySelector('.page-indicator')?.textContent }));
        const dragCancelOk = cancelState.layer === false && cancelState.cur === '0' && cancelState.indicator.trim() === '1 / 2';
        // complete flip by hover + click hotspot
        await fp.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2);
        await fp.waitForTimeout(300);
        await fp.mouse.click(zone.x + zone.width / 2, zone.y + zone.height / 2);
        await fp.waitForFunction(() => window.__flip && window.__flip.done, null, { timeout: 3000 });
        await fp.waitForTimeout(100);
        const raw = await fp.evaluate(() => {
          const f = window.__flip;
          const intervals = [];
          for (let i = 1; i < f.frames.length; i++) intervals.push(f.frames[i] - f.frames[i - 1]);
          return { frames: f.frames.length, intervals, work: f.work, loaf: f.loaf, canvasDraws: f.canvasDraws, elapsed: f.end - f.start, detail: f.detail, indicator: document.querySelector('.page-indicator')?.textContent, cur: document.querySelector('.page.is-current')?.dataset.pageIndex, fallback: window.__hongCurlFallback || null };
        });
        const p95Interval = raw.intervals.length ? +pct(raw.intervals, 95).toFixed(2) : null;
        const meanInterval = raw.intervals.length ? +(raw.intervals.reduce((a, b) => a + b, 0) / raw.intervals.length).toFixed(2) : null;
        const maxInterval = raw.intervals.length ? +Math.max(...raw.intervals).toFixed(2) : null;
        const workP95 = raw.work.length ? +pct(raw.work, 95).toFixed(2) : 0;
        const workMax = raw.work.length ? +Math.max(...raw.work).toFixed(2) : 0;
        const loafMax = raw.loaf.length ? Math.max(...raw.loaf.map((l) => l.dur)) : 0;
        const flipInfo = { renderer: hoverState.curl, frames: raw.frames, p95Interval, meanInterval, maxInterval, idleP95, workP95, workMax, loafCount: raw.loaf.length, loafMax, canvasDraws: raw.canvasDraws, durationMs: +raw.elapsed.toFixed(1), indicator: raw.indicator, cur: raw.cur, fallback: raw.fallback };
        results.flip = { idleP95, hover: hoverState, left: leftState, dragCancel: cancelState, ...flipInfo };
        check('flip hover preview shows curl and collapses on leave', hoverOk && leftState.layer === false, 'curl=' + hoverState.curl + ' progress=' + hoverState.progress + ' leftLayer=' + leftState.layer);
        check('flip drag cancel returns to same page', dragCancelOk, JSON.stringify(cancelState));
        check('flip frame cadence p95 (60fps budget vs idle cadence)', raw.frames >= 8 && p95Interval != null && p95Interval <= 35 && meanInterval <= 22 && maxInterval <= 60 && raw.indicator.trim() === '2 / 2', 'p95=' + p95Interval + 'ms mean=' + meanInterval + 'ms max=' + maxInterval + 'ms frames=' + raw.frames + ' idleP95=' + idleP95 + 'ms');
        check('flip main-thread frame work and long tasks', workP95 <= 16.7 && loafMax <= 50, 'workP95=' + workP95 + 'ms workMax=' + workMax + 'ms loafCount=' + raw.loaf.length + ' loafMax=' + loafMax + 'ms');
        check('flip no desk canvas redraw', raw.canvasDraws === 0, 'canvasDraws=' + raw.canvasDraws);
        check('flip probe no runtime errors', ferr.length === 0 && raw.cur === '1', ferr.join(' | ').slice(0, 200));
        await fctx.close();
      }

      // 10. Touch swipe flip
      {
        const tctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', colorScheme: 'light' });
        const tp = await tctx.newPage();
        await tp.goto(baseUrl + '/blog/example', { waitUntil: 'load' });
        await waitSettled(tp);
        await tp.waitForTimeout(1200);
        const client = await tctx.newCDPSession(tp);
        const sheet = await tp.locator('.sheet').boundingBox();
        const x0 = sheet.x + sheet.width * 0.78;
        const y0 = sheet.y + sheet.height * 0.55;
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
        let mid = null;
        for (let i = 1; i <= 10; i++) {
          await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 - i * 14, y: y0, id: 1 }] });
          await tp.waitForTimeout(18);
          if (i === 6) mid = await tp.evaluate(() => ({ state: window.__hongTurnState?.() || null, layer: document.querySelector('.flip-layer')?.classList.contains('is-active') }));
        }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await tp.waitForTimeout(900);
        const after = await tp.evaluate(() => ({ cur: document.querySelector('.page.is-current')?.dataset.pageIndex, indicator: document.querySelector('.page-indicator')?.textContent, layer: document.querySelector('.flip-layer')?.classList.contains('is-active') }));

        const ok = mid && mid.state && mid.state.dragging && mid.state.progress > 0.15 && mid.layer && after.cur === '1' && after.indicator.trim() === '2 / 2' && after.layer === false;
        results.touchSwipe = { mid, after };
        check('flip touch swipe advances page with curl', Boolean(ok), 'mid=' + JSON.stringify(mid) + ' after=' + JSON.stringify(after));
        await tctx.close();
      }
    }
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(results, null, 2));
  console.log(`\n[verify] passed=${results.passed} failed=${results.failed} wrote ${outPath}`);
  if (results.failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
