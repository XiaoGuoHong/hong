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

applyTheme(storedMode() ?? resolvedTheme());

document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
  const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem('hong:theme', next);
  } catch {
    /* ignore */
  }
  applyTheme(next);
});

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
  if (storedMode()) return;
  applyTheme(event.matches ? 'dark' : 'light');
});

const fab = document.querySelector<HTMLDetailsElement>('details.nav-fab');
const scrim = document.querySelector<HTMLButtonElement>('[data-nav-scrim]');
if (fab) {
  const lock = () => document.body.classList.toggle('nav-open', fab.open);
  fab.addEventListener('toggle', lock);
  scrim?.addEventListener('click', () => {
    fab.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && fab.open) fab.open = false;
  });
}
