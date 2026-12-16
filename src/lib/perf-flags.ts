import { PRODUCTION_TOKENS } from './production-tokens.mjs';

const envVariant = import.meta.env.PUBLIC_PERF_VARIANT;
const envStyle = import.meta.env.PUBLIC_VT_STYLE;
const envTempo = import.meta.env.PUBLIC_VT_TEMPO;
const envIndicator = import.meta.env.PUBLIC_NAV_INDICATOR;

const rawVariant = String(envVariant ?? '').trim();

export const perfTokens: string[] = rawVariant
  ? rawVariant.split(/[+, ]+/).filter(Boolean)
  : [...PRODUCTION_TOKENS];

export const hasFlag = (name: string): boolean => perfTokens.includes(name);
export const hasAnyFlag = (...names: string[]): boolean => names.some((name) => perfTokens.includes(name));

export const isMpaMode = hasFlag('mpa-vt');
export const isPreviewBuild = hasFlag('preview');

const scopeToken = perfTokens.find((token) => ['vt-main', 'vt-sheet', 'vt-root'].includes(token));
export const vtScope: 'main' | 'sheet' | 'root' = scopeToken ? (scopeToken.slice(3) as 'main' | 'sheet' | 'root') : 'main';

const styleToken = perfTokens.find((token) => token.startsWith('style-'));
const tempoToken = perfTokens.find((token) => token.startsWith('tempo-'));
const indicatorToken = perfTokens.find((token) => token.startsWith('ind-'));

export const vtStyle = String(envStyle || (styleToken ? styleToken.slice(6) : 'fade'));
export const vtTempo = String(envTempo || (tempoToken ? tempoToken.slice(6) : 'standard'));
export const navIndicator = String(envIndicator || (indicatorToken ? indicatorToken.slice(4) : 'slide'));

export const useCustomVt =
  isMpaMode ||
  isPreviewBuild ||
  hasAnyFlag('vtcustom', 'vt-main', 'vt-sheet', 'vt-root') ||
  Boolean(styleToken || tempoToken || indicatorToken);

export const useFontSubset = hasFlag('font-subset') || hasFlag('font-optional');
export const useFontPreload = hasFlag('font-preload') && useFontSubset;
export const useFontMetrics = hasFlag('font-metrics');
export const useCanvasPersist = hasFlag('canvas-persist');
export const useCanvasPause = hasFlag('canvas-pause');
export const useCanvasCache = hasFlag('canvas-cache');
export const useCanvasDeferStart = useCanvasPause || useCanvasCache;
export const useCanvasExclude = hasFlag('canvas-exclude');
export const useCanvasLight = hasFlag('canvas-light');

const navToken = perfTokens.find((token) => ['nav-chrome', 'nav-tabs', 'nav-merged'].includes(token));
export type NavScheme = 'chrome' | 'tabs' | 'merged';
export const navScheme: NavScheme = (navToken ? navToken.slice(4) : 'chrome') as NavScheme;

export type LightEngine = '2d' | 'gl' | 'css';
export const lightEngine: LightEngine = hasFlag('light-css') ? 'css' : hasFlag('light-gl') ? 'gl' : '2d';
export const useCssLight = lightEngine === 'css';
