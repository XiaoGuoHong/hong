import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { pageUrl } from '../lib/paths';
import { site } from '../lib/site';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** Absolute when `SITE` is set at build time; otherwise a root-relative path. */
function feedLink(siteUrl: URL | undefined, path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (!siteUrl) return normalized;
  return new URL(normalized, siteUrl).href;
}

export const GET: APIRoute = async ({ site: siteUrl }) => {
  const posts = (await getCollection('blog')).sort(
    (a, b) => b.data.date.valueOf() - a.data.date.valueOf(),
  );
  const updated = posts[0]?.data.date ?? new Date(0);
  const items = posts
    .map((post) => {
      const link = feedLink(siteUrl, pageUrl(`blog/${post.id}`));
      const description = post.data.example ? `示例。${post.data.description}` : post.data.description;
      const category = post.data.example ? '\n      <category>示例</category>' : '';
      return `    <item>
      <title>${escapeXml(post.data.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid>${escapeXml(link)}</guid>
      <pubDate>${post.data.date.toUTCString()}</pubDate>
      <description>${escapeXml(description)}</description>${category}
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(`${site.name} 的文章`)}</title>
    <link>${escapeXml(feedLink(siteUrl, pageUrl()))}</link>
    <description>${escapeXml(site.description)}</description>
    <language>zh-CN</language>
    <lastBuildDate>${updated.toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
    },
  });
};
