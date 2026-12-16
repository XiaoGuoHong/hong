import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';

function parseArgs(argv) {
  const out = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') { out.out = argv[++i]; continue; }
    out.files.push(a);
  }
  return out;
}

function readTrace(file) {
  const buf = fs.readFileSync(file);
  const json = file.endsWith('.gz') ? zlib.gunzipSync(buf) : buf;
  return JSON.parse(json.toString('utf8')).traceEvents || [];
}

function baseName(url) {
  if (!url) return '';
  try { return String(url).split(/[\\/]/).pop(); } catch { return String(url); }
}

function clip(e, a, b) {
  const s = Math.max(e.ts, a);
  const t = Math.min(e.ts + (e.dur || 0), b);
  return Math.max(0, t - s);
}

function analyze(file) {
  const events = readTrace(file);
  const marks = events.filter((e) => e.cat === 'blink.user_timing' && typeof e.name === 'string' && e.name.startsWith('hong:'));
  marks.sort((a, b) => a.ts - b.ts);
  const startMark = marks.find((m) => m.name === 'hong:start');
  if (!startMark) return { file, error: 'no hong:start mark' };
  const pid = startMark.pid;
  const tid = startMark.tid;
  const t0 = startMark.ts;
  const markMap = {};
  for (const m of marks) if (m.ts >= t0 - 1000) markMap[m.name.replace('hong:', '')] = Math.round((m.ts - t0) / 100) / 10;
  const vtEndRel = markMap['vt-end'];
  const revealRel = markMap['reveal'];
  const windowEnd = t0 + (vtEndRel != null ? vtEndRel : (revealRel != null ? revealRel : 1000) + 500) * 1000;
  // markMap values are milliseconds relative to click
  const mainEvents = events.filter((e) => e.pid === pid && e.tid === tid && e.ph === 'X' && typeof e.dur === 'number');

  const phaseMarks = [
    ['start', 0],
    ['before-prep', markMap['astro:before-preparation']],
    ['after-prep', markMap['astro:after-preparation']],
    ['before-swap', markMap['astro:before-swap']],
    ['after-swap', markMap['astro:after-swap']],
    ['page-load', markMap['astro:page-load']],
    ['vt-anim-start', markMap['vt-anim-start']],
    ['reveal', markMap['reveal']],
    ['vt-end', markMap['vt-end']],
  ].filter(([, rel]) => rel != null);
  const phases = [];
  for (let i = 0; i + 1 < phaseMarks.length; i++) {
    const a = t0 + phaseMarks[i][1] * 1000;
    const b = t0 + phaseMarks[i + 1][1] * 1000;
    if (b <= a) continue;
    const tasks = mainEvents.filter((e) => e.name === 'RunTask' && e.ts < b && e.ts + e.dur > a);
    const busy = tasks.reduce((sum, e) => sum + clip(e, a, b), 0);
    const calls = new Map();
    for (const e of mainEvents) {
      if (e.name !== 'FunctionCall' || e.ts >= b || e.ts + e.dur <= a) continue;
      const d = e.args?.data || {};
      const key = (d.functionName || '(anonymous)') + ' @ ' + baseName(d.url);
      const cur = calls.get(key) || { key, ms: 0, count: 0 };
      cur.ms += clip(e, a, b) / 1000;
      cur.count++;
      calls.set(key, cur);
    }
    const paints = mainEvents.filter((e) => (e.name === 'Paint' || e.name === 'UpdateLayoutTree' || e.name === 'Layout' || e.name === 'PrePaint') && e.ts < b && e.ts + e.dur > a)
      .reduce((sum, e) => sum + clip(e, a, b) / 1000, 0);
    phases.push({
      phase: phaseMarks[i][0] + ' → ' + phaseMarks[i + 1][0],
      fromMs: phaseMarks[i][1],
      toMs: phaseMarks[i + 1][1],
      busyMs: Math.round(busy / 100) / 10,
      taskCount: tasks.length,
      maxTaskMs: tasks.length ? Math.round(Math.max(...tasks.map((e) => clip(e, a, b))) / 100) / 10 : 0,
      paintLayoutMs: Math.round(paints * 10) / 10,
      topFunctions: [...calls.values()].sort((x, y) => y.ms - x.ms).slice(0, 5).map((v) => ({ ...v, ms: Math.round(v.ms * 10) / 10 })),
    });
  }

  function aggregate(filterFn, keyFn) {
    const map = new Map();
    for (const e of mainEvents) {
      if (e.ts >= windowEnd || e.ts + e.dur <= t0) continue;
      if (filterFn && !filterFn(e)) continue;
      const key = keyFn(e);
      const cur = map.get(key) || { key, ms: 0, count: 0, maxMs: 0 };
      const d = clip(e, t0, windowEnd) / 1000;
      cur.ms += d;
      cur.count++;
      if (d > cur.maxMs) cur.maxMs = d;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.ms - a.ms);
  }

  const fnCalls = aggregate((e) => e.name === 'FunctionCall', (e) => {
    const d = e.args?.data || {};
    return (d.functionName || '(anonymous)') + ' @ ' + baseName(d.url) + ':' + (d.lineNumber ?? '');
  }).slice(0, 25).map((v) => ({ ...v, ms: Math.round(v.ms * 10) / 10, maxMs: Math.round(v.maxMs * 10) / 10 }));

  const topNames = aggregate(null, (e) => e.name).slice(0, 35).map((v) => ({ ...v, ms: Math.round(v.ms * 10) / 10, maxMs: Math.round(v.maxMs * 10) / 10 }));
  const runTasksInWindow = mainEvents.filter((e) => e.name === 'RunTask' && e.ts < windowEnd && e.ts + e.dur > t0);
  const totalMainBusyMs = runTasksInWindow.reduce((sum, e) => sum + clip(e, t0, windowEnd), 0) / 1000;
  const longTasks = runTasksInWindow.map((e) => ({ startMs: Math.round((e.ts - t0) / 100) / 10, durMs: Math.round(clip(e, t0, windowEnd) / 100) / 10 })).filter((t) => t.durMs >= 40).sort((a, b) => b.durMs - a.durMs).slice(0, 20);

  const otherThreads = new Map();
  const otherNames = ['Paint', 'RasterTask', 'UpdateLayer', 'Commit', 'Layerize', 'DroppedFrame', 'BeginFrame', 'SubmitCompositorFrameToPresentationCompositorFrame', 'EndCommitToActivation', 'Activation', 'Viz.CompositorFrameSink.Draw'];
  for (const e of events) {
    if (e.ph !== 'X' || typeof e.dur !== 'number') continue;
    if (!otherNames.includes(e.name)) continue;
    if (e.ts >= windowEnd || e.ts + e.dur <= t0) continue;
    const key = e.name + ' @' + (e.name === 'Paint' || e.name === 'RasterTask' ? 'tid' + e.tid : 'all');
    const cur = otherThreads.get(key) || { key, ms: 0, count: 0, maxMs: 0 };
    const d = clip(e, t0, windowEnd) / 1000;
    cur.ms += d;
    cur.count++;
    if (d > cur.maxMs) cur.maxMs = d;
    otherThreads.set(key, cur);
  }

  return {
    file: path.basename(file),
    marks: markMap,
    transitionWindowMs: Math.round((windowEnd - t0) / 100) / 10,
    mainThreadBusyMs: Math.round(totalMainBusyMs * 10) / 10,
    mainThreadBusyRatio: Math.round((totalMainBusyMs / ((windowEnd - t0) / 1000)) * 100) / 100,
    phases,
    topFunctionCalls: fnCalls,
    topMainThreadEvents: topNames,
    longestMainTasks: longTasks,
    rasterAndCompositor: [...otherThreads.values()].sort((a, b) => b.ms - a.ms).slice(0, 20).map((v) => ({ ...v, ms: Math.round(v.ms * 10) / 10, maxMs: Math.round(v.maxMs * 10) / 10 })),
  };
}

