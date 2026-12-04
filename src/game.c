/* Three at the Table: rules and draw list for three 3-player board games.
 * Freestanding C compiled to wasm32. No imports.
 *   game 0  Chinese Checkers (121 holes, 10 pegs each, alternate star points)
 *   game 1  Penguin Tile Grab (60 hex tiles, 3 penguins each)
 *   game 2  Hex Reversi (61-cell hex board)
 */
typedef unsigned char u8;
typedef signed char i8;
typedef unsigned int u32;
#define EXPORT(n) __attribute__((export_name(#n)))
#define MAXC 128
#define MAXI 1024
#define F_LEGAL 1
#define F_CHANGED 2
#define SQ3H 0.8660254f

typedef struct {
  int game, ncell, turn, phase, sel, move_no, winner_mask, skipped;
  int score[3], aux[3], alive[3], placed[3];
  int last_from, last_to, last_val;
  u32 rng;
  i8 owner[MAXC];
  i8 prev[MAXC];
  u8 value[MAXC];
  u8 flag[MAXC];
} State;

static State S;
static float CX[MAXC], CY[MAXC];
static short NB[MAXC][6];
static i8 ZONE[MAXC];
static float HALF_W, HALF_H;
static int PATH[MAXC], PATHLEN;
static float INST[MAXI * 8];
static int NI;

void *memset(void *d, int v, unsigned long n) {
  u8 *p = (u8 *)d;
  while (n--) *p++ = (u8)v;
  return d;
}
void *memcpy(void *d, const void *s, unsigned long n) {
  u8 *p = (u8 *)d;
  const u8 *q = (const u8 *)s;
  while (n--) *p++ = *q++;
  return d;
}

static u32 rnd(void) {
  u32 x = S.rng;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  S.rng = x;
  return x;
}
static void clear_flag(int mask) {
  for (int i = 0; i < MAXC; i++) S.flag[i] &= (u8)~mask;
}
static void pick_winner(void) {
  int best = -1;
  S.winner_mask = 0;
  for (int p = 0; p < 3; p++) {
    int k = S.score[p] * 1000 + S.aux[p];
    if (k > best) { best = k; S.winner_mask = 1 << p; }
    else if (k == best) S.winner_mask |= 1 << p;
  }
}

/* ---------------- Chinese Checkers ---------------- */
static short cc_idx[17][17];
static short cc_hop[MAXC];
static u8 cc_seen[MAXC];

