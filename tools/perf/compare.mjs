import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = { files: [], detail: false };
  for (const a of argv) {
    if (a === '--detail') out.detail = true;
    else if (a === '--json') out.json = true;
    else out.files.push(a);
  }
  return out;
}

function median(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
function r(v, d = 1) {
  if (v == null) return null;
  const m = 10 ** d;
  return Math.round(v * m) / m;
}

const args = parseArgs(process.argv.slice(2));
const rows = [];
for (const file of args.files) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const meta = data.meta || {};
  const samples = (data.samples || []).filter((s) => s.summary && s.summary.ok);
  const total = (data.samples || []).length;
  const profiles = [...new Set((data.samples || []).map((s) => s.profile))];
  for (const profile of profiles) {
    const ps = samples.filter((s) => s.profile === profile);
    const val = (f) => ps.map((s) => s.summary[f]);
    const med = (f) => r(median(val(f)), 2);
    const row = {
      file: path.basename(file, '.json'),
      tokens: meta.env?.publicPerfVariant || meta.env?.variant || '',
      profile,
      n: ps.length,
      total,
      reveal: med('firstContentRevealMs'),
      vtEnd: med('vtEndMs'),
      transition: med('transitionMs'),
      swap: med('afterSwapMs'),
      prep: med('afterPreparationMs'),
      maxGap: med('maxFrameGapMs'),
      meanGap: med('frameMeanIntervalMs'),
      frames: med('frameCountTransition'),
      lf50: med('longFrames50'),
      loafN: med('loafCountTransition'),
      loafMax: med('loafMaxDurationMs'),
      cls: med('layoutShiftSum'),
      canvasIdle: med('canvasIdleMeanMs'),
      canvasDuringTotal: med('canvasDuringTotalMs'),
      canvasDuringMax: med('canvasDuringMaxMs'),
      swapToVt: med('swapToVtAnimStartMs'),
      navFontN: med('navFontCount'),
      navFontB: med('navFontBytes'),
      prefetchHit: r(ps.filter((s) => s.summary.prefetchHit).length / Math.max(1, ps.length), 2),
      prefetchReuse: r(ps.filter((s) => s.summary.prefetchReuse).length / Math.max(1, ps.length), 2),
      prefetchBefore: med('targetPrefetchBeforeCount'),
      prefetchDuring: med('prefetchDuringCount'),
      navBytes: med('navTransferBytes'),
      htmlMs: r(median(ps.map((s) => s.summary.htmlRequest?.finishMs)), 1),
      pathOk: ps.filter((s) => s.summary.pathOk).length + '/' + ps.length,
    };
    rows.push(row);
  }
}

if (args.json) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const cols = ['file', 'profile', 'n/total', 'reveal', 'swap', 'vtEnd', 'maxGap', 'lf50', 'loafN', 'loafMax', 'canvasIdle', 'canvasDuringTotal', 'cls', 'navFontN', 'navFontB', 'prefetchHit', 'prefetchReuse', 'htmlMs', 'pathOk'];
  const header = cols.join('\t');
  console.log(header);
  for (const row of rows) {
    console.log([
      row.file, row.profile, row.n + '/' + row.total, row.reveal, row.swap, row.vtEnd, row.maxGap, row.lf50,
      row.loafN, row.loafMax, row.canvasIdle, row.canvasDuringTotal, row.cls, row.navFontN, row.navFontB, row.prefetchHit, row.prefetchReuse, row.htmlMs, row.pathOk,
    ].join('\t'));
  }
}

if (args.detail) {
  for (const file of args.files) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log('\n### ' + path.basename(file));
    const groups = new Map();
    for (const s of data.samples || []) {
      if (!s.summary || !s.summary.ok) continue;
      const k = s.profile + ' | ' + s.caseId;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    for (const [k, list] of groups) {
      const sum = (f) => r(median(list.map((s) => s.summary[f])), 2);
      console.log(k, 'reveal=' + sum('firstContentRevealMs'), 'maxGap=' + sum('maxFrameGapMs'), 'loaf=' + sum('loafCountTransition') + '/' + sum('loafMaxDurationMs'), 'canvas=' + sum('canvasIdleMeanMs') + '/' + sum('canvasDuringTotalMs'), 'cls=' + sum('layoutShiftSum'), 'fonts=' + sum('navFontCount') + '/' + sum('navFontBytes'), 'prefetch=' + list.filter((s) => s.summary.prefetchHit).length + '/' + list.filter((s) => s.summary.prefetchReuse).length + '/' + list.length, 'html=' + r(median(list.map((s) => s.summary.htmlRequest?.finishMs)), 1));
    }
  }
}
