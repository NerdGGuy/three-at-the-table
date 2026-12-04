(() => {
'use strict';
const WASM_B64 = '__WASM_B64__';
const $ = (id) => document.getElementById(id);
const GAMES = [
  { name: 'Chinese Checkers', rules: [
    'Get all 10 of your pegs into the point straight across from where they start. Both are tinted in your colour.',
    'On your turn move one peg. Step to a neighbouring empty hole, or hop over one peg next to it into the empty hole beyond.',
    'Hops can chain in any direction, over anyone’s pegs. Nothing is ever captured.',
    'A peg may hop through the other players’ points but cannot stop in them.',
    'The first player with all 10 pegs home wins.' ] },
  { name: 'Penguin Tile Grab', rules: [
    'Tiles are worth 1, 2 or 3 points, shown as dots. To begin, take turns placing 3 penguins each on 1-dot tiles.',
    'On your turn slide one penguin in a straight line, as far as you like. It cannot cross a gap or another penguin.',
    'You keep the tile it left. Its points are yours and the gap stays.',
    'When you have no slide left, your penguins leave the board and you keep the tiles under them.',
    'The game ends when nobody can slide. Most points wins. On a tie, most tiles wins.' ] },
  { name: 'Hex Reversi', rules: [
    'The game starts with six pieces round the centre.',
    'Place a piece so that a straight line of other players’ pieces sits between it and another piece of yours. Lines run in six directions.',
    'Every piece in that line flips to your colour, whoever it belonged to.',
    'You must flip at least one piece. If you cannot, your turn is skipped.',
    'The game ends when nobody can place. Most pieces wins.' ] },
];
const PAL = ['#F2B544', '#6CB8F0', '#E5674F', '#0A0D13', '#000000', '#F3EEE3', '#DCE6F2', '#12161F', '#1D2433', '#3A4359', '#2C3549'];
const SAVE_KEY = 'three-at-the-table-save', PREF_KEY = 'three-at-the-table-prefs';
const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

let w = null;            // wasm exports
let gpu = null;          // { device, ctx, pipeline, ubuf, ibuf, bind }
const app = { game: 0, playing: false, undo: [], moveAt: -1e9, moveDur: 300, introAt: -1e9, lastSkipped: 0, raf: 0, resultTimer: 0 };
const canvas = $('gpu');

/* ---------- small helpers ---------- */
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage is optional */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage is optional */ } },
};
const toB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); };
const fromB64 = (s) => { const b = atob(s); const out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; };
const names = () => [0, 1, 2].map((i) => ($('n' + i).value.trim() || 'Player ' + (i + 1)));
const seating = () => ($('seat-row').checked ? 'row' : 'round');
const pickedGame = () => Number(document.querySelector('input[name="game"]:checked').value);
const stateBytes = () => new Uint8Array(w.memory.buffer, w.state_ptr(), w.state_size());
function trouble(msg) { const el = $('trouble'); el.textContent = msg; el.hidden = false; }

/* ---------- WebGPU ---------- */
const WGSL = `
__WGSL__`;

