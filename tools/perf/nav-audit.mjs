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

export const ROUTES = [
  { id: '/', url: '/' },
  { id: '/blog', url: '/blog' },
  { id: '/blog/example', url: '/blog/example' },
  { id: '/archive', url: '/archive' },
  { id: '/tags', url: '/tags' },
  { id: '/projects', url: '/projects' },
  { id: '/about', url: '/about' },
  { id: '/search', url: '/search' },
  { id: '/404', url: '/404.html' },
];

export const VIEWPORTS = [
  { id: 'desktop', width: 1440, height: 900, dpr: 1, isMobile: false, hasTouch: false },
  { id: 'mobile', width: 390, height: 844, dpr: 2, isMobile: true, hasTouch: true },
  { id: 'landscape', width: 844, height: 390, dpr: 1, isMobile: false, hasTouch: false },
];

export const REQUIRED = [
  { id: 'home', label: '首页', path: '/' },
  { id: 'blog', label: '文章/笔记', path: '/blog' },
  { id: 'archive', label: '归档', path: '/archive' },
  { id: 'tags', label: '标签', path: '/tags' },
  { id: 'projects', label: '作品', path: '/projects' },
  { id: 'about', label: '关于', path: '/about' },
  { id: 'search', label: '搜索', path: '/search' },
  { id: 'rss', label: 'RSS', path: '/rss.xml' },
];

const EXPECTED_CURRENT = {
  '/': '/',
  '/blog': '/blog',
  '/blog/example': '/blog',
  '/archive': '/archive',
  '/tags': '/tags',
  '/projects': '/projects',
  '/about': '/about',
  '/search': '/search',
  '/404': null,
};

