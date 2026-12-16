import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '');
  const file = path.join(dir, rel === '' ? 'index.html' : rel);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
page.on('response', r => console.log('RESP', r.status(), r.url()));
page.on('requestfailed', r => console.log('FAIL', r.url(), r.failure()?.errorText));
page.on('console', m => console.log('PAGE', m.type(), m.text()));
await page.goto('http://127.0.0.1:' + port + '/index.html');
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(dir, 'contact-sheet.png'), fullPage: true });
await browser.close();
server.close();
console.log('shot ok');