async function initGpu() {
  if (!navigator.gpu) return false;
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return false;
  const device = await adapter.requestDevice();
  const ctx = canvas.getContext('webgpu');
  if (!ctx) return false;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const module = device.createShaderModule({ code: WGSL });
  const info = await module.getCompilationInfo();
  const bad = info.messages.filter((m) => m.type === 'error');
  if (bad.length) throw new Error('Shader: ' + bad.map((m) => m.lineNum + ': ' + m.message).join('; '));
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 32, stepMode: 'instance', attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] },
    fragment: { module, entryPoint: 'fs', targets: [{ format, blend: {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
    primitive: { topology: 'triangle-list' },
  });
  const ubuf = device.createBuffer({ size: 272, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const ibuf = device.createBuffer({ size: 1024 * 32, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ubuf } }] });
  const uni = new Float32Array(68);
  PAL.forEach((hex, i) => {
    const v = parseInt(hex.slice(1), 16);
    uni.set([(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255, 1], 4 + i * 4);
  });
  device.addEventListener('uncapturederror', (e) => console.error('WebGPU: ' + e.error.message));
  device.lost.then((lost) => {
    if (lost.reason === 'destroyed') return;
    gpu = null;
    initGpu().then((ok) => { if (ok) kick(); else trouble('The graphics device was lost. Reload the page to carry on; your game is saved.'); }).catch(() => {});
  });
  gpu = { device, ctx, pipeline, ubuf, ibuf, bind, uni, max: device.limits.maxTextureDimension2D };
  return true;
}

function kick() { if (!app.raf && app.playing) app.raf = requestAnimationFrame(frame); }
function frame(now) {
  app.raf = 0;
  if (!app.playing || !gpu || !w) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const W = Math.min(gpu.max, Math.round(canvas.clientWidth * dpr)), H = Math.min(gpu.max, Math.round(canvas.clientHeight * dpr));
  if (W < 2 || H < 2) return;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const t = reduce ? 1 : Math.min(1, (now - app.moveAt) / app.moveDur);
  const intro = reduce ? 1 : Math.min(1, (now - app.introAt) / 750);
  const pulse = reduce ? 1 : 0.5 + 0.5 * Math.sin(now / 260);
  const n = w.build(t, pulse, intro);
  const s = Math.min(W / (2 * w.half_w()), H / (2 * w.half_h()));
  gpu.uni[0] = 2 * s / W; gpu.uni[1] = -2 * s / H; gpu.uni[2] = 1 / s;
  const { device } = gpu;
  device.queue.writeBuffer(gpu.ubuf, 0, gpu.uni);
  device.queue.writeBuffer(gpu.ibuf, 0, new Float32Array(w.memory.buffer, w.inst_ptr(), n * 8));
  const enc = device.createCommandEncoder();
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: gpu.ctx.getCurrentTexture().createView(),
    clearValue: { r: 0x12 / 255, g: 0x16 / 255, b: 0x1F / 255, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
  pass.setPipeline(gpu.pipeline);
  pass.setBindGroup(0, gpu.bind);
  pass.setVertexBuffer(0, gpu.ibuf);
  pass.draw(6, n);
  pass.end();
  device.queue.submit([enc.finish()]);
  if (!reduce) kick();
}

/* ---------- game flow ---------- */
function loadState(game, bytes) {
  w.init(game, 1);
  if (bytes.length !== w.state_size()) return false;
  stateBytes().set(bytes);
  w.restored();
  return w.ncell() > 0;
}
function save() {
  store.set(SAVE_KEY, { game: app.game, state: toB64(stateBytes()), move: w.move_no(), over: w.phase() === 2 });
}
function enter(game, fresh) {
  app.game = game;
  app.playing = true;
  app.lastSkipped = 0;
  app.moveAt = -1e9;
  if (fresh) { app.undo = []; app.introAt = performance.now(); }
  $('menu').hidden = true;
  $('play').hidden = false;
  $('title').textContent = GAMES[game].name;
  $('table').className = 'table ' + seating();
  $('result').hidden = true;
  clearTimeout(app.resultTimer);
  [0, 1, 2].forEach((p) => { document.querySelector('.seat[data-p="' + p + '"] .name').textContent = names()[p]; });
  hud();
  if (w.phase() === 2) showResult(0);
  kick();
}
function newGame(game) {
  w.init(game, (Math.random() * 4294967295) >>> 0 || 1);
  enter(game, true);
  save();
}
function toMenu() {
  app.playing = false;
  $('play').hidden = true;
  $('menu').hidden = false;
  refreshMenu();
}
function refreshMenu() {
  $('start').textContent = 'Start ' + GAMES[pickedGame()].name;
  const s = store.get(SAVE_KEY);
  const ok = s && GAMES[s.game] && !s.over && s.move > 0;
  $('resume').hidden = !ok;
  if (ok) $('resume').textContent = 'Resume ' + GAMES[s.game].name;
}
function hud() {
  const g = app.game, ph = w.phase(), turn = w.turn(), mask = w.winner_mask(), nm = names();
  for (let p = 0; p < 3; p++) {
    const seat = document.querySelector('.seat[data-p="' + p + '"]');
    let unit = 'pieces', status = '';
    if (g === 0) unit = 'of 10 home';
    if (g === 1) unit = 'points, ' + w.aux(p) + (w.aux(p) === 1 ? ' tile' : ' tiles');
    const out = g === 1 && ph === 1 && !w.alive(p);
    if (ph === 2) status = (mask >> p & 1) ? (mask === (1 << p) ? 'Winner' : 'Shared win') : '';
    else if (out) status = 'Stranded';
    else if (p !== turn) status = (app.lastSkipped >> p & 1) ? 'No move, skipped' : '';
    else if (g === 0) status = w.sel() < 0 ? 'Your move. Tap a peg.' : 'Tap a ringed hole.';
    else if (g === 1) status = ph === 0 ? 'Place a penguin on a 1-dot tile. ' + (3 - w.placed(p)) + ' to place.' : (w.sel() < 0 ? 'Your move. Tap a penguin.' : 'Tap a highlighted tile.');
    else status = 'Your move. Tap a ringed cell.';
    seat.querySelector('.num').textContent = w.score(p);
    seat.querySelector('.unit').textContent = unit;
    seat.querySelector('.status').textContent = status;
    seat.classList.toggle('active', ph === 2 ? !!(mask >> p & 1) : p === turn);
    seat.classList.toggle('out', out);
  }
  $('undo').disabled = app.undo.length === 0;
  $('live').textContent = ph === 2 ? 'Game over.' : nm[turn] + ' to move.';
}
let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}
function listNames(mask) {
  const nm = names().filter((_, p) => mask >> p & 1);
  return nm.length === 1 ? nm[0] : nm.slice(0, -1).join(', ') + ' and ' + nm[nm.length - 1];
}
function showResult(delay) {
  clearTimeout(app.resultTimer);
  app.resultTimer = setTimeout(() => {
    if (!app.playing || w.phase() !== 2) return;
    const mask = w.winner_mask(), nm = names(), g = app.game;
    const count = (mask & 1) + (mask >> 1 & 1) + (mask >> 2 & 1);
    $('result-title').textContent = count === 3 ? 'A three-way tie' : count === 2 ? listNames(mask) + ' share the win' : listNames(mask) + ' wins';
    const ul = $('result-list');
    ul.textContent = '';
    [0, 1, 2].sort((a, b) => (w.score(b) * 1000 + w.aux(b)) - (w.score(a) * 1000 + w.aux(a))).forEach((p) => {
      const li = document.createElement('li'), dot = document.createElement('i'), sc = document.createElement('span');
      dot.style.background = PAL[p];
      sc.textContent = g === 0 ? w.score(p) + ' of 10 home' : g === 1 ? w.score(p) + ' points, ' + w.aux(p) + ' tiles' : w.score(p) + ' pieces';
      li.append(dot, nm[p], sc);
      ul.append(li);
    });
    $('result').hidden = false;
  }, delay);
}
function onTap(cell) {
  if (cell < 0 || !app.playing) return;
  const before = stateBytes().slice();
  const res = w.tap(cell);
  if (!res) return;
  if (res === 2) {
    app.undo.push(before);
    if (app.undo.length > 400) app.undo.shift();
    const g = app.game;
    app.moveAt = performance.now();
    app.moveDur = g === 0 ? Math.min(1100, 240 + 130 * Math.max(1, w.path_len() - 1)) : g === 1 ? 340 : 560;
    app.lastSkipped = w.skipped();
    if (app.lastSkipped && w.phase() !== 2) {
      const who = listNames(app.lastSkipped), many = (app.lastSkipped & (app.lastSkipped - 1)) !== 0;
      if (g === 1) toast(who + (many ? ' are stranded and keep the tiles underfoot.' : ' is stranded and keeps the tiles underfoot.'));
      else toast(who + (many ? ' have no move and are skipped.' : ' has no move and is skipped.'));
    }
    save();
    if (w.phase() === 2) showResult(900);
  }
  hud();
  kick();
}
function undo() {
  const prev = app.undo.pop();
  if (!prev) return;
  stateBytes().set(prev);
  w.restored();
  w.tap(w.sel());            // drop the selection the snapshot was taken with
  app.moveAt = -1e9;
  app.lastSkipped = 0;
  $('result').hidden = true;
  clearTimeout(app.resultTimer);
  save();
  hud();
  kick();
}

/* ---------- wiring ---------- */
function wire() {
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const s = Math.min(r.width / (2 * w.half_w()), r.height / (2 * w.half_h()));
    onTap(w.pick((e.clientX - r.left - r.width / 2) / s, (e.clientY - r.top - r.height / 2) / s));
  });
  new ResizeObserver(kick).observe(canvas);
  document.querySelectorAll('input[name="game"]').forEach((el) => el.addEventListener('change', refreshMenu));
  const prefs = () => store.set(PREF_KEY, { names: [0, 1, 2].map((i) => $('n' + i).value), seating: seating(), game: pickedGame() });
  $('menu').addEventListener('change', prefs);
  $('start').addEventListener('click', () => { prefs(); newGame(pickedGame()); });
  $('resume').addEventListener('click', () => {
    const s = store.get(SAVE_KEY);
    if (s && loadState(s.game, fromB64(s.state))) { app.undo = []; enter(s.game, false); app.introAt = performance.now(); }
    else { store.del(SAVE_KEY); refreshMenu(); }
  });
  $('back').addEventListener('click', toMenu);
  $('result-games').addEventListener('click', toMenu);
  $('result-hide').addEventListener('click', () => { $('result').hidden = true; });
  $('again').addEventListener('click', () => newGame(app.game));
  $('undo').addEventListener('click', undo);
  $('rules-btn').addEventListener('click', () => {
    $('rules-title').textContent = GAMES[app.game].name;
    const ol = $('rules-list');
    ol.textContent = '';
    GAMES[app.game].rules.forEach((t) => { const li = document.createElement('li'); li.textContent = t; ol.append(li); });
    $('rules').showModal();
  });
  $('rules-close').addEventListener('click', () => $('rules').close());
  $('restart').addEventListener('click', () => { $('rules').close(); newGame(app.game); });
  if (!document.fullscreenEnabled) $('fs').hidden = true;
  $('fs').addEventListener('click', () => {
    try {
      const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* the viewer may refuse */ }
  });
  document.addEventListener('fullscreenchange', () => { $('fs').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
}

async function start(hot) {
  const prefs = (hot && hot.prefs) || store.get(PREF_KEY);
  if (prefs) {
    (prefs.names || []).forEach((v, i) => { if ($('n' + i) && typeof v === 'string') $('n' + i).value = v.slice(0, 12); });
    if ($('g' + prefs.game)) $('g' + prefs.game).checked = true;
  }
  const wantRow = prefs ? prefs.seating === 'row' : Math.min(window.innerWidth, window.innerHeight) < 600;
  $(wantRow ? 'seat-row' : 'seat-round').checked = true;
  let ready = false;
  try {
    w = (await WebAssembly.instantiate(fromB64(WASM_B64))).instance.exports;
    ready = await initGpu();
    if (!ready) trouble('This browser has not given the page WebGPU, which draws the boards. Open the page in a current version of Chrome, Edge or Safari.');
  } catch (e) {
    console.error(e);
    trouble('The game could not start here: ' + (e && e.message ? e.message : e));
  }
  $('start').disabled = !ready;
  wire();
  refreshMenu();
  if (!ready) { $('resume').hidden = true; return; }
  if (hot && hot.screen === 'play' && hot.state && loadState(hot.game, fromB64(hot.state))) {
    app.undo = (hot.undo || []).map(fromB64);
    enter(hot.game, false);
  }
  const h = window.claude && window.claude.hot;
  if (h && h.snapshot) h.snapshot(() => ({
    screen: app.playing ? 'play' : 'menu', game: app.game,
    state: app.playing ? toB64(stateBytes()) : null,
    undo: app.playing ? app.undo.slice(-40).map(toB64) : [],
    prefs: { names: [0, 1, 2].map((i) => $('n' + i).value), seating: seating(), game: pickedGame() },
  }));
}
/*PWA_JS*/
const hot = window.claude && window.claude.hot;
if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