static void cc_setup(void) {
  int n = 0;
  for (int z = -8; z <= 8; z++)
    for (int x = -8; x <= 8; x++) {
      int y = -x - z;
      cc_idx[x + 8][z + 8] = -1;
      if (y < -8 || y > 8) continue;
      int mx = x > y ? x : y; if (z > mx) mx = z;
      int mn = x < y ? x : y; if (z < mn) mn = z;
      if (mx <= 4 || mn >= -4) {
        cc_idx[x + 8][z + 8] = (short)n;
        CX[n] = x + z * 0.5f;
        CY[n] = z * SQ3H;
        int zn = -1;
        if (z > 4) zn = 0; else if (y > 4) zn = 1; else if (x > 4) zn = 2;
        else if (z < -4) zn = 3; else if (y < -4) zn = 4; else if (x < -4) zn = 5;
        ZONE[n] = (i8)zn;
        n++;
      }
    }
  static const int D[6][2] = {{1, 0}, {1, -1}, {0, -1}, {-1, 0}, {-1, 1}, {0, 1}};
  for (int z = -8; z <= 8; z++)
    for (int x = -8; x <= 8; x++) {
      int c = cc_idx[x + 8][z + 8];
      if (c < 0) continue;
      for (int d = 0; d < 6; d++) {
        int nx = x + D[d][0], nz = z + D[d][1];
        NB[c][d] = (nx < -8 || nx > 8 || nz < -8 || nz > 8) ? -1 : cc_idx[nx + 8][nz + 8];
      }
    }
  S.ncell = n;
  HALF_W = 6.75f;
  HALF_H = 7.65f;
}
/* A peg may rest in open ground, its own start point or its own goal point. */
static int cc_ok(int p, int c) {
  int z = ZONE[c];
  return z < 0 || z == p || z == p + 3;
}
static int cc_gen(int src, int mark) {
  static short q[MAXC];
  int p = S.owner[src], cnt = 0;
  for (int i = 0; i < S.ncell; i++) { cc_seen[i] = 0; cc_hop[i] = -1; }
  for (int d = 0; d < 6; d++) {
    int n = NB[src][d];
    if (n >= 0 && S.owner[n] < 0 && cc_ok(p, n)) {
      cc_seen[n] = 2;
      cnt++;
      if (mark) S.flag[n] |= F_LEGAL;
    }
  }
  int h = 0, t = 0;
  q[t++] = (short)src;
  cc_seen[src] |= 1;
  while (h < t) {
    int cur = q[h++];
    for (int d = 0; d < 6; d++) {
      int m = NB[cur][d];
      if (m < 0 || S.owner[m] < 0 || m == src) continue;
      int l = NB[m][d];
      if (l < 0 || S.owner[l] >= 0 || (cc_seen[l] & 1)) continue;
      cc_hop[l] = (short)cur;
      q[t++] = (short)l;
      if (cc_ok(p, l)) {
        if (!(cc_seen[l] & 2)) cnt++;
        if (mark) S.flag[l] |= F_LEGAL;
      }
      cc_seen[l] |= 1;
    }
  }
  return cnt;
}
static int cc_can_move(int p) {
  for (int c = 0; c < S.ncell; c++)
    if (S.owner[c] == p && cc_gen(c, 0) > 0) return 1;
  return 0;
}
static void cc_count(void) {
  for (int p = 0; p < 3; p++) S.score[p] = S.aux[p] = 0;
  for (int c = 0; c < S.ncell; c++) {
    int p = S.owner[c];
    if (p >= 0 && ZONE[c] == p + 3) { S.score[p]++; S.aux[p]++; }
  }
}
static void cc_init(void) {
  cc_setup();
  for (int c = 0; c < S.ncell; c++) S.owner[c] = (ZONE[c] >= 0 && ZONE[c] < 3) ? ZONE[c] : -1;
  S.phase = 1;
}
static int cc_tap(int c) {
  if (S.owner[c] == S.turn) {
    clear_flag(F_LEGAL);
    if (S.sel == c) { S.sel = -1; return 1; }
    S.sel = c;
    cc_gen(c, 1);
    return 1;
  }
  if (S.sel >= 0 && (S.flag[c] & F_LEGAL)) {
    int src = S.sel, adj = 0;
    cc_gen(src, 0);
    for (int d = 0; d < 6; d++) if (NB[src][d] == c) adj = 1;
    PATHLEN = 0;
    if (adj) { PATH[0] = src; PATH[1] = c; PATHLEN = 2; }
    else {
      int tmp[MAXC], k = 0, cur = c;
      while (cur >= 0 && cur != src && k < MAXC - 1) { tmp[k++] = cur; cur = cc_hop[cur]; }
      PATH[PATHLEN++] = src;
      while (k > 0) PATH[PATHLEN++] = tmp[--k];
    }
    S.owner[c] = (i8)S.turn;
    S.owner[src] = -1;
    S.last_from = src;
    S.last_to = c;
    S.sel = -1;
    clear_flag(F_LEGAL);
    S.move_no++;
    cc_count();
    S.skipped = 0;
    if (S.aux[S.turn] == 10) { S.phase = 2; S.winner_mask = 1 << S.turn; return 2; }
    for (int k = 1; k <= 3; k++) {
      int p = (S.turn + k) % 3;
      if (cc_can_move(p)) { S.turn = p; return 2; }
      S.skipped |= 1 << p;
    }
    S.phase = 2;
    pick_winner();
    return 2;
  }
  if (S.sel >= 0) { S.sel = -1; clear_flag(F_LEGAL); return 1; }
  return 0;
}

/* ---------------- Penguin Tile Grab ---------------- */
static short pg_idx[8][16];

