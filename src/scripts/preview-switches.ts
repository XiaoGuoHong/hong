const STORAGE_KEY = 'hong:vt-preview';
const STYLES = new Set(['fade', 'crossfade', 'slide', 'paper']);
const TEMPOS = new Set(['quick', 'standard', 'gentle']);
const INDICATORS = new Set(['instant', 'fade', 'slide']);

interface PreviewPrefs {
  vt?: string;
  tempo?: string;
  indicator?: string;
}

function readUrlPrefs(): PreviewPrefs | null {
  const params = new URLSearchParams(window.location.search);
  const prefs: PreviewPrefs = {};
  const vt = params.get('vt');
  const tempo = params.get('tempo');
  const indicator = params.get('indicator');
  if (vt && STYLES.has(vt)) prefs.vt = vt;
  if (tempo && TEMPOS.has(tempo)) prefs.tempo = tempo;
  if (indicator && INDICATORS.has(indicator)) prefs.indicator = indicator;
  return Object.keys(prefs).length ? prefs : null;
}

function readStoredPrefs(): PreviewPrefs {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PreviewPrefs;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePrefs(prefs: PreviewPrefs) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

function applyPreviewPrefs() {
  const fromUrl = readUrlPrefs();
  if (fromUrl) savePrefs({ ...readStoredPrefs(), ...fromUrl });
  const prefs = { ...readStoredPrefs(), ...(fromUrl ?? {}) };
  const root = document.documentElement;
  if (prefs.vt && STYLES.has(prefs.vt)) root.setAttribute('data-vt-style', prefs.vt);
  if (prefs.tempo && TEMPOS.has(prefs.tempo)) root.setAttribute('data-vt-tempo', prefs.tempo);
  if (prefs.indicator && INDICATORS.has(prefs.indicator)) root.setAttribute('data-nav-indicator', prefs.indicator);
}

applyPreviewPrefs();
document.addEventListener('astro:after-swap', applyPreviewPrefs);
document.addEventListener('astro:page-load', applyPreviewPrefs);
window.addEventListener('pageshow', applyPreviewPrefs);