function collectPageAuditFn() {
  const isVisible = (el) => {
    if (!el) return false;
    const closedDetails = el.closest('details:not([open])');
    if (closedDetails && closedDetails !== el && !el.closest('summary')) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    if (el.closest('[hidden]')) return false;
    return true;
  };
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: +r.x.toFixed(2), y: +r.y.toFixed(2),
      w: +r.width.toFixed(2), h: +r.height.toFixed(2),
      right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2),
    };
  };
  const pathOf = (href) => {
    try { return new URL(href, location.href).pathname; } catch { return href; }
  };
  const textOf = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  const nameOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    const labelledby = el.getAttribute('aria-labelledby');
    if (labelledby) {
      const t = labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
      if (t) return t.replace(/\s+/g, ' ');
    }
    const text = textOf(el);
    if (text) return text;
    const title = el.getAttribute('title');
    if (title && title.trim()) return title.trim();
    const img = el.querySelector('img[alt]');
    return img ? img.getAttribute('alt') || '' : '';
  };
  const linkInfo = (el, region) => {
    const r = rectOf(el);
    const cs = getComputedStyle(el);
    const visible = isVisible(el);
    return {
      region,
      tag: el.tagName.toLowerCase(),
      href: el.getAttribute('href'),
      destination: el.getAttribute('href') ? pathOf(el.getAttribute('href')) : null,
      rawHref: el.href || null,
      text: textOf(el),
      accessibleName: nameOf(el),
      ariaLabel: el.getAttribute('aria-label'),
      ariaCurrent: el.getAttribute('aria-current'),
      visible,
      display: cs.display,
      rect: r,
      tabIndex: el.tabIndex,
    };
  };
  const regionInfo = (selector, regionName, label) => {
    const el = document.querySelector(selector);
    if (!el) return { region: regionName, selector, present: false, visible: false, rect: null, links: [] };
    const links = [...el.querySelectorAll('a[href]')].map((a) => linkInfo(a, regionName));
    const items = [...el.querySelectorAll(':scope > a, :scope > span, :scope > li, :scope > div')].map((item) => ({
      tag: item.tagName.toLowerCase(),
      text: textOf(item),
      visible: isVisible(item),
      ariaHidden: item.getAttribute('aria-hidden'),
      rect: rectOf(item),
    }));
    return {
      region: regionName,
      selector,
      label: el.getAttribute('aria-label') || null,
      present: true,
      visible: isVisible(el),
      rect: rectOf(el),
      links,
      items,
    };
  };
  const contentSelector = '.page-content nav, .page-content .back, .page-content .doc > p';
  const contentEls = [...document.querySelectorAll(contentSelector)];
  const contentLinks = [];
  for (const el of contentEls) {
    if (el.matches('a[href]')) contentLinks.push(linkInfo(el, 'contentNav'));
    for (const a of el.querySelectorAll('a[href]')) contentLinks.push(linkInfo(a, 'contentNav'));
  }
  const contentNavInfo = {
    region: 'contentNav',
    selector: contentSelector,
    present: contentEls.length > 0,
    visible: contentEls.some((el) => isVisible(el)),
    rect: contentEls.length ? rectOf(contentEls[0]) : null,
    links: contentLinks,
    landmarks: [...document.querySelectorAll('.page-content nav')].map((el) => ({
      label: el.getAttribute('aria-label'),
      rect: rectOf(el),
      visible: isVisible(el),
      links: [...el.querySelectorAll('a[href]')].map((a) => linkInfo(a, 'contentNav')),
    })),
  };
  const topbarAll = regionInfo('.topbar', 'topbar');
  const topbarNav = regionInfo('.topbar__nav', 'topbarNav');
  const topbarActions = regionInfo('.topbar__actions', 'topbarActions');
  const bookTabs = regionInfo('.book-tabs', 'bookTabs');
  const navFabEl = document.querySelector('.nav-fab');
  const navFab = {
    region: 'navFab',
    selector: '.nav-fab',
    present: Boolean(navFabEl),
    visible: Boolean(navFabEl && isVisible(navFabEl)),
    open: Boolean(navFabEl && navFabEl.open),
    rect: rectOf(navFabEl),
    toggle: navFabEl ? {
      rect: rectOf(navFabEl.querySelector('summary')),
      accessibleName: nameOf(navFabEl.querySelector('summary')),
      visible: isVisible(navFabEl.querySelector('summary')),
    } : null,
    links: navFabEl ? [...navFabEl.querySelectorAll('a[href]')].map((a) => linkInfo(a, 'navFab')) : [],
  };
  const brand = document.querySelector('.topbar__brand');
  const brandInfo = brand ? {
    tag: brand.tagName.toLowerCase(),
    href: brand.getAttribute('href'),
    destination: brand.getAttribute('href') ? pathOf(brand.getAttribute('href')) : null,
    text: textOf(brand),
    accessibleName: nameOf(brand),
    visible: isVisible(brand),
    rect: rectOf(brand),
  } : null;
  const allLinks = [...document.querySelectorAll('a[href]')].map((a) => {
    let region = 'other';
    if (a.closest('.topbar__nav')) region = 'topbarNav';
    else if (a.closest('.topbar__actions')) region = 'topbarActions';
    else if (a.closest('.topbar')) region = 'topbarBrand';
    else if (a.closest('.book-tabs')) region = 'bookTabs';
    else if (a.closest('.nav-fab')) region = 'navFab';
    else if (a.closest('.page-content')) region = 'content';
    return linkInfo(a, region);
  }).filter((l) => l.visible);
  return {
    path: location.pathname,
    title: document.title,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    regions: { topbar: topbarAll, topbarNav, topbarActions, bookTabs, navFab, contentNav: contentNavInfo },
    brand: brandInfo,
    allVisibleLinks: allLinks,
  };
}

function tabProbeFn() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const r = el.getBoundingClientRect();
  let region = 'other';
  if (el.closest('.topbar__nav')) region = 'topbarNav';
  else if (el.closest('.topbar__actions')) region = 'topbarActions';
  else if (el.closest('.topbar')) region = 'topbarBrand';
  else if (el.closest('.book-tabs')) region = 'bookTabs';
  else if (el.closest('.nav-fab')) region = 'navFab';
  else if (el.closest('.page-content')) region = 'content';
  else if (el.matches('.skip')) region = 'skip';
  return {
    tag: el.tagName.toLowerCase(),
    region,
    href: el.getAttribute('href'),
    destination: el.getAttribute('href') ? (() => { try { return new URL(el.getAttribute('href'), location.href).pathname; } catch { return null; } })() : null,
    text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    accessibleName: el.getAttribute('aria-label') || (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() || el.getAttribute('title') || '',
    ariaCurrent: el.getAttribute('aria-current'),
    rect: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
  };
}

