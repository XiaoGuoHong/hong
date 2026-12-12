const root = document.documentElement;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let notebook = root.dataset.notebook ?? '';
let motion = !reducedMotion.matches;
let stopPainting: (() => void) | undefined;

async function showNotebook() {
  stopPainting?.();
  stopPainting = undefined;
  if (notebook) root.dataset.notebook = notebook;
  else delete root.dataset.notebook;

  document.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.layout === notebook));
  });
  const control = document.querySelector<HTMLButtonElement>('[data-motion]');
  if (control) {
    control.hidden = !notebook || (notebook === 'C' && !document.querySelector('.book-home'));
    control.textContent = motion ? '暂停渐变' : '播放渐变';
  }

  const stage = document.querySelector<HTMLElement>('.notebook');
  if (!notebook || !stage) return;
  const { paintNotebook } = await import('./notebook');
  if (!stage.isConnected || !notebook || stopPainting) return;
  stopPainting = paintNotebook(stage, notebook, motion);
}

function bindPicker() {
  const picker = document.querySelector<HTMLDetailsElement>('.theme-picker')!;
  const summary = picker.querySelector('summary')!;
  const events = new AbortController();
  const { signal } = events;
  picker.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    if (button.hasAttribute('data-motion')) {
      motion = !motion;
    } else {
      notebook = button.dataset.layout ?? '';
      try {
        if (notebook) localStorage.setItem('hong:notebook', notebook);
        else localStorage.removeItem('hong:notebook');
      } catch {
        // With storage disabled the choice still survives client-side navigation.
      }
    }
    picker.open = false;
    summary.focus({ preventScroll: true });
    showNotebook();
  }, { signal });
  const dismiss = (event: Event) => {
    if (picker.open && !picker.contains(event.target as Node)) picker.open = false;
  };
  document.addEventListener('pointerdown', dismiss, { signal });
  document.addEventListener('focusin', dismiss, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && picker.open) {
      picker.open = false;
      summary.focus();
    }
  }, { signal });
  return () => events.abort();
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

let unbind = () => {};

function bindChrome() {
  unbind();
  syncTheme();
  const unbindPicker = bindPicker();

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
    unbindPicker();
    toggle?.removeEventListener('click', onToggle);
    fab?.removeEventListener('toggle', lock);
    scrim?.removeEventListener('click', close);
    document.removeEventListener('keydown', onKey);
  };
}

bindChrome();
showNotebook();

reducedMotion.addEventListener('change', (event) => {
  motion = !event.matches;
  showNotebook();
});

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
  if (storedMode()) return;
  applyTheme(event.matches ? 'dark' : 'light');
});

/* ClientRouter replaces the document and drops data-theme. Restore it before
   the new view-transition snapshot, then rebind controls on the new nodes. */
document.addEventListener('astro:after-swap', () => {
  syncTheme();
  showNotebook();
});
document.addEventListener('astro:page-load', bindChrome);
