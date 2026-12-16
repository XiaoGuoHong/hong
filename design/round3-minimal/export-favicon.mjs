import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const designDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(designDir, '../../public');
const sizes = [16, 32, 48, 180, 192, 512];

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '');
  fs.readFile(path.join(publicDir, rel), (err, data) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': rel.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/';

const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
const page = await browser.newPage();
const pngs = new Map();
for (const size of sizes) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent('<body style="margin:0;background:transparent"><img src="' + base + 'favicon.svg" width="' + size + '" height="' + size + '" style="display:block"></body>');
  await page.waitForTimeout(200);
  const buf = await page.screenshot({ clip: { x: 0, y: 0, width: size, height: size }, omitBackground: true });
  pngs.set(size, buf);
  console.log('png', size, buf.length);
}
await browser.close();
server.close();

fs.writeFileSync(path.join(publicDir, 'favicon-16x16.png'), pngs.get(16));
fs.writeFileSync(path.join(publicDir, 'favicon-32x32.png'), pngs.get(32));
fs.writeFileSync(path.join(publicDir, 'favicon-48x48.png'), pngs.get(48));
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), pngs.get(180));
fs.writeFileSync(path.join(publicDir, 'android-chrome-192x192.png'), pngs.get(192));
fs.writeFileSync(path.join(publicDir, 'android-chrome-512x512.png'), pngs.get(512));

const icoSizes = [16, 32, 48];
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(icoSizes.length, 4);
let offset = 6 + icoSizes.length * 16;
const entries = icoSizes.map(size => {
  const data = pngs.get(size);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2); entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(data.length, 8); entry.writeUInt32LE(offset, 12);
  offset += data.length;
  return entry;
});
const ico = Buffer.concat([header, ...entries, ...icoSizes.map(s => pngs.get(s))]);
fs.writeFileSync(path.join(publicDir, 'favicon.ico'), ico);
console.log('ico', ico.length);