static void pg_setup(void) {
  int n = 0;
  for (int r = 0; r < 8; r++) for (int x = 0; x < 16; x++) pg_idx[r][x] = -1;
  for (int r = 0; r < 8; r++) {
    int cnt = (r & 1) ? 8 : 7;
    for (int c = 0; c < cnt; c++) {
      int dx = 2 * c + ((r & 1) ? 0 : 1);
      pg_idx[r][dx] = (short)n;
      CX[n] = dx * 0.5f - 3.5f;
      CY[n] = (r - 3.5f) * SQ3H;
      ZONE[n] = -1;
      n++;
    }
  }
  static const int D[6][2] = {{2, 0}, {1, -1}, {-1, -1}, {-2, 0}, {-1, 1}, {1, 1}};
  for (int r = 0; r < 8; r++)
    for (int x = 0; x < 16; x++) {
      int c = pg_idx[r][x];
      if (c < 0) continue;
      for (int d = 0; d < 6; d++) {
        int nx = x + D[d][0], nr = r + D[d][1];
        NB[c][d] = (nx < 0 || nx > 15 || nr < 0 || nr > 7) ? -1 : pg_idx[nr][nx];
      }
    }
  S.ncell = n;
  HALF_W = 4.15f;
  HALF_H = 3.75f;
}
static int pg_moves(int src, int mark) {
  int cnt = 0;
  for (int d = 0; d < 6; d++) {
    int n = NB[src][d];
    while (n >= 0 && S.value[n] > 0 && S.owner[n] < 0) {
      cnt++;
      if (mark) S.flag[n] |= F_LEGAL;
      n = NB[n][d];
    }
  }
  return cnt;
}
static int pg_can_move(int p) {
  for (int c = 0; c < S.ncell; c++)
    if (S.owner[c] == p && pg_moves(c, 0) > 0) return 1;
  return 0;
}
static void pg_mark_placement(void) {
  clear_flag(F_LEGAL);
  for (int c = 0; c < S.ncell; c++)
    if (S.value[c] == 1 && S.owner[c] < 0) S.flag[c] |= F_LEGAL;
}
/* A player with no move left lifts their penguins and keeps the tiles under them. */
static void pg_strand(void) {
  for (int p = 0; p < 3; p++) {
    if (!S.alive[p] || pg_can_move(p)) continue;
    S.alive[p] = 0;
    S.skipped |= 1 << p;
    for (int c = 0; c < S.ncell; c++)
      if (S.owner[c] == p) {
        S.score[p] += S.value[c];
        S.aux[p]++;
        S.value[c] = 0;
        S.owner[c] = -1;
      }
  }
}
static void pg_next(void) {
  pg_strand();
  for (int k = 1; k <= 3; k++) {
    int p = (S.turn + k) % 3;
    if (S.alive[p]) { S.turn = p; return; }
  }
  S.phase = 2;
  pick_winner();
}
static void pg_init(void) {
  pg_setup();
  for (int i = 0; i < 60; i++) S.value[i] = i < 30 ? 1 : (i < 50 ? 2 : 3);
  for (int i = 59; i > 0; i--) {
    int j = (int)(rnd() % (u32)(i + 1));
    u8 t = S.value[i]; S.value[i] = S.value[j]; S.value[j] = t;
  }
  for (int p = 0; p < 3; p++) S.alive[p] = 1;
  S.phase = 0;
  pg_mark_placement();
}
static int pg_tap(int c) {
  if (S.phase == 0) {
    if (!(S.flag[c] & F_LEGAL)) return 0;
    S.owner[c] = (i8)S.turn;
    S.placed[S.turn]++;
    S.last_from = -1;
    S.last_to = c;
    S.last_val = 0;
    S.move_no++;
    S.skipped = 0;
    if (S.placed[0] + S.placed[1] + S.placed[2] == 9) {
      S.phase = 1;
      clear_flag(F_LEGAL);
      pg_next();
    } else {
      S.turn = (S.turn + 1) % 3;
      pg_mark_placement();
    }
    return 2;
  }
  if (S.owner[c] == S.turn) {
    clear_flag(F_LEGAL);
    if (S.sel == c) { S.sel = -1; return 1; }
    S.sel = c;
    pg_moves(c, 1);
    return 1;
  }
  if (S.sel >= 0 && (S.flag[c] & F_LEGAL)) {
    int src = S.sel;
    S.score[S.turn] += S.value[src];
    S.aux[S.turn]++;
    S.last_val = S.value[src];
    S.value[src] = 0;
    S.owner[src] = -1;
    S.owner[c] = (i8)S.turn;
    S.last_from = src;
    S.last_to = c;
    S.sel = -1;
    clear_flag(F_LEGAL);
    S.move_no++;
    S.skipped = 0;
    pg_next();
    return 2;
  }
  if (S.sel >= 0) { S.sel = -1; clear_flag(F_LEGAL); return 1; }
  return 0;
}

/* ---------------- Hex Reversi ---------------- */
static short rv_idx[9][9];

