// Serves the site from the repository root, checks the manifest and service worker, then reloads
// and plays with the network off. Set CHROME=/path/to/chrome to use an installed browser.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = new URL('../', import.meta.url).pathname;   // the repository root is the site
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.txt': 'text/plain' };
const srv = http.createServer((q, s) => {
  let f = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (f.endsWith('/')) f += 'index.html';
  const full = path.join(root, f);
  if (!full.startsWith(root) || !fs.existsSync(full)) { s.statusCode = 404; return s.end('not found'); }
  s.setHeader('content-type', types[path.extname(full)] || 'application/octet-stream'); s.end(fs.readFileSync(full));
}).listen(8130);
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
const p = await ctx.newPage();
const logs = [];
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
p.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|ERR_INTERNET_DISCONNECTED/.test(m.text())) logs.push('console: ' + m.text()); });
await p.goto('http://localhost:8130/', { waitUntil: 'domcontentloaded' });
await p.evaluate(() => navigator.serviceWorker.ready);
await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
console.log('service worker controls the page');
console.log('cached:', (await p.evaluate(async () => { const c = await caches.open('three-at-the-table-v1'); return (await c.keys()).map((r) => new URL(r.url).pathname); })).join(' '));
const cdp = await ctx.newCDPSession(p);
const man = await cdp.send('Page.getAppManifest');
console.log('manifest errors:', JSON.stringify(man.errors), '| url', man.url);
const inst = await cdp.send('Page.getInstallabilityErrors');
console.log('installability errors:', JSON.stringify(inst.installabilityErrors));
await ctx.setOffline(true);
await p.reload({ waitUntil: 'domcontentloaded' });
console.log('offline reload title:', await p.title());
await p.waitForFunction(() => !document.getElementById('start').disabled || !document.getElementById('trouble').hidden, null, { timeout: 15000 });
console.log('trouble note offline:', await p.evaluate(() => document.getElementById('trouble').hidden ? 'none' : document.getElementById('trouble').textContent));
await p.click('label.game:has(#g2)'); await p.click('#start'); await p.waitForTimeout(900);
const before = await p.evaluate(() => document.querySelector('.seat.active .status').textContent);
// tap board cells until a move lands (Hex Reversi: any ringed cell)
const box = await p.locator('#gpu').boundingBox(); let moved = false;
for (let gy = 0.1; gy < 0.95 && !moved; gy += 0.05) for (let gx = 0.2; gx < 0.85 && !moved; gx += 0.04) {
  await p.touchscreen.tap(box.x + box.width * gx, box.y + box.height * gy);
  moved = await p.evaluate(() => !document.getElementById('undo').disabled);
}
console.log('offline: game started, status "' + before + '", a tap made a move:', moved);
console.log('install button hidden until the browser offers install:', await p.evaluate(() => document.getElementById('install').hidden));
console.log(logs.length ? logs.join('\n') : 'no page errors');
await b.close(); srv.close();
