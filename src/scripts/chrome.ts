import { initContent, getController } from './paginate';
import { initTurn, setupTurn, warmTurn } from './turn';
import { initNotebook, pausePainting, refreshPainting, setPaintingMotion } from './notebook';
import { navItems } from '../lib/nav';
import { normalizedPath } from '../lib/paths';

const root = document.documentElement;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let motion = !reducedMotion.matches;
let navRelease: (() => void) | null = null;
let navToken = 0;
let fabCleanup: (() => void) | null = null;
let booted = false;
const bound = new WeakSet<Element>();

function vtActive() {
  try {
    return root.matches(':active-view-transition');
  } catch {
    return false;
  }
}

function updateMotionControl() {
  const control = document.querySelector<HTMLButtonElement>('[data-motion]');
  if (!control) return;
  control.title = motion ? '暂停渐变' : '播放渐变';
  control.setAttribute('aria-label', control.title);
  control.querySelector('path')?.setAttribute('d', motion ? 'M5 4h3v12H5zM12 4h3v12h-3z' : 'M5 3v14l12-7z');
}

function storedMode(): 'light' | 'dark' | null {
  try {
    const value = localStorage.getItem('hong:theme');
    if (value === 'light' || value === 'dark') return value;
  } catch {
    /* private mode or blocked storage */
  }
  return null;
}

function resolvedTheme(): 'light' | 'dark' {
  const explicit = root.getAttribute('data-theme');
  if (explicit === 'dark' || explicit === 'light') return explicit;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(mode: 'light' | 'dark') {
  root.setAttribute('data-theme', mode);
  root.style.colorScheme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#121316' : '#faf9fd');
  document
    .querySelector('[data-theme-toggle]')
    ?.setAttribute('aria-label', mode === 'dark' ? '切换为浅色模式' : '切换为深色模式');
}

function syncTheme() {
  applyTheme(storedMode() ?? resolvedTheme());
}

function bindHeader() {
  const motionButton = document.querySelector<HTMLButtonElement>('[data-motion]');
  if (motionButton && !bound.has(motionButton)) {
    bound.add(motionButton);
    motionButton.addEventListener('click', () => {
      motion = !motion;
      setPaintingMotion(motion);
      updateMotionControl();
    });
  }
  const toggle = document.querySelector<HTMLButtonElement>('[data-theme-toggle]');
  if (toggle && !bound.has(toggle)) {
    bound.add(toggle);
    toggle.addEventListener('click', () => {
      const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('hong:theme', next);
      } catch {
        /* ignore */
      }
      applyTheme(next);
    });
  }
  updateMotionControl();
}

function syncRoute() {
  const path = normalizedPath(location.pathname);
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.topbar__nav a'));
  for (const item of navItems) {
    const active = item.current(path);
    for (const link of links) {
      let linkPath = '';
      try {
        linkPath = normalizedPath(new URL(link.href).pathname);
      } catch {}
      const basePath = item.href ? '/' + item.href.replace(/^\/+/, '') : '/';
      if (linkPath !== basePath) continue;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }
  const tabs = Array.from(document.querySelectorAll<HTMLAnchorElement>('.book-tabs a'));
  for (const tab of tabs) {
    let tabPath = '';
    try {
      tabPath = normalizedPath(new URL(tab.href).pathname);
    } catch {}
    const active =
      tabPath === path ||
      (tabPath !== '/' && (path === tabPath || path.startsWith(tabPath + '/')));
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  const pad = document.querySelector<HTMLElement>('.book-pad');
  if (pad) {
    if (path === '/') pad.setAttribute('data-home', '');
    else pad.removeAttribute('data-home');
  }
}

function bindNavFab() {
  if (fabCleanup) {
    fabCleanup();
    fabCleanup = null;
  }
  document.body.classList.remove('nav-open');
  const fab = document.querySelector<HTMLDetailsElement>('details.nav-fab');
  const scrim = document.querySelector<HTMLButtonElement>('[data-nav-scrim]');
  if (!fab) return;
  const lock = () => document.body.classList.toggle('nav-open', fab.open);
  const close = () => {
    fab.open = false;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && fab.open) fab.open = false;
  };
  fab.addEventListener('toggle', lock);
  scrim?.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  fabCleanup = () => {
    fab.removeEventListener('toggle', lock);
    scrim?.removeEventListener('click', close);
    document.removeEventListener('keydown', onKey);
  };
}

function setupContent(syncNow: boolean) {
  const controller = initContent();
  setupTurn(controller);
  if (controller) {
    controller.invalidateBitmaps();
  }
  syncRoute();
  updateMotionControl();
  if (syncNow) refreshPainting();
  if (syncNow) {
    window.setTimeout(() => {
      const current = getController();
      current?.warmBitmaps(() => {
        window.setTimeout(() => warmTurn(getController()), 60);
      });
    }, 320);
  }
}

function scheduleResume(token: number, delay = 160) {
  const wait = () => {
    if (token !== navToken) return;
    if (vtActive()) {
      requestAnimationFrame(wait);
      return;
    }
    window.setTimeout(() => {
      if (token !== navToken) return;
      const release = navRelease;
      navRelease = null;
      release?.();
      window.setTimeout(() => {
        if (token !== navToken) return;
        const current = getController();
        current?.warmBitmaps(() => {
          if (token === navToken) window.setTimeout(() => warmTurn(getController()), 60);
        });
      }, 240);
    }, delay);
  };
  requestAnimationFrame(wait);
}

function acquireNavPause() {
  if (!navRelease) navRelease = pausePainting();
}

function boot() {
  if (booted) return;
  booted = true;
  initNotebook();
  initTurn();
  bindHeader();
  syncTheme();
  bindNavFab();
  setupContent(true);
}

document.addEventListener('astro:before-preparation', () => {
  navToken++;
  acquireNavPause();
});

document.addEventListener('astro:after-swap', () => {
  const token = ++navToken;
  syncTheme();
  bindNavFab();
  setupContent(false);
  scheduleResume(token);
});

document.addEventListener('astro:page-load', () => {
  if (!booted) {
    boot();
    return;
  }
  syncTheme();
  syncRoute();
  updateMotionControl();
});

reducedMotion.addEventListener('change', (event) => {
  motion = !event.matches;
  setPaintingMotion(motion);
  updateMotionControl();
});

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
  if (storedMode()) return;
  applyTheme(event.matches ? 'dark' : 'light');
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}