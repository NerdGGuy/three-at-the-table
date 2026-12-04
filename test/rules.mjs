// Plays many full games against the wasm module and checks the rules with an
// independent implementation written against cell coordinates only.
import fs from 'node:fs';
const { instance } = await WebAssembly.instantiate(fs.readFileSync(new URL('../build/game.wasm', import.meta.url)));
const w = instance.exports;
const mem = () => w.memory.buffer;
let seed = 12345;
const rand = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); };

function view() {
  const n = w.ncell();
  return {
    n,
    x: new Float32Array(mem(), w.cx_ptr(), n), y: new Float32Array(mem(), w.cy_ptr(), n),
    owner: new Int8Array(mem(), w.owner_ptr(), n), value: new Uint8Array(mem(), w.value_ptr(), n),
    flag: new Uint8Array(mem(), w.flag_ptr(), n), zone: new Int8Array(mem(), w.zone_ptr(), n),
  };
}
const key = (x, y) => Math.round(x * 2) + ',' + Math.round((y / 0.8660254) * 2);
const DIRS = [[1, 0], [0.5, -0.8660254], [-0.5, -0.8660254], [-1, 0], [-0.5, 0.8660254], [0.5, 0.8660254]];
function grid(v) {
  const map = new Map();
  for (let c = 0; c < v.n; c++) map.set(key(v.x[c], v.y[c]), c);
  assert(map.size === v.n, 'duplicate cell positions');
  const nb = [];
  for (let c = 0; c < v.n; c++) nb.push(DIRS.map(([dx, dy]) => map.get(key(v.x[c] + dx, v.y[c] + dy)) ?? -1));
  return nb;
}
const legalSet = (v) => { const s = new Set(); for (let c = 0; c < v.n; c++) if (v.flag[c] & 1) s.add(c); return s; };
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
function checkDraw() {
  const n = w.build(Math.random(), Math.random(), 1);
  assert(n > 0 && n < 1024, 'instance count ' + n);
  const f = new Float32Array(mem(), w.inst_ptr(), n * 8);
  for (let i = 0; i < f.length; i++) assert(Number.isFinite(f[i]), 'non-finite instance value');
  const hw = w.half_w(), hh = w.half_h();
  for (let i = 0; i < n; i++) assert(Math.abs(f[i * 8]) + f[i * 8 + 2] <= hw + 0.2 && Math.abs(f[i * 8 + 1]) + f[i * 8 + 2] <= hh + 0.2, 'instance outside board bounds');
}

// ---------- Chinese Checkers ----------
function ccDests(v, nb, src) {
  const p = v.owner[src];
  const ok = (c) => v.zone[c] < 0 || v.zone[c] === p || v.zone[c] === p + 3;
  const out = new Set();
  for (const n of nb[src]) if (n >= 0 && v.owner[n] < 0 && ok(n)) out.add(n);
  const seen = new Set([src]); const stack = [src];
  while (stack.length) {
    const cur = stack.pop();
    for (let d = 0; d < 6; d++) {
      const m = nb[cur][d]; if (m < 0 || v.owner[m] < 0 || m === src) continue;
      const l = nb[m][d]; if (l < 0 || v.owner[l] >= 0 || seen.has(l)) continue;
      seen.add(l); stack.push(l); if (ok(l)) out.add(l);
    }
  }
  return out;
}
function ccGame(greedy) {
  w.init(0, 1 + rand(1e9));
  const v = view(); const nb = grid(v);
  assert(v.n === 121, 'cc cells');
  for (let z = 0; z < 6; z++) assert([...v.zone].filter((q) => q === z).length === 10, 'zone size');
  const goal = [3, 4, 5].map((z) => { let gx = 0, gy = 0; for (let c = 0; c < v.n; c++) if (v.zone[c] === z) { gx += v.x[c]; gy += v.y[c]; } return [gx / 10 * 1.35, gy / 10 * 1.35]; });
  let moves = 0;
  while (w.phase() !== 2 && moves < (greedy ? 3000 : 250)) {
    const p = w.turn();
    const pegs = []; for (let c = 0; c < v.n; c++) if (v.owner[c] === p) pegs.push(c);
    assert(pegs.length === 10, 'peg count');
    let options = [];
    for (const s of pegs) for (const d of ccDests(v, nb, s)) options.push([s, d]);
    assert(options.length > 0, 'current player has no move');
    let pickd;
    if (greedy) {
      const dist = (c) => Math.hypot(v.x[c] - goal[p][0], v.y[c] - goal[p][1]);
      let best = -1e9; const bests = [];
      for (const o of options) { const g = dist(o[0]) - dist(o[1]) + (rand(100) < 8 ? rand(3) : 0) + dist(o[0]) * 0.05; if (g > best + 1e-6) { best = g; bests.length = 0; bests.push(o); } else if (Math.abs(g - best) < 1e-6) bests.push(o); }
      pickd = bests[rand(bests.length)];
    } else pickd = options[rand(options.length)];
    const [s, d] = pickd;
    assert(w.tap(s) === 1 && w.sel() === s, 'select');
    assert(same(legalSet(v), ccDests(v, nb, s)), 'cc legal set mismatch');
    if (rand(10) === 0) { assert(w.tap(s) === 1 && w.sel() === -1 && legalSet(v).size === 0, 'deselect'); w.tap(s); }
    assert(w.tap(d) === 2, 'move');
    assert(v.owner[d] === p && v.owner[s] === -1, 'peg moved');
    assert(v.zone[d] < 0 || v.zone[d] === p || v.zone[d] === p + 3, 'peg rests in a foreign point');
    let home = 0; for (let c = 0; c < v.n; c++) if (v.owner[c] === p && v.zone[c] === p + 3) home++;
    assert(w.score(p) === home, 'home count');
    if (moves % 7 === 0) checkDraw();
    moves++;
    if (w.phase() === 2) { assert(home === 10 && w.winner_mask() === 1 << p, 'winner'); }
    else assert(home < 10, 'missed win');
  }
  return { moves, over: w.phase() === 2 };
}

