// Shared prototype foundation stack. Updated after prototype measurements
// settle on the recommended combination; preview switches layer style,
// tempo and indicator choices on top of it.
export const FOUNDATION_TOKENS = [
  'vt-main',
  'font-subset',
  'font-preload',
  'canvas-cache',
  'prefetch-none',
  'light-gl',
  'nav-chrome',
];

export const PREVIEW_TOKENS = [
  'preview',
  ...FOUNDATION_TOKENS,
  'style-crossfade',
  'tempo-standard',
  'ind-fade',
];
