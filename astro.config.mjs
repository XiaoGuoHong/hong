// @ts-check
import { defineConfig } from 'astro/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTION_TOKENS } from './src/lib/production-tokens.mjs';

// Deployed at the domain root (Cloudflare Pages, or GitHub Pages on a user
// site / custom domain). For a GitHub *project* site, set:
//   site: 'https://<user>.github.io',
//   base: '/hong',
// Internal links already go through import.meta.env.BASE_URL.
const site = process.env.SITE || undefined;
const rootDir = path.dirname(fileURLToPath(import.meta.url));
const envTokens = String(process.env.PUBLIC_PERF_VARIANT || '')
  .split(/[+, ]+/)
  .filter(Boolean);
const variantTokens = envTokens.length ? envTokens : PRODUCTION_TOKENS;

function prefetchConfig() {
  if (variantTokens.includes('mpa-vt') || variantTokens.includes('prefetch-none')) return false;
  if (variantTokens.includes('prefetch-viewport')) return { prefetchAll: true, defaultStrategy: 'viewport' };
  if (variantTokens.includes('prefetch-load')) return { prefetchAll: true, defaultStrategy: 'load' };
  if (variantTokens.includes('prefetch-tap')) return { prefetchAll: true, defaultStrategy: 'tap' };
  if (variantTokens.includes('prefetch-selective')) return { prefetchAll: false, defaultStrategy: 'hover' };
  return undefined;
}

function fontAlias() {
  const optional = variantTokens.includes('font-optional');
  const subset = variantTokens.includes('font-subset') || optional;
  if (!subset) return undefined;
  const suffix = optional ? 'optional-' : '';
  return [
    {
      find: /^lxgw-wenkai-webfont\/lxgwwenkai-regular\.css$/,
      replacement: path.join(rootDir, 'src/styles', `fonts-subset-${suffix}regular.css`),
    },
    {
      find: /^lxgw-wenkai-webfont\/lxgwwenkai-bold\.css$/,
      replacement: path.join(rootDir, 'src/styles', `fonts-subset-${suffix}bold.css`),
    },
  ];
}

const prefetch = prefetchConfig();
const aliases = fontAlias();

export default defineConfig({
  ...(site ? { site } : {}),
  outDir: process.env.PERF_OUT_DIR || './dist',
  ...(prefetch !== undefined ? { prefetch } : {}),
  ...(aliases ? { vite: { resolve: { alias: aliases } } } : {}),
  compressHTML: true,
  markdown: {
    shikiConfig: {
      themes: {
        light: 'github-light',
        dark: 'github-dark',
      },
      defaultColor: 'light',
    },
  },
});