function openFabFn() {
  const fab = document.querySelector('details.nav-fab');
  if (!fab) return false;
  const cs = getComputedStyle(fab);
  if (cs.display === 'none') return false;
  fab.open = true;
  return true;
}

function closeFabFn() {
  const fab = document.querySelector('details.nav-fab');
  if (fab) fab.open = false;
}

function overlapPairsFn(selectors) {
  const rect = (el) => el.getBoundingClientRect();
  const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const isVisible = (el) => {
    if (!el) return false;
    const closedDetails = el.closest('details:not([open])');
    if (closedDetails && closedDetails !== el && !el.closest('summary')) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
  };
  const pick = (selector) => [...document.querySelectorAll(selector)].filter(isVisible).map((el) => ({
    selector,
    text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40),
    region: el.closest('.topbar__nav') ? 'topbarNav' : el.closest('.topbar__actions') ? 'topbarActions' : el.closest('.book-tabs') ? 'bookTabs' : el.closest('.nav-fab') ? 'navFab' : 'other',
    rect: rect(el),
  }));
  const items = selectors.flatMap(pick);
  const pairs = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (items[i].region === items[j].region) continue;
      if (items[i].region === 'topbarNav' && items[j].region === 'topbarNav') continue;
      const a = area(items[i].rect, items[j].rect);
      if (a > 0.5) {
        const roundRect = (r) => ({ x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) });
        pairs.push({
          a: { region: items[i].region, selector: items[i].selector, text: items[i].text, rect: roundRect(items[i].rect) },
          b: { region: items[j].region, selector: items[j].selector, text: items[j].text, rect: roundRect(items[j].rect) },
          overlapArea: +a.toFixed(1),
        });
      }
    }
  }
  return pairs;
}

async function ariaSnap(page, selector) {
  try {
    const loc = page.locator(selector).first();
    if (!(await loc.count())) return null;
    if (!(await loc.isVisible().catch(() => false))) return null;
    return await loc.ariaSnapshot({ timeout: 1500 });
  } catch {
    return null;
  }
}

function regionSnapshotLinks(region) {
  return (region?.links || []).map((l) => ({
    destination: l.destination,
    href: l.href,
    text: l.text,
    accessibleName: l.accessibleName,
    ariaCurrent: l.ariaCurrent,
    visible: l.visible,
    rect: l.rect,
  }));
}

function exposureForRoute(auditResult, openFabAudit) {
  const regions = auditResult.regions;
  const globalEntries = [];
  for (const [regionName, region] of [
    ['topbarNav', regions.topbarNav],
    ['topbarActions', regions.topbarActions],
    ['bookTabs', regions.bookTabs],
  ]) {
    if (!region || !region.visible) continue;
    for (const link of region.links) {
      if (link.visible) globalEntries.push({ region: regionName, ...link });
    }
  }
  if (auditResult.brand && auditResult.brand.href && auditResult.brand.visible) {
    globalEntries.push({ region: 'topbarBrand', destination: auditResult.brand.destination, href: auditResult.brand.href, text: auditResult.brand.text, accessibleName: auditResult.brand.accessibleName, ariaCurrent: null, rect: auditResult.brand.rect });
  }
  const fabVisible = Boolean(regions.navFab && regions.navFab.visible);
  if (fabVisible) {
    const fabLinks = openFabAudit ? openFabAudit.links.filter((l) => l.visible) : [];
    for (const link of fabLinks) globalEntries.push({ region: 'navFab', ...link });
  }
  const contentEntries = (regions.contentNav?.links || []).filter((l) => l.visible).map((l) => ({ region: 'contentNav', ...l }));
  return { globalEntries, contentEntries, fabVisible };
}

function countDuplicates(entries) {
  const map = new Map();
  for (const e of entries) {
    if (!e.destination) continue;
    if (!map.has(e.destination)) map.set(e.destination, []);
    map.get(e.destination).push({ region: e.region, text: e.text, accessibleName: e.accessibleName });
  }
  return [...map.entries()].filter(([, list]) => list.length > 1).map(([destination, list]) => ({ destination, count: list.length, entries: list }));
}

