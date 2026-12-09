const root = document.documentElement;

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

let unbind = () => {};

function bindChrome() {
  unbind();
  syncTheme();

  const toggle = document.querySelector<HTMLButtonElement>('[data-theme-toggle]');
  const onToggle = () => {
    const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem('hong:theme', next);
    } catch {
      /* ignore */
    }
    applyTheme(next);
  };
  toggle?.addEventListener('click', onToggle);

  const fab = document.querySelector<HTMLDetailsElement>('details.nav-fab');
  const scrim = document.querySelector<HTMLButtonElement>('[data-nav-scrim]');
  const lock = () => document.body.classList.toggle('nav-open', Boolean(fab?.open));
  const close = () => {
    if (fab) fab.open = false;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && fab?.open) fab.open = false;
  };
  fab?.addEventListener('toggle', lock);
  scrim?.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  unbind = () => {
    toggle?.removeEventListener('click', onToggle);
    fab?.removeEventListener('toggle', lock);
    scrim?.removeEventListener('click', close);
    document.removeEventListener('keydown', onKey);
  };
}

bindChrome();

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
  if (storedMode()) return;
  applyTheme(event.matches ? 'dark' : 'light');
});

/* ClientRouter replaces the document and drops data-theme. Restore it before
   the new view-transition snapshot, then rebind controls on the new nodes. */
document.addEventListener('astro:after-swap', syncTheme);
document.addEventListener('astro:page-load', bindChrome);