const args = parseArgs(process.argv.slice(2));
const results = [];
for (const file of args.files) {
  const res = analyze(file);
  results.push(res);
  if (!args.out) {
    console.log('=== ' + res.file + ' ===');
    if (res.error) { console.log(res.error); continue; }
    console.log('marks(ms):', JSON.stringify(res.marks));
    console.log('windowMs:', res.transitionWindowMs, 'mainBusyMs:', res.mainThreadBusyMs, 'ratio:', res.mainThreadBusyRatio);
    console.log('phases:');
    for (const p of res.phases) console.log(' ', p.phase, '[' + p.fromMs + '-' + p.toMs + 'ms]', 'busy', p.busyMs + 'ms', 'tasks', p.taskCount, 'max', p.maxTaskMs + 'ms', 'paint/layout', p.paintLayoutMs + 'ms', 'top:', p.topFunctions.map((f) => f.key + ' ' + f.ms + 'ms').join('; '));
    console.log('long tasks:', res.longestMainTasks.slice(0, 10).map((t) => t.startMs + 'ms/' + t.durMs + 'ms').join(', '));
    console.log('topFunctionCalls:');
    for (const f of res.topFunctionCalls.slice(0, 15)) console.log(' ', f.ms + 'ms', 'x' + f.count, 'max ' + f.maxMs + 'ms', f.key);
    console.log('topMainThreadEvents:');
    for (const f of res.topMainThreadEvents.slice(0, 20)) console.log(' ', f.ms + 'ms', 'x' + f.count, 'max ' + f.maxMs + 'ms', f.key);
    console.log('rasterAndCompositor:');
    for (const f of res.rasterAndCompositor.slice(0, 12)) console.log(' ', f.ms + 'ms', 'x' + f.count, 'max ' + f.maxMs + 'ms', f.key);
  }
}
if (args.out) {
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(results, null, 2));
  console.log('wrote ' + args.out);
}