async function captureTabOrder(page, maxSteps = 100) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
  });
  const order = [];
  let firstKey = null;
  for (let i = 0; i < maxSteps; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(tabProbeFn);
    if (!info) break;
    const key = [info.tag, info.region, info.href || '', info.accessibleName].join('|');
    if (firstKey == null) firstKey = key;
    else if (key === firstKey && i > 2) break;
    order.push(info);
  }
  return order;
}

async function auditCase({ browser, baseUrl, viewport, route, shotsDir, tag }) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.dpr,
    isMobile: viewport.isMobile,
    hasTouch: viewport.hasTouch,
    locale: 'zh-CN',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(baseUrl + route.url, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(500);
  const audit = await page.evaluate(collectPageAuditFn);
  const aria = {
    topbarNav: await ariaSnap(page, '.topbar__nav'),
    topbarActions: await ariaSnap(page, '.topbar__actions'),
    bookTabs: await ariaSnap(page, '.book-tabs'),
    navFab: await ariaSnap(page, '.nav-fab'),
    contentNav: await ariaSnap(page, '.page-content'),
  };
  const closedOverlaps = await page.evaluate(overlapPairsFn, [
    '.topbar__nav a', '.topbar__actions a', '.book-tabs a', '.nav-fab summary'
  ]);
  const tabOrder = await captureTabOrder(page, 100);
  const shotBase = shotsDir ? path.join(shotsDir, `${tag}-${viewport.id}${route.id === '/' ? '-home' : route.id.replace(/\//g, '-')}`) : null;
  if (shotBase) {
    await fs.mkdir(shotsDir, { recursive: true });
    await page.screenshot({ path: shotBase + '.jpg', type: 'jpeg', quality: 82 });
  }
  let openFab = null;
  let openAria = null;
  let openOverlaps = [];
  let openFabTabOrder = [];
  let openShot = null;
  const fabOpened = await page.evaluate(openFabFn);
  if (fabOpened) {
    await page.waitForTimeout(140);
    const afterOpen = await page.evaluate(collectPageAuditFn);
    openFab = afterOpen.regions.navFab;
    openFab.links = afterOpen.regions.navFab.links;
    openAria = await ariaSnap(page, '.nav-fab');
    openOverlaps = await page.evaluate(overlapPairsFn, [
      '.topbar__nav a', '.topbar__actions a', '.book-tabs a', '.book-tabs', '.nav-fab summary', '.nav-fab__menu a'
    ]);
    await page.locator('.nav-fab > summary').focus();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(tabProbeFn);
      if (!info) break;
      openFabTabOrder.push(info);
      if (info.region !== 'navFab') break;
    }
    if (shotBase) {
      openShot = shotBase + '-navopen.jpg';
      await page.screenshot({ path: openShot, type: 'jpeg', quality: 82 });
    }
    await page.evaluate(closeFabFn);
    await page.waitForTimeout(80);
  }
  await context.close();

  const exposed = exposureForRoute(audit, openFab);
  const duplicates = countDuplicates(exposed.globalEntries);
  const duplicatesIncludingContent = countDuplicates([...exposed.globalEntries, ...exposed.contentEntries]);
  const contentDuplicates = countDuplicates(exposed.contentEntries);

  const reachability = {};
  const reachableAll = {};
  for (const req of REQUIRED) {
    const via = exposed.globalEntries.filter((e) => e.destination === req.path).map((e) => ({ region: e.region, text: e.text || e.accessibleName }));
    reachability[req.id] = { path: req.path, ok: via.length > 0, via };
    const viaAll = [...exposed.globalEntries, ...exposed.contentEntries].filter((e) => e.destination === req.path).map((e) => ({ region: e.region, text: e.text || e.accessibleName }));
    reachableAll[req.id] = { path: req.path, ok: viaAll.length > 0, via: viaAll };
  }
  const missingRequired = REQUIRED.filter((req) => !reachability[req.id].ok).map((r) => r.id);
  const missingRequiredAll = REQUIRED.filter((req) => !reachableAll[req.id].ok).map((r) => r.id);

  const expectedCurrent = EXPECTED_CURRENT[route.id] ?? null;
  const active = exposed.globalEntries.filter((e) => e.ariaCurrent === 'page');
  const wrongActive = active.filter((e) => e.destination !== expectedCurrent);
  const ariaIssues = [];
  if (expectedCurrent) {
    const expectedLinks = exposed.globalEntries.filter((e) => e.destination === expectedCurrent);
    if (!expectedLinks.some((e) => e.ariaCurrent === 'page')) ariaIssues.push({ kind: 'missing-current', expected: expectedCurrent, links: expectedLinks.map((e) => ({ region: e.region, text: e.text, ariaCurrent: e.ariaCurrent })) });
  } else if (active.length) {
    ariaIssues.push({ kind: 'unexpected-current', active: active.map((e) => ({ region: e.region, destination: e.destination, text: e.text })) });
  }
  for (const e of wrongActive) ariaIssues.push({ kind: 'wrong-current', region: e.region, destination: e.destination, text: e.text, expected: expectedCurrent });

  const nameIssues = [];
  const interactiveToCheck = [
    ...exposed.globalEntries.map((e) => ({ region: e.region, name: e.accessibleName, text: e.text, href: e.href })),
    ...(openFab ? openFab.links.filter((l) => l.visible).map((l) => ({ region: 'navFab', name: l.accessibleName, text: l.text, href: l.href })) : []),
  ];
  for (const e of interactiveToCheck) if (!e.name || !e.name.trim()) nameIssues.push(e);
  if (audit.regions.navFab.toggle && audit.regions.navFab.visible && !audit.regions.navFab.toggle.accessibleName) nameIssues.push({ region: 'navFab', name: '', text: 'summary' });

  const expectedNavTargets = [];
  for (const e of exposed.globalEntries) {
    if (e.region === 'topbarActions' && !e.href) continue;
    if (e.region === 'navFab') continue;
    expectedNavTargets.push(e);
  }
  const tabKey = (x) => [x.region, x.href || '', x.accessibleName].join('|');
  const tabSet = new Set(tabOrder.map((x) => [x.region, x.href || '', x.accessibleName].join('|')));
  const missingTabStops = expectedNavTargets.filter((e) => {
    const key = [e.region, e.href || '', e.accessibleName].join('|');
    return !tabSet.has(key);
  }).map((e) => ({ region: e.region, href: e.href, name: e.accessibleName }));
  if (audit.regions.navFab.visible && audit.regions.navFab.toggle && audit.regions.navFab.toggle.visible) {
    if (!tabOrder.some((x) => x.region === 'navFab' && x.tag === 'summary')) missingTabStops.push({ region: 'navFab', href: null, name: audit.regions.navFab.toggle.accessibleName || 'summary' });
  }
  const openFabMissing = openFab ? openFab.links.filter((l) => l.visible && !openFabTabOrder.some((x) => x.href === l.href && x.region === 'navFab')).map((l) => ({ region: 'navFab', href: l.href, name: l.accessibleName })) : [];

  const overlapIssues = [
    ...closedOverlaps.map((p) => ({ state: 'closed', ...p })),
    ...openOverlaps.filter((p) => {
      const regions = [p.a.region, p.b.region].sort().join('+');
      if (regions === 'bookTabs+navFab') return true;
      return p.a.selector !== '.book-tabs' && p.b.selector !== '.book-tabs';
    }).map((p) => ({ state: 'open', ...p })),
  ];
  const checks = {
    duplicatesZero: duplicates.length === 0,
    requiredReachable: missingRequired.length === 0,
    ariaCurrentOk: ariaIssues.length === 0,
    accessibleNamesOk: nameIssues.length === 0,
    keyboardOrderOk: missingTabStops.length === 0 && openFabMissing.length === 0,
    noOverlap: overlapIssues.length === 0,
    noHorizontalOverflow: audit.overflowX <= 1,
    noRuntimeErrors: errors.length === 0,
  };
  const pass = Object.values(checks).every(Boolean);
  return {
    route: route.id,
    viewport: viewport.id,
    path: audit.path,
    title: audit.title,
    errors,
    overflowX: audit.overflowX,
    regions: {
      topbarNav: audit.regions.topbarNav,
      topbarActions: audit.regions.topbarActions,
      bookTabs: audit.regions.bookTabs,
      navFab: { ...audit.regions.navFab, openState: openFab ? { ...openFab, tabOrder: openFabTabOrder } : null },
      contentNav: audit.regions.contentNav,
      brand: audit.brand,
    },
    globalEntries: exposed.globalEntries.map((e) => ({
      region: e.region, destination: e.destination, href: e.href, text: e.text, accessibleName: e.accessibleName, ariaCurrent: e.ariaCurrent, rect: e.rect, visible: e.visible,
    })),
    duplicates,
    duplicatesIncludingContent,
    contentDuplicates,
    reachability,
    reachableAll,
    missingRequired,
    missingRequiredAll,
    ariaCurrent: { expected: expectedCurrent, active: active.map((e) => ({ region: e.region, destination: e.destination, text: e.text })), issues: ariaIssues },
    accessibilityTree: { ...aria, navFabOpen: openAria },
    tabOrder,
    navFabOpenTabOrder: openFabTabOrder,
    missingTabStops,
    openFabMissing,
    overlaps: { closed: closedOverlaps, open: openOverlaps, issues: overlapIssues },
    accessibleNameIssues: nameIssues,
    checks,
    pass,
    screenshots: { page: shotBase ? path.relative(ROOT, shotBase + '.jpg') : null, navOpen: openShot ? path.relative(ROOT, openShot) : null },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tag = args.tag || args._[0] || 'production';
  const outPath = path.resolve(ROOT, args.out || `perf-results/nav-audit/${tag}.json`);
  const shotsDir = args['no-shots'] ? null : path.resolve(ROOT, args['shots-dir'] || `perf-results/nav-audit/shots`);
  const port = Number(args.port || 5100 + Math.floor(Math.random() * 400));
  const distDir = args.dist || null;
  let preview = null;
  let baseUrl = args['base-url'];
  if (!baseUrl) {
    preview = await startPreview(port, distDir);
    baseUrl = preview.baseUrl;
  }
  const browser = await chromium.launch({ headless: true });
  const result = {
    meta: {
      tag,
      label: args.label || tag,
      dist: distDir,
      baseUrl,
      generatedAt: new Date().toISOString(),
      browserVersion: browser.version(),
      routes: ROUTES.map((r) => r.id),
      viewports: VIEWPORTS.map((v) => ({ id: v.id, width: v.width, height: v.height, dpr: v.dpr })),
      required: REQUIRED,
      duplicateScope: 'persistent global navigation surfaces: topbar nav/actions/brand, book-tabs links, nav-fab links on breakpoints where .nav-fab is displayed (menu open state); content navigation is audited separately',
    },
    cases: {},
  };
  let passed = 0;
  let total = 0;
  try {
    for (const viewport of VIEWPORTS) {
      for (const route of ROUTES) {
        const key = viewport.id + '|' + route.id;
        const r = await auditCase({ browser, baseUrl, viewport, route, shotsDir, tag });
        result.cases[key] = r;
        total++;
        if (r.pass) passed++;
        const failTags = Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k);
        console.log(`[nav-audit] ${tag} ${key} pass=${r.pass}${failTags.length ? ' fail=' + failTags.join(',') : ''} dup=${r.duplicates.length} req=${r.missingRequired.length} overlap=${r.overlaps.issues.length}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
    if (preview) await preview.stop();
  }
  const failedCases = Object.entries(result.cases).filter(([, v]) => !v.pass).map(([k, v]) => ({
    key: k,
    checks: Object.entries(v.checks).filter(([, ok]) => !ok).map(([name]) => name),
    duplicates: v.duplicates,
    missingRequired: v.missingRequired,
    ariaIssues: v.ariaCurrent.issues,
    overlapIssues: v.overlaps.issues,
    nameIssues: v.accessibleNameIssues,
    missingTabStops: v.missingTabStops,
  }));
  result.summary = {
    total,
    passed,
    failed: total - passed,
    passAll: passed === total,
    duplicateCases: Object.values(result.cases).filter((c) => c.duplicates.length > 0).length,
    duplicateDestinations: [...new Set(Object.values(result.cases).flatMap((c) => c.duplicates.map((d) => d.destination)))].sort(),
    reachabilityDeficits: Object.values(result.cases).filter((c) => c.missingRequired.length > 0).length,
    overlapCases: Object.values(result.cases).filter((c) => c.overlaps.issues.length > 0).length,
    failedCases,
  };
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(result, null, 1));
  console.log(`[nav-audit] ${tag} passed=${passed}/${total} wrote ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