// ---------- Penguin Tile Grab ----------
function pgMoves(v, nb, src) {
  const out = new Set();
  for (let d = 0; d < 6; d++) { let n = nb[src][d]; while (n >= 0 && v.value[n] > 0 && v.owner[n] < 0) { out.add(n); n = nb[n][d]; } }
  return out;
}
function pgGame() {
  w.init(1, 1 + rand(1e9));
  const v = view(); const nb = grid(v);
  assert(v.n === 60, 'tiles');
  const hist = [0, 0, 0, 0]; for (const q of v.value) hist[q]++;
  assert(hist[1] === 30 && hist[2] === 20 && hist[3] === 10, 'tile mix');
  for (let i = 0; i < 9; i++) {
    assert(w.phase() === 0 && w.turn() === i % 3, 'placement order');
    const L = [...legalSet(v)];
    assert(L.length === 30 - i && L.every((c) => v.value[c] === 1 && v.owner[c] < 0), 'placement tiles');
    const bad = [...Array(60).keys()].find((c) => v.value[c] !== 1);
    assert(w.tap(bad) === 0, 'placed on a non-1 tile');
    assert(w.tap(L[rand(L.length)]) === 2, 'place');
  }
  let moves = 0; const mine = [0, 0, 0];
  while (w.phase() !== 2) {
    assert(w.phase() === 1, 'phase');
    const p = w.turn();
    const pens = []; for (let c = 0; c < v.n; c++) if (v.owner[c] === p) pens.push(c);
    const movable = pens.filter((c) => pgMoves(v, nb, c).size > 0);
    assert(movable.length > 0, 'turn given to a stranded player');
    const s = movable[rand(movable.length)];
    assert(w.tap(s) === 1, 'select penguin');
    const exp = pgMoves(v, nb, s);
    assert(same(legalSet(v), exp), 'penguin legal set mismatch');
    const d = [...exp][rand(exp.size)];
    const before = w.score(p), val = v.value[s];
    const snapshot = new Uint8Array(mem(), w.state_ptr(), w.state_size()).slice();
    assert(w.tap(d) === 2, 'slide');
    if (rand(6) === 0) { // undo and redo
      const after = new Uint8Array(mem(), w.state_ptr(), w.state_size()).slice();
      new Uint8Array(mem(), w.state_ptr(), w.state_size()).set(snapshot); w.restored();
      assert(w.turn() === p && w.sel() === s && v.owner[s] === p && v.value[s] === val, 'undo restores');
      checkDraw();
      assert(w.tap(d) === 2, 'redo');
      const again = new Uint8Array(mem(), w.state_ptr(), w.state_size());
      assert(after.every((b, i) => b === again[i]), 'redo differs');
    }
    assert(v.value[s] === 0 && v.owner[s] === -1, 'left tile removed');
    assert(w.score(p) >= before + val, 'tile collected');
    if (moves % 5 === 0) checkDraw();
    moves++;
    // every player still on the board must be able to move, others must be gone
    for (let q = 0; q < 3; q++) {
      const ps = []; for (let c = 0; c < v.n; c++) if (v.owner[c] === q) ps.push(c);
      const can = ps.some((c) => pgMoves(v, nb, c).size > 0);
      assert(w.alive(q) ? can : ps.length === 0, 'stranding rule');
    }
    assert(moves < 200, 'penguin game too long');
  }
  let left = 0; for (let c = 0; c < v.n; c++) { left += v.value[c]; assert(v.owner[c] === -1, 'penguin left at end'); }
  const sc = [0, 1, 2].map((p) => w.score(p)), tl = [0, 1, 2].map((p) => w.aux(p));
  assert(sc[0] + sc[1] + sc[2] + left === 100, 'points do not add up');
  const keyv = sc.map((s, i) => s * 1000 + tl[i]); const best = Math.max(...keyv);
  let mask = 0; keyv.forEach((k, i) => { if (k === best) mask |= 1 << i; });
  assert(mask === w.winner_mask(), 'penguin winner');
  return moves;
}