static void rv_setup(void) {
  int n = 0;
  for (int r = -4; r <= 4; r++)
    for (int q = -4; q <= 4; q++) {
      int s = q + r;
      rv_idx[q + 4][r + 4] = -1;
      if (s < -4 || s > 4) continue;
      rv_idx[q + 4][r + 4] = (short)n;
      CX[n] = q + r * 0.5f;
      CY[n] = r * SQ3H;
      ZONE[n] = -1;
      n++;
    }
  static const int D[6][2] = {{1, 0}, {1, -1}, {0, -1}, {-1, 0}, {-1, 1}, {0, 1}};
  for (int r = -4; r <= 4; r++)
    for (int q = -4; q <= 4; q++) {
      int c = rv_idx[q + 4][r + 4];
      if (c < 0) continue;
      for (int d = 0; d < 6; d++) {
        int nq = q + D[d][0], nr = r + D[d][1];
        NB[c][d] = (nq < -4 || nq > 4 || nr < -4 || nr > 4) ? -1 : rv_idx[nq + 4][nr + 4];
      }
    }
  S.ncell = n;
  HALF_W = 4.7f;
  HALF_H = 4.2f;
}
static int rv_flips(int p, int c, int apply) {
  int total = 0;
  for (int d = 0; d < 6; d++) {
    int n = NB[c][d], k = 0;
    while (n >= 0 && S.owner[n] >= 0 && S.owner[n] != p) { k++; n = NB[n][d]; }
    if (k > 0 && n >= 0 && S.owner[n] == p) {
      total += k;
      if (apply) {
        int m = NB[c][d];
        while (m != n) {
          S.owner[m] = (i8)p;
          S.flag[m] |= F_CHANGED;
          m = NB[m][d];
        }
      }
    }
  }
  return total;
}
static int rv_mark(int p) {
  int cnt = 0;
  clear_flag(F_LEGAL);
  for (int c = 0; c < S.ncell; c++)
    if (S.owner[c] < 0 && rv_flips(p, c, 0) > 0) { S.flag[c] |= F_LEGAL; cnt++; }
  return cnt;
}
static void rv_count(void) {
  for (int p = 0; p < 3; p++) S.score[p] = S.aux[p] = 0;
  for (int c = 0; c < S.ncell; c++) if (S.owner[c] >= 0) S.score[S.owner[c]]++;
}
static void rv_init(void) {
  rv_setup();
  int center = rv_idx[4][4];
  for (int d = 0; d < 6; d++) S.owner[NB[center][d]] = (i8)(d % 3);
  S.phase = 1;
  rv_count();
  rv_mark(0);
}
static int rv_tap(int c) {
  if (!(S.flag[c] & F_LEGAL)) return 0;
  clear_flag(F_CHANGED);
  for (int i = 0; i < S.ncell; i++) S.prev[i] = S.owner[i];
  rv_flips(S.turn, c, 1);
  S.owner[c] = (i8)S.turn;
  S.flag[c] |= F_CHANGED;
  S.last_from = -1;
  S.last_to = c;
  S.move_no++;
  rv_count();
  S.skipped = 0;
  for (int k = 1; k <= 3; k++) {
    int p = (S.turn + k) % 3;
    if (rv_mark(p) > 0) { S.turn = p; return 2; }
    S.skipped |= 1 << p;
  }
  S.skipped = 0;
  S.phase = 2;
  clear_flag(F_LEGAL);
  pick_winner();
  return 2;
}

