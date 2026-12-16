import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOUNDATION_TOKENS } from './prototype-stack.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1];
    if (v !== undefined && !v.startsWith('--')) { out[k] = v; i++; } else out[k] = true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const baseStyle = args['base-style'] || 'crossfade';
const baseTempo = args['base-tempo'] || 'standard';
const baseIndicator = args['base-indicator'] || 'slide';
const profiles = args.profiles || 'desktop-slow,mobile-slow';
const cases = args.cases || 'home-archive,article-blog';
const rounds = String(args.rounds || 2);
const concurrency = String(args.concurrency || 2);
const only = args.only ? new Set(String(args.only).split(',')) : null;

const tokens = FOUNDATION_TOKENS.join('+');
const combos = [
  { name: 'style-fade', style: 'fade', tempo: baseTempo, indicator: baseIndicator, group: 'style' },
  { name: 'style-crossfade', style: 'crossfade', tempo: baseTempo, indicator: baseIndicator, group: 'style' },
  { name: 'style-slide', style: 'slide', tempo: baseTempo, indicator: baseIndicator, group: 'style' },
  { name: 'style-paper', style: 'paper', tempo: baseTempo, indicator: baseIndicator, group: 'style' },
  { name: 'tempo-quick', style: baseStyle, tempo: 'quick', indicator: baseIndicator, group: 'tempo' },
  { name: 'tempo-standard', style: baseStyle, tempo: 'standard', indicator: baseIndicator, group: 'tempo' },
  { name: 'tempo-gentle', style: baseStyle, tempo: 'gentle', indicator: baseIndicator, group: 'tempo' },
  { name: 'indicator-instant', style: baseStyle, tempo: baseTempo, indicator: 'instant', group: 'indicator' },
  { name: 'indicator-fade', style: baseStyle, tempo: baseTempo, indicator: 'fade', group: 'indicator' },
  { name: 'indicator-slide', style: baseStyle, tempo: baseTempo, indicator: 'slide', group: 'indicator' },
];

const outDir = path.join(ROOT, 'perf-results/preferences');
fs.mkdirSync(outDir, { recursive: true });
let port = 4800;
for (const combo of combos) {
  if (only && !only.has(combo.name)) continue;
  const variantName = 'pref-' + combo.name;
  const measureArgs = [
    path.join(__dirname, 'run-variant.mjs'),
    variantName,
    '--variant', tokens,
    '--style', combo.style,
    '--tempo', combo.tempo,
    '--indicator', combo.indicator,
    '--measure',
    '--profiles', profiles,
    '--cases', cases,
    '--rounds', rounds,
    '--concurrency', concurrency,
    '--port', String(port++),
    '--out', path.join(outDir, combo.name + '.json'),
    '--label', combo.name + ' (' + combo.style + '/' + combo.tempo + '/' + combo.indicator + ')',
  ];
  console.log('[preferences] ' + combo.name + ' style=' + combo.style + ' tempo=' + combo.tempo + ' indicator=' + combo.indicator);
  const res = spawnSync(process.execPath, measureArgs, { cwd: ROOT, env: process.env, encoding: 'utf8' });
  if (res.stdout) process.stdout.write(res.stdout.split('\n').slice(-3).join('\n') + '\n');
  if (res.status !== 0) {
    console.error(res.stderr || res.stdout);
    process.exit(res.status || 1);
  }
}
console.log('PREFERENCES_DONE');