// ---------- Hex Reversi ----------
function rvFlips(v, nb, p, c) {
  const out = [];
  for (let d = 0; d < 6; d++) {
    const line = []; let n = nb[c][d];
    while (n >= 0 && v.owner[n] >= 0 && v.owner[n] !== p) { line.push(n); n = nb[n][d]; }
    if (line.length && n >= 0 && v.owner[n] === p) out.push(...line);
  }
  return out;
}
function rvLegal(v, nb, p) { const s = new Set(); for (let c = 0; c < v.n; c++) if (v.owner[c] < 0 && rvFlips(v, nb, p, c).length) s.add(c); return s; }
function rvGame() {
  w.init(2, 1 + rand(1e9));
  const v = view(); const nb = grid(v);
  assert(v.n === 61, 'cells');
  let moves = 0, skips = 0;
  while (w.phase() !== 2) {
    const p = w.turn();
    const exp = rvLegal(v, nb, p);
    assert(exp.size > 0 && same(legalSet(v), exp), 'reversi legal set mismatch');
    const illegal = [...Array(61).keys()].find((c) => !exp.has(c));
    assert(w.tap(illegal) === 0, 'illegal placement accepted');
    const c = [...exp][rand(exp.size)];
    const fl = rvFlips(v, nb, p, c); const before = [...v.owner];
    assert(w.tap(c) === 2, 'place');
    for (let i = 0; i < v.n; i++) assert(v.owner[i] === (i === c || fl.includes(i) ? p : before[i]), 'flip result');
    moves++;
    const cnt = [0, 0, 0]; for (const o of v.owner) if (o >= 0) cnt[o]++;
    assert(cnt[0] + cnt[1] + cnt[2] === 6 + moves && [0, 1, 2].every((q) => cnt[q] === w.score(q)), 'counts');
    if (moves % 5 === 0) checkDraw();
    if (w.phase() === 2) {
      assert([0, 1, 2].every((q) => rvLegal(v, nb, q).size === 0), 'ended with a move available');
      const best = Math.max(...cnt); let mask = 0; cnt.forEach((k, i) => { if (k === best) mask |= 1 << i; });
      assert(mask === w.winner_mask(), 'reversi winner');
    } else {
      // turn passes to the next player in order who can move
      let q = p; for (let k = 1; k <= 3; k++) { q = (p + k) % 3; if (rvLegal(v, nb, q).size) break; skips++; }
      assert(w.turn() === q, 'turn order');
    }
  }
  return moves;
}

let t = Date.now();
let ccDone = 0, ccMoves = 0;
for (let i = 0; i < 40; i++) { const r = ccGame(true); if (r.over) { ccDone++; ccMoves += r.moves; } }
for (let i = 0; i < 40; i++) ccGame(false);
console.log(`Chinese Checkers: 40 greedy games, ${ccDone} played to a win (avg ${Math.round(ccMoves / Math.max(1, ccDone))} moves); 40 random games of 250 moves`);
let pm = 0; for (let i = 0; i < 400; i++) pm += pgGame();
console.log(`Penguin Tile Grab: 400 games to the end, avg ${Math.round(pm / 400)} slides`);
let rm = 0; for (let i = 0; i < 400; i++) rm += rvGame();
console.log(`Hex Reversi: 400 games to the end, avg ${Math.round(rm / 400)} placements`);
console.log('all checks passed in', Date.now() - t, 'ms; state bytes', w.state_size());
