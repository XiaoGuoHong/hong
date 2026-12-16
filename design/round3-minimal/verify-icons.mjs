import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const pub = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' ' + detail : ''));
  if (!ok) failures++;
}
const hash = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);

// favicon.svg: root element, viewBox, paired tags (well-formedness smoke check)
const svg = fs.readFileSync(path.join(pub, 'favicon.svg'), 'utf8');
check('svg root', svg.trim().startsWith('<svg') && svg.trim().endsWith('</svg>'));
check('svg viewBox 64', svg.includes('viewBox="0 0 64 64"'));
check('svg h path + amber dot', svg.includes('M20 12 V52') && svg.includes('#F2B705'));
check('svg tag balance', (svg.match(/<svg/g) || []).length === (svg.match(/<\/svg>/g) || []).length);

// PNG dimensions from IHDR
function pngDims(file, expect) {
  const buf = fs.readFileSync(path.join(pub, file));
  const sig = buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  check('png ' + file, sig && w === expect && h === expect, w + 'x' + h + ' ' + buf.length + 'B sha=' + hash(buf));
  return buf;
}
const p16 = pngDims('favicon-16x16.png', 16);
const p32 = pngDims('favicon-32x32.png', 32);
const p48 = pngDims('favicon-48x48.png', 48);
pngDims('apple-touch-icon.png', 180);
pngDims('android-chrome-192x192.png', 192);
pngDims('android-chrome-512x512.png', 512);

// ICO: 3 PNG-compressed entries byte-identical to the standalone PNG files
const ico = fs.readFileSync(path.join(pub, 'favicon.ico'));
const count = ico.readUInt16LE(4);
check('ico count', count === 3, 'entries=' + count + ' bytes=' + ico.length);
const entryPng = [p16, p32, p48];
for (let i = 0; i < count; i++) {
  const o = 6 + i * 16;
  const size = ico.readUInt32LE(o + 8), off = ico.readUInt32LE(o + 12);
  const embedded = ico.subarray(off, off + size);
  check('ico entry ' + ico[o] + 'x' + ico[o + 1] + ' identical to png file', embedded.equals(entryPng[i]));
}

// href targets in Base.astro exist in public/
const base = fs.readFileSync(path.resolve(pub, '../src/layouts/Base.astro'), 'utf8');
for (const f of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png']) {
  check('Base.astro references ' + f, base.includes("pageUrl('" + f + "')") && fs.existsSync(path.join(pub, f)));
}

// src M05 matches published svg geometry (whitespace-normalized)
const m05 = fs.readFileSync(path.resolve(pub, '../design/round3-minimal/M05-lowercase-h.svg'), 'utf8');
const norm = s => s.replace(/\s+/g, ' ').replace(/> </g, '><').trim();
check('published svg == M05 source (normalized)', norm(svg) === norm(m05));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
