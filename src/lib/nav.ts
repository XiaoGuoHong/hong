export const navItems = [
  {
    href: '',
    label: '主页',
    icon: 'home',
    current: (path: string) => path === '/',
  },
  {
    href: 'blog',
    label: '文章',
    icon: 'article',
    current: (path: string) => path === '/blog' || path.startsWith('/blog/'),
  },
  {
    href: 'archive',
    label: '归档',
    icon: 'archive',
    current: (path: string) => path === '/archive',
  },
  {
    href: 'tags',
    label: '标签',
    icon: 'tag',
    current: (path: string) => path === '/tags',
  },
  {
    href: 'projects',
    label: '作品',
    icon: 'works',
    current: (path: string) => path === '/projects' || path.startsWith('/projects/'),
  },
  {
    href: 'about',
    label: '关于',
    icon: 'person',
    current: (path: string) => path === '/about',
  },
] as const;

export type NavIcon = (typeof navItems)[number]['icon'];
