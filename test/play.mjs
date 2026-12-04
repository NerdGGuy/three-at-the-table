// Opens the built page in headless Chrome with WebGPU (software rendering), plays each game
// by tapping the canvas, and saves screenshots to test/shots/. A test-only hook is injected by
// this server. Set CHROME=/path/to/chrome to use an installed browser.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
const html = fs.readFileSync(new URL('../build/three-at-the-table.html', import.meta.url), 'utf8')
  .replace("'use strict';", "'use strict'; window.__t = () => ({ w, app, gpu, frame });");
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html; charset=utf-8'); s.end(html); }).listen(8124);
const out = new URL('./shots/', import.meta.url).pathname; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true });
const p = await ctx.newPage();
const logs = [];
// the fonts are blocked below, so their failed requests are not errors
p.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/ERR_FAILED/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
await p.goto('http://localhost:8124/', { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__t && window.__t().w && (window.__t().gpu || !document.getElementById('trouble').hidden));
console.log('trouble note:', await p.evaluate(() => document.getElementById('trouble').hidden ? 'none' : document.getElementById('trouble').textContent));

// Headless Chrome cannot composite the WebGPU canvas into a screenshot, so the test re-renders the
// same draw list into an offscreen texture with the page's own pipeline, reads it back and lays it over the canvas.
const shot = async (name, opts = {}) => {
  await p.evaluate(async () => {
    const t = window.__t(); const cv = document.getElementById('gpu'); document.getElementById('__shot')?.remove();
    if (!t.app.playing) return;
    const now = performance.now(); t.frame(now);
    const { device, pipeline, bind, ibuf } = t.gpu; const W = cv.width, H = cv.height;
    const fmt = navigator.gpu.getPreferredCanvasFormat();
    const tex = device.createTexture({ size: [W, H], format: fmt, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const n = t.w.build(Math.min(1, (now - t.app.moveAt) / t.app.moveDur), 1, Math.min(1, (now - t.app.introAt) / 750));
    device.queue.writeBuffer(ibuf, 0, new Float32Array(t.w.memory.buffer, t.w.inst_ptr(), n * 8));
    const bpr = Math.ceil(W * 4 / 256) * 256; const buf = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView(), clearValue: { r: 0x12 / 255, g: 0x16 / 255, b: 0x1F / 255, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.setVertexBuffer(0, ibuf); pass.draw(6, n); pass.end();
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, [W, H]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buf.getMappedRange()); const c2 = document.createElement('canvas'); c2.width = W; c2.height = H; const g = c2.getContext('2d'); const im = g.createImageData(W, H);
    const bgra = fmt.startsWith('bgra');
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * bpr + x * 4, o = (y * W + x) * 4; im.data[o] = src[i + (bgra ? 2 : 0)]; im.data[o + 1] = src[i + 1]; im.data[o + 2] = src[i + (bgra ? 0 : 2)]; im.data[o + 3] = 255; }
    g.putImageData(im, 0, 0); buf.unmap(); tex.destroy();
    c2.id = '__shot'; c2.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; cv.after(c2); cv.style.visibility = 'hidden';
  });
  await p.screenshot({ path: out + name, ...opts });
  await p.evaluate(() => { document.getElementById('__shot')?.remove(); document.getElementById('gpu').style.visibility = ''; });
};
await shot('1-menu.png');

// screen position of a cell, and helpers that read the wasm state
const cellXY = (c) => p.evaluate((c) => { const { w } = window.__t(); const cv = document.getElementById('gpu'); const r = cv.getBoundingClientRect();
  const s = Math.min(r.width / (2 * w.half_w()), r.height / (2 * w.half_h()));
  const x = new Float32Array(w.memory.buffer, w.cx_ptr(), w.ncell())[c], y = new Float32Array(w.memory.buffer, w.cy_ptr(), w.ncell())[c];
  return [r.left + r.width / 2 + x * s, r.top + r.height / 2 + y * s]; }, c);
const st = () => p.evaluate(() => { const { w } = window.__t(); const n = w.ncell();
  return { turn: w.turn(), phase: w.phase(), sel: w.sel(), move: w.move_no(), owner: [...new Int8Array(w.memory.buffer, w.owner_ptr(), n)], flag: [...new Uint8Array(w.memory.buffer, w.flag_ptr(), n)], score: [0, 1, 2].map((q) => w.score(q)) }; });
const tap = async (c) => { const [x, y] = await cellXY(c); await p.touchscreen.tap(x, y); };
let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const legal = (s) => s.flag.map((f, i) => (f & 1 ? i : -1)).filter((i) => i >= 0);
async function move(selectFirst) {
  let s = await st();
  if (selectFirst) {
    const mine = s.owner.map((o, i) => (o === s.turn ? i : -1)).filter((i) => i >= 0);
    for (let k = 0; k < 40; k++) { await tap(mine[rnd(mine.length)]); s = await st(); if (s.sel >= 0 && legal(s).length) break; }
  }
  const L = legal(s); if (!L.length) throw new Error('no legal target');
  return { s, target: L[rnd(L.length)] };
}
async function startGame(g) { await p.click('label.game:has(#g' + g + ')'); await p.click('#start'); await p.waitForTimeout(1100); }

// --- Chinese Checkers
await startGame(0);
await shot('2-cc-start.png');
for (let i = 0; i < 9; i++) { const m = await move(true); await tap(m.target); await p.waitForTimeout(120); }
let m = await move(true); await p.waitForTimeout(700);
await shot('3-cc-selected.png');
await tap(m.target); await p.waitForTimeout(250);
await shot('4-cc-midhop.png');
let s1 = await st(); await p.click('#undo'); let s2 = await st();
console.log('cc moves', s1.move, 'after undo', s2.move, 'turn', s1.turn, '->', s2.turn);
await p.click('#rules-btn'); await p.waitForTimeout(200); await shot('5-rules.png'); await p.click('#rules-close');

// --- Penguin Tile Grab
await p.click('#back'); await startGame(1);
for (let i = 0; i < 4; i++) { const mm = await move(false); await tap(mm.target); await p.waitForTimeout(80); }
await p.waitForTimeout(500); await shot('6-pg-placing.png');
for (let i = 0; i < 5; i++) { const mm = await move(false); await tap(mm.target); await p.waitForTimeout(80); }
for (let i = 0; i < 7; i++) { const mm = await move(true); await tap(mm.target); await p.waitForTimeout(120); }
m = await move(true); await p.waitForTimeout(600); await shot('7-pg-selected.png');
await tap(m.target);
let guard = 0;
while ((await st()).phase !== 2 && guard++ < 200) { const mm = await move(true); await tap(mm.target); }
await p.waitForTimeout(1500); await shot('8-pg-result.png');
console.log('penguin finished', (await st()).score, 'result shown', await p.evaluate(() => !document.getElementById('result').hidden));

// --- Hex Reversi, portrait
await p.click('#result-games'); await startGame(2);
for (let i = 0; i < 14; i++) { const mm = await move(false); await tap(mm.target); await p.waitForTimeout(60); }
await p.waitForTimeout(300); await shot('9-rv-flip.png');
await p.waitForTimeout(700); await shot('10-rv.png');
await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(500);
await shot('11-rv-portrait.png');
// taps still land after the resize
const before = (await st()).move; const mm = await move(false); await tap(mm.target); console.log('portrait tap moved', before, '->', (await st()).move);

// --- side-by-side seating and a phone-sized screen
await p.click('#back'); await p.click('label:has(#seat-row)'); await p.setViewportSize({ width: 1180, height: 820 });
console.log('resume visible', await p.evaluate(() => !document.getElementById('resume').hidden));
await p.click('#resume'); await p.waitForTimeout(1000); await shot('12-rv-row.png');
await p.click('#back'); await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
await shot('13-menu-phone.png', { fullPage: true });
await startGame(0); await shot('14-cc-phone.png');
console.log('device', await p.evaluate(() => Promise.race([window.__t().gpu.device.lost.then((l) => 'lost ' + l.reason + ' ' + l.message), new Promise((r) => setTimeout(() => r('alive'), 200))])));
console.log(logs.length ? logs.join('\n') : 'no console errors');
await b.close(); srv.close();
