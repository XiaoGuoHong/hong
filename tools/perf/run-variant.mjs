import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
    else out[key] = true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const name = args._[0] || args.name;
if (!name) {
  console.error('Usage: node tools/perf/run-variant.mjs <name> --variant <tokens> [--style fade] [--tempo standard] [--indicator slide] [--measure --profiles ... --cases ... --rounds 2]');
  process.exit(1);
}
const tokens = args.variant || 'baseline';
const variantDir = path.join(ROOT, 'perf/variants', name);
const distDir = path.join(variantDir, 'dist');
const logPath = path.join(variantDir, 'build.log');
fs.mkdirSync(variantDir, { recursive: true });

const buildEnv = {
  ...process.env,
  ASTRO_TELEMETRY_DISABLED: '1',
  PUBLIC_PERF_VARIANT: tokens === 'baseline' ? 'baseline' : tokens,
  PERF_OUT_DIR: distDir,
};
if (args.style) buildEnv.PUBLIC_VT_STYLE = args.style;
if (args.tempo) buildEnv.PUBLIC_VT_TEMPO = args.tempo;
if (args.indicator) buildEnv.PUBLIC_NAV_INDICATOR = args.indicator;

if (!args['skip-build']) {
  const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
  const res = spawnSync(process.execPath, [astroBin, 'build'], { cwd: ROOT, env: buildEnv, encoding: 'utf8' });
  fs.writeFileSync(logPath, (res.stdout || '') + (res.stderr || ''));
  if (res.status !== 0) {
    console.error('Build failed for ' + name + ':');
    console.error(fs.readFileSync(logPath, 'utf8').split('\n').slice(-25).join('\n'));
    process.exit(1);
  }
  console.log('[variant] built ' + name + ' tokens=' + tokens + (args.style ? ' style=' + args.style : '') + (args.tempo ? ' tempo=' + args.tempo : '') + (args.indicator ? ' indicator=' + args.indicator : ''));
}

if (args['light-bench']) {
  const benchArgs = [
    path.join(__dirname, 'light-bench.mjs'),
    '--variant', name,
    '--label', args.label || name,
    '--dist', distDir,
    '--out', path.resolve(ROOT, args.out || `perf-results/light/${name}.json`),
    '--profiles', args.profiles || 'desktop-slow,mobile-slow',
    '--curve-sec', String(args['curve-sec'] || 60),
  ];
  if (args['skip-behavior']) benchArgs.push('--skip-behavior');
  if (args['no-shots']) benchArgs.push('--no-shots');
  const res = spawnSync(process.execPath, benchArgs, {
    cwd: ROOT,
    env: { ...process.env, PERF_OUT_DIR: distDir, PUBLIC_PERF_VARIANT: tokens },
    stdio: 'inherit',
  });
  if (res.status !== 0) process.exit(res.status || 1);
}

if (args.measure) {
  const outPath = path.resolve(ROOT, args.out || `perf-results/variants/${name}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const measureArgs = [
    path.join(__dirname, 'measure.mjs'),
    '--run', name,
    '--label', args.label || name,
    '--out', outPath,
    '--profiles', args.profiles || 'desktop-slow,mobile-slow',
    '--cases', args.cases || 'home-archive,article-blog,tags-search',
    '--rounds', String(args.rounds || 2),
    '--concurrency', String(args.concurrency || 2),
    '--port', String(args.port || (4500 + Math.floor(Math.random() * 300))),
  ];
  if (args.hover) measureArgs.push('--hover', String(args.hover));
  if (args.trace) measureArgs.push('--trace', String(args.trace), '--traceDir', path.join(ROOT, 'perf-results/traces', name));
  const measureEnv = { ...process.env, PERF_OUT_DIR: distDir, PUBLIC_PERF_VARIANT: tokens, ...(args.style ? { PUBLIC_VT_STYLE: args.style } : {}), ...(args.tempo ? { PUBLIC_VT_TEMPO: args.tempo } : {}), ...(args.indicator ? { PUBLIC_NAV_INDICATOR: args.indicator } : {}) };
  const logFile = path.join(variantDir, 'measure.log');
  const res = spawnSync(process.execPath, measureArgs, { cwd: ROOT, env: measureEnv, encoding: 'utf8' });
  fs.writeFileSync(logFile, (res.stdout || '') + (res.stderr || ''));
  const lines = (res.stdout || '').trim().split('\n');
  console.log(lines.slice(-3).join('\n'));
  if (res.status !== 0) process.exit(res.status || 1);
}
