export const navItems = [
  {
    id: 'home',
    href: '',
    label: '主页',
    tabLabel: '封面',
    icon: 'home',
    tint: 'amber',
    bookmark: true,
    current: (path: string) => path === '/',
  },
  {
    id: 'blog',
    href: 'blog',
    label: '文章',
    tabLabel: '笔记',
    icon: 'article',
    tint: 'orange',
    bookmark: true,
    current: (path: string) => path === '/blog' || path.startsWith('/blog/'),
  },
  {
    id: 'archive',
    href: 'archive',
    label: '归档',
    tabLabel: '归档',
    icon: 'archive',
    tint: 'blue',
    bookmark: true,
    shortcutTitle: '文章归档',
    current: (path: string) => path === '/archive',
  },
  {
    id: 'tags',
    href: 'tags',
    label: '标签',
    tabLabel: '标签',
    icon: 'tag',
    tint: 'butter',
    bookmark: false,
    shortcutTitle: '标签索引',
    current: (path: string) => path === '/tags',
  },
  {
    id: 'projects',
    href: 'projects',
    label: '作品',
    tabLabel: '作品',
    icon: 'works',
    tint: 'rose',
    bookmark: false,
    shortcutTitle: '个人作品',
    current: (path: string) => path === '/projects' || path.startsWith('/projects/'),
  },
  {
    id: 'about',
    href: 'about',
    label: '关于',
    tabLabel: '关于',
    icon: 'person',
    tint: 'green',
    bookmark: true,
    shortcutTitle: '关于 Hong',
    current: (path: string) => path === '/about',
  },
] as const;

export const utilityNav = [
  {
    id: 'rss',
    href: 'rss.xml',
    label: 'RSS 订阅',
    icon: 'rss',
    external: true,
  },
  {
    id: 'search',
    href: 'search',
    label: '搜索',
    icon: 'search',
    current: (path: string) => path === '/search',
  },
] as const;

export const bookmarkTabs = navItems.filter((item) => item.bookmark);

export const homeShortcuts = [
  ...navItems
    .filter((item) => 'shortcutTitle' in item)
    .map((item) => ({
      href: item.href,
      title: item.shortcutTitle,
      icon: item.icon,
    })),
  { href: 'search', title: '站内搜索', icon: 'search' as const },
] as const;

export type NavIcon = (typeof navItems)[number]['icon'] | (typeof utilityNav)[number]['icon'];
