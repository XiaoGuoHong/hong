// Production feature tokens. Kept in a plain .mjs file so astro.config.mjs
// and the client/server flag module read the same list at build time.
export const PRODUCTION_TOKENS = [
  'vt-main',
  'canvas-cache',
  'font-subset',
  'font-preload',
  'prefetch-none',
  'style-crossfade',
  'tempo-standard',
  'ind-fade',
  'light-gl',
  'nav-chrome',
];
