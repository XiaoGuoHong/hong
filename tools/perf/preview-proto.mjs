import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOUNDATION_TOKENS, PREVIEW_TOKENS } from './prototype-stack.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const port = Number(process.argv[2] || 4402);
const outDir = path.join(ROOT, 'perf/variants/preview/dist');
const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');

const buildEnv = {
  ...process.env,
  ASTRO_TELEMETRY_DISABLED: '1',
  PUBLIC_PERF_VARIANT: PREVIEW_TOKENS.join('+'),
  PERF_OUT_DIR: outDir,
};

fs.mkdirSync(path.dirname(outDir), { recursive: true });
console.log('[preview] building preview prototype: ' + PREVIEW_TOKENS.join('+'));
const build = spawnSync(process.execPath, [astroBin, 'build'], { cwd: ROOT, env: buildEnv, encoding: 'utf8' });
if (build.status !== 0) {
  console.error(build.stdout + build.stderr);
  process.exit(1);
}

const server = spawn(process.execPath, [astroBin, 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: ROOT,
  env: { ...buildEnv },
  stdio: 'inherit',
});

console.log(`
[preview] http://127.0.0.1:${port}/
  default:   http://127.0.0.1:${port}/
  fade:      http://127.0.0.1:${port}/?vt=fade
  crossfade: http://127.0.0.1:${port}/?vt=crossfade
  slide:     http://127.0.0.1:${port}/?vt=slide
  paper:     http://127.0.0.1:${port}/?vt=paper
  tempo:     add &tempo=quick | &tempo=standard | &tempo=gentle
  indicator: add &indicator=instant | &indicator=fade | &indicator=slide
  example:   http://127.0.0.1:${port}/?vt=paper&tempo=gentle&indicator=fade
Open a URL once; the choice is stored in sessionStorage for later in-site navigation.
`);

process.on('SIGINT', () => { server.kill('SIGTERM'); process.exit(0); });
process.on('SIGTERM', () => { server.kill('SIGTERM'); process.exit(0); });