/* ---------------- shared API ---------------- */
EXPORT(init) void init(int game, u32 seed) {
  memset(&S, 0, sizeof(S));
  S.game = game;
  S.rng = seed ? seed : 0x9E3779B9u;
  S.sel = -1;
  S.last_from = S.last_to = -1;
  for (int i = 0; i < MAXC; i++) { S.owner[i] = -1; S.prev[i] = -1; }
  PATHLEN = 0;
  if (game == 0) cc_init();
  else if (game == 1) pg_init();
  else rv_init();
}
/* returns 0 nothing, 1 selection changed, 2 move made */
EXPORT(tap) int tap(int c) {
  if (c < 0 || c >= S.ncell || S.phase == 2) return 0;
  if (S.game == 0) return cc_tap(c);
  if (S.game == 1) return pg_tap(c);
  return rv_tap(c);
}
EXPORT(pick) int pick(float x, float y) {
  int best = -1;
  float bd = 0.34f;
  for (int c = 0; c < S.ncell; c++) {
    float dx = CX[c] - x, dy = CY[c] - y, d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
/* call after copying a saved state back into state_ptr() */
EXPORT(restored) void restored(void) { PATHLEN = 0; }

EXPORT(state_ptr) void *state_ptr(void) { return &S; }
EXPORT(state_size) int state_size(void) { return (int)sizeof(S); }
EXPORT(inst_ptr) float *inst_ptr(void) { return INST; }
EXPORT(cx_ptr) float *cx_ptr(void) { return CX; }
EXPORT(cy_ptr) float *cy_ptr(void) { return CY; }
EXPORT(owner_ptr) i8 *owner_ptr(void) { return S.owner; }
EXPORT(value_ptr) u8 *value_ptr(void) { return S.value; }
EXPORT(flag_ptr) u8 *flag_ptr(void) { return S.flag; }
EXPORT(zone_ptr) i8 *zone_ptr(void) { return ZONE; }
EXPORT(ncell) int ncell(void) { return S.ncell; }
EXPORT(turn) int turn(void) { return S.turn; }
EXPORT(phase) int phase(void) { return S.phase; }
EXPORT(sel) int sel(void) { return S.sel; }
EXPORT(move_no) int move_no(void) { return S.move_no; }
EXPORT(winner_mask) int winner_mask(void) { return S.winner_mask; }
EXPORT(skipped) int skipped(void) { return S.skipped; }
EXPORT(score) int score(int p) { return S.score[p]; }
EXPORT(aux) int aux(int p) { return S.aux[p]; }
EXPORT(alive) int alive(int p) { return S.alive[p]; }
EXPORT(placed) int placed(int p) { return S.placed[p]; }
EXPORT(path_len) int path_len(void) { return PATHLEN; }
EXPORT(half_w) float half_w(void) { return HALF_W; }
EXPORT(half_h) float half_h(void) { return HALF_H; }

/* ---------------- draw list ----------------
 * 8 floats per instance: x, y, size, shape, colour index, alpha, p1, p2
 * shapes: 0 disc, 1 ring (p1 = thickness), 2 hex, 3 hex outline (p1 = thickness),
 *         4 playing piece, 5 hole, 6 tile
 * colours: 0-2 players, 3 hole, 4 unused, 5 bone, 6 ice, 7 ink, 8 cell, 9 cell line, 10 water line */
static void put(float x, float y, float size, int shape, int col, float alpha, float p1) {
  if (NI >= MAXI) return;
  float *o = INST + NI * 8;
  o[0] = x; o[1] = y; o[2] = size; o[3] = (float)shape;
  o[4] = (float)col; o[5] = alpha; o[6] = p1; o[7] = 0;
  NI++;
}
static float clamp01(float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
static float smooth(float t) { t = clamp01(t); return t * t * (3 - 2 * t); }
static float grow(int c, float intro) {
  float d = __builtin_sqrtf(CX[c] * CX[c] + CY[c] * CY[c]);
  return smooth(intro * 2.3f - d * 0.15f);
}

static void cc_build(float t, float pulse, float intro) {
  for (int c = 0; c < S.ncell; c++) {
    float g = grow(c, intro);
    if (ZONE[c] >= 0) put(CX[c], CY[c], 0.47f * g, 0, ZONE[c] % 3, 0.2f, 0);
    put(CX[c], CY[c], 0.3f * g, 5, 3, 1, 0);
  }
  if (S.last_from >= 0)
    put(CX[S.last_from], CY[S.last_from], 0.36f, 1, 5, 0.3f, 0.05f);
  for (int c = 0; c < S.ncell; c++)
    if (S.flag[c] & F_LEGAL) {
      put(CX[c], CY[c], 0.4f, 1, S.turn, 0.6f + 0.4f * pulse, 0.09f);
      put(CX[c], CY[c], 0.11f, 0, S.turn, 1, 0);
    }
  int moving = (t < 1 && PATHLEN >= 2 && S.last_to >= 0) ? S.last_to : -1;
  for (int c = 0; c < S.ncell; c++) {
    if (S.owner[c] < 0 || c == moving) continue;
    put(CX[c], CY[c], 0.4f * grow(c, intro), 4, S.owner[c], 1, 0);
  }
  if (S.sel >= 0) put(CX[S.sel], CY[S.sel], 0.52f, 1, 5, 1, 0.07f);
  if (moving >= 0) {
    int segs = PATHLEN - 1;
    float f = smooth(t) * segs;
    int i = (int)f;
    if (i >= segs) i = segs - 1;
    float u = f - i;
    int a = PATH[i], b = PATH[i + 1];
    float lift = 1 + 0.9f * u * (1 - u);
    put(CX[a] + (CX[b] - CX[a]) * u, CY[a] + (CY[b] - CY[a]) * u, 0.4f * lift, 4, S.owner[moving], 1, 0);
  }
}

static void pg_build(float t, float pulse, float intro) {
  const float R = 0.5774f;
  for (int c = 0; c < S.ncell; c++) {
    float g = grow(c, intro);
    if (S.value[c] == 0) {
      put(CX[c], CY[c], R * 0.9f * g, 3, 10, 1, 0.03f);
      continue;
    }
    put(CX[c], CY[c], R * 0.94f * g, 6, 6, 1, 0);
    if (S.flag[c] & F_LEGAL) {
      if (S.phase == 0) {
        put(CX[c], CY[c], 0.25f, 1, S.turn, 0.55f + 0.45f * pulse, 0.07f);
      } else {
        put(CX[c], CY[c], R * 0.94f, 2, S.turn, 0.3f + 0.2f * pulse, 0);
        put(CX[c], CY[c], R * 0.94f, 3, S.turn, 1, 0.08f);
      }
    }
    if (S.owner[c] < 0) {
      int n = S.value[c];
      for (int i = 0; i < n; i++)
        put(CX[c] + (i - (n - 1) * 0.5f) * 0.21f, CY[c], 0.075f * g, 0, 7, 1, 0);
    }
  }
  if (t < 1 && S.last_from >= 0 && S.last_val > 0 && S.value[S.last_from] == 0)
    put(CX[S.last_from], CY[S.last_from], R * 0.94f * (1 - 0.3f * t), 6, 6, 1 - smooth(t), 0);
  for (int pass = 0; pass < 2; pass++)
    for (int c = 0; c < S.ncell; c++) {
      if (S.owner[c] < 0) continue;
      int mv = (c == S.last_to && t < 1);
      if (mv != pass) continue;
      float x = CX[c], y = CY[c], sz = 0.35f;
      if (mv && S.last_from >= 0) {
        float u = smooth(t);
        x = CX[S.last_from] + (x - CX[S.last_from]) * u;
        y = CY[S.last_from] + (y - CY[S.last_from]) * u;
      } else if (mv) {
        sz *= smooth(t * 1.6f);
      }
      put(x, y, sz + 0.035f, 0, 7, 1, 0);
      put(x, y, sz, 4, S.owner[c], 1, 0);
      put(x, y, sz * 0.36f, 0, 5, 0.92f, 0);
      if (c == S.sel) put(x, y, 0.5f, 1, 7, 1, 0.07f);
    }
}

static void rv_build(float t, float pulse, float intro) {
  const float R = 0.5774f;
  for (int c = 0; c < S.ncell; c++) {
    float g = grow(c, intro);
    put(CX[c], CY[c], R * 0.95f * g, 2, 8, 1, 0);
    put(CX[c], CY[c], R * 0.95f * g, 3, 9, 1, 0.04f);
  }
  for (int c = 0; c < S.ncell; c++)
    if (S.flag[c] & F_LEGAL) {
      put(CX[c], CY[c], 0.25f, 1, S.turn, 0.6f + 0.4f * pulse, 0.07f);
    }
  for (int c = 0; c < S.ncell; c++) {
    if (S.owner[c] < 0) continue;
    float sz = 0.39f * grow(c, intro);
    int col = S.owner[c];
    if ((S.flag[c] & F_CHANGED) && t < 1) {
      if (S.prev[c] < 0) sz *= smooth(t * 2.2f);
      else {
        float u = clamp01(t * 1.5f - 0.35f);
        float k = 1 - 2 * u;
        if (k < 0) k = -k;
        if (u < 0.5f) col = S.prev[c];
        sz *= 0.25f + 0.75f * k;
      }
    }
    put(CX[c], CY[c], sz, 4, col, 1, 0);
  }
  if (S.last_to >= 0 && S.owner[S.last_to] >= 0)
    put(CX[S.last_to], CY[S.last_to], 0.09f, 0, 7, 0.85f, 0);
}

/* t: progress of the last move's animation 0..1, pulse 0..1, intro 0..1 */
EXPORT(build) int build(float t, float pulse, float intro) {
  NI = 0;
  if (S.game == 0) cc_build(t, pulse, intro);
  else if (S.game == 1) pg_build(t, pulse, intro);
  else rv_build(t, pulse, intro);
  return NI;
}
