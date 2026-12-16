export const PROFILES = {
  'desktop-slow': {
    id: 'desktop-slow',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    cpu: 4,
    network: 'slow4g',
  },
  'desktop-fast': {
    id: 'desktop-fast',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    cpu: 4,
    network: 'none',
  },
  'mobile-slow': {
    id: 'mobile-slow',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    cpu: 6,
    network: 'slow4g',
  },
  'mobile-fast': {
    id: 'mobile-fast',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    cpu: 6,
    network: 'none',
  },
};

export const NETWORK_PROFILES = {
  slow4g: { latency: 150, downloadThroughput: 204800, uploadThroughput: 93750 },
  none: { latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
};

export const CASES = [
  {
    id: 'home-archive',
    start: '/',
    action: 'click',
    href: '/archive',
    prefer: ['.book-list a', 'header a', '.nav-fab__menu a'],
    expectPath: '/archive',
  },
  {
    id: 'home-article',
    start: '/',
    action: 'click',
    href: '/blog/example',
    prefer: ['.book-list a', 'header a', '.nav-fab__menu a'],
    expectPath: '/blog/example',
  },
  {
    id: 'archive-article',
    start: '/archive',
    action: 'click',
    href: '/blog/example',
    prefer: ['.timeline a', '.book-turn a', '.book-tabs a'],
    expectPath: '/blog/example',
  },
  {
    id: 'article-blog',
    start: '/blog/example',
    action: 'click',
    href: '/blog',
    prefer: ['.doc .back a', '.book-turn a', '.book-tabs a'],
    expectPath: '/blog',
  },
  {
    id: 'blog-tags',
    start: '/blog',
    action: 'click',
    href: '/tags',
    prefer: ['header .topbar__nav a', '.book-tabs a', '.nav-fab__menu a'],
    expectPath: '/tags',
  },
  {
    id: 'tags-search',
    start: '/tags',
    action: 'click',
    href: '/search',
    prefer: ['header .topbar__actions a', '.book-list a', '.nav-fab__menu a'],
    expectPath: '/search',
  },
  {
    id: 'search-about',
    start: '/search',
    action: 'click',
    href: '/about',
    prefer: ['header .topbar__nav a', '.book-tabs a', '.nav-fab__menu a'],
    expectPath: '/about',
  },
  {
    id: 'about-home',
    start: '/about',
    action: 'click',
    href: '/',
    prefer: ['header .topbar__brand', 'header .topbar__nav a', '.book-tabs a', '.nav-fab__menu a'],
    expectPath: '/',
  },
  {
    id: '404-home',
    start: '/404.html',
    action: 'click',
    href: '/',
    prefer: ['.doc a'],
    expectPath: '/',
  },
  {
    id: 'back-archive',
    start: '/',
    action: 'traverse',
    traverse: 'back',
    setup: [
      { click: '/archive', prefer: ['.book-list a', 'header a', '.nav-fab__menu a'] },
      { click: '/blog/example', prefer: ['.timeline a', '.book-turn a'] },
    ],
    expectPath: '/archive',
  },
  {
    id: 'forward-article',
    start: '/',
    action: 'traverse',
    traverse: 'forward',
    setup: [
      { click: '/archive', prefer: ['.book-list a', 'header a', '.nav-fab__menu a'] },
      { click: '/blog/example', prefer: ['.timeline a', '.book-turn a'] },
      { traverse: 'back' },
    ],
    expectPath: '/blog/example',
  },
];

export function resolveCases(arg) {
  if (!arg || arg === 'all') return CASES;
  const ids = arg.split(',').map((s) => s.trim()).filter(Boolean);
  const out = ids.map((id) => {
    const found = CASES.find((c) => c.id === id);
    if (!found) throw new Error('Unknown case: ' + id);
    return found;
  });
  return out;
}

export function resolveProfiles(arg) {
  if (!arg || arg === 'all') return Object.values(PROFILES);
  const ids = arg.split(',').map((s) => s.trim()).filter(Boolean);
  return ids.map((id) => {
    const found = PROFILES[id];
    if (!found) throw new Error('Unknown profile: ' + id);
    return found;
  });
}
