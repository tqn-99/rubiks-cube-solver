// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver,
// 6 December 2026" ($150, 50 paid). Node 22, stdlib only, no network, fully
// deterministic: every search limit is a count of search nodes, never the
// clock, so two runs on one set write the same bytes.
//
// Method: Herbert Kociemba's two-phase algorithm, implemented here from
// scratch. A cube is solved in two phases: first into the subgroup generated
// by <U, D, R2, F2, L2, B2> (all corners and edges oriented, the four middle
// slice edges back in the slice), then inside that subgroup to solved.
// Phase 1 is guided by orientation + slice pruning tables, phase 2 by
// permutation + slice pruning tables, all built at run time by breadth-first
// search. The search keeps the shortest solution it finds inside a fixed
// node budget.
//
// On top of the plain two-phase search this entry runs each cube six ways
// and keeps the shortest answer: the cube as drawn and its inverse, each
// under the three choices of which face pair is "up" (U/D, R/L, F/B). The
// inverse and the re-aimed cubes explore different search trees, and the
// best of the six is often a move or two shorter. A plain first solution of
// at most 22 moves is always kept as a fallback, so no cube is ever left
// unanswered. Phase 1 is also guided by an exact joint (twist, flip)
// pruning table (see buildTFTable), which dominates the two separate
// orientation tables and typically saves a move on about one cube in four.
//
// Scoring (checker): 200 + 800 * min(1, par/moves)^2 per cube, par = the
// scramble's length less two (14..16). Practice set: 716,323 (v2: 706,600;
// house baseline two-phase 1.0.0: 585,405). v3 change vs v2: node budget per
// improvement run raised 3,000,000 -> 6,000,000 (the only change); verified
// paired on practice + 60 out-of-sample cubes (seed 20261207, official
// generator rules): OOS mean 757,892 vs v2 734,709 (+23,183). Deterministic
// (two runs byte-identical). Estimated server run time ~17 s of the 60 s
// wall (VM CPU time ~36 s on practice; wall noisy on shared CPU).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cube
// Faces in Kociemba order. A move number is face*3 + power, power 0 a
// clockwise quarter turn, 1 a half turn, 2 a counter-clockwise quarter turn
// (half-turn metric: each counts one move).
const FACE = 'URFDLB';
const moveName = (m) => FACE[(m / 3) | 0] + ['', '2', "'"][m % 3];
const moveNum = (tok) => {
  const m = /^([URFDLB])([2']?)$/.exec(tok);
  return m === null ? -1 : FACE.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2);
};

// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge slots:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// The six quarter turns as cubie permutations. For a turn t, the cubie now
// at slot i is the one that was at slot t.cp[i], twisted by t.co[i]
// (corners) / flipped by t.eo[i] (edges). These are the standard face-turn
// tables of the cubie model.
const TURN = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// A cube in cubie form: cp/co the 8 corners, ep/eo the 12 edges.
class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  turn(m) {
    const t = TURN[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) {
      const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
      for (let i = 0; i < 8; i++) { cp[i] = this.cp[t.cp[i]]; co[i] = (this.co[t.cp[i]] + t.co[i]) % 3; }
      for (let i = 0; i < 12; i++) { ep[i] = this.ep[t.ep[i]]; eo[i] = (this.eo[t.ep[i]] + t.eo[i]) % 2; }
      this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    }
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

// Facelet positions (0..53, faces U R F D L B, nine each row by row as seen
// from outside) of each corner's and each edge's stickers, in the order of
// the colour names below. This is the net of the cube as drawn in the kit.
const CORNER_AT = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_AT = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COL = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COL = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACE[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++) out[CORNER_AT[i][(n + c.co[i]) % 3]] = CORNER_COL[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++) out[EDGE_AT[i][(n + c.eo[i]) % 2]] = EDGE_COL[c.ep[i]][n];
  return out.join('');
}

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACE[i]) return null;
  const c = new Cube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_AT[i][ori]] !== 'U' && s[CORNER_AT[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_AT[i][(ori + 1) % 3]], b = s[CORNER_AT[i][(ori + 2) % 3]];
    const j = CORNER_COL.findIndex((cc) => cc[0] === s[CORNER_AT[i][ori]] && cc[1] === a && cc[2] === b);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_AT[i][0]], b = s[EDGE_AT[i][1]];
    let j = EDGE_COL.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COL.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// The inverse cube: undoing it undoes the cube. cp/ep inverted, orientations
// negated (corners) / kept (edges).
function invertCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return new Cube({ cp, co, ep, eo });
}
// The inverse of a move string: reverse order, each move inverted.
function invertMoves(moves) {
  const inv = { '': "'", "'": '', '2': '2' };
  return moves.slice().reverse().map((t) => t[0] + inv[t.slice(1)]);
}

// ------------------------------------------------------------------ coordinates
// Kociemba coordinates: each is a small integer naming one aspect of the
// cube, with get/set on a Cube. Twist (corner orientation, 3^7), flip (edge
// orientation, 2^11), slice (which slots hold the four middle-slice edges
// and in what order, 495*24), corner6 (corners 0..5, 28*720), edge6 (edges
// 0..5, 28*720 in the subgroup), edge3a (edges 0..2, 220*6) and edge3b
// (edges 3..5, 220*6). A coordinate's get reads only the cubies it names;
// its set writes those and -1 (don't care) elsewhere.

const cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) { s *= n - i; s /= i + 1; }
  return s;
};
const fact = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
// Combination index of a sorted slot list (combinadic).
const combRank = (slots) => {
  let r = 0;
  for (let i = 0; i < slots.length; i++) r += cnk(slots[i], i + 1);
  return r;
};
const combUnrank = (rank, n, k) => {
  const slots = [];
  let r = rank, x = k;
  for (let s = n - 1; s >= 0 && x > 0; s--) {
    const c = cnk(s, x);
    if (r >= c) { slots.unshift(s); r -= c; x--; }
  }
  return slots;
};
// Lehmer rank of a permutation (order lists the items in slot order).
const permRank = (order, values) => {
  const rest = values.slice();
  let r = 0;
  for (let i = 0; i < order.length; i++) {
    const idx = rest.indexOf(order[i]);
    r += idx * fact(order.length - 1 - i);
    rest.splice(idx, 1);
  }
  return r;
};
const permUnrank = (rank, values) => {
  const rest = values.slice();
  const order = [];
  let r = rank;
  for (let i = 0; i < values.length; i++) {
    const f = fact(values.length - 1 - i);
    const idx = (r / f) | 0;
    r %= f;
    order.push(rest[idx]);
    rest.splice(idx, 1);
  }
  return order;
};
// Combined combination+permutation coordinate for a set of cubies.
function permCoordGet(arr, items, nslots) {
  const slots = [], order = [];
  for (let i = 0; i < nslots; i++) {
    if (items.includes(arr[i])) { slots.push(i); order.push(arr[i]); }
  }
  return combRank(slots) * fact(items.length) + permRank(order, items);
}
function permCoordSet(arr, items, nslots, v) {
  const k = items.length;
  const comb = (v / fact(k)) | 0, perm = v % fact(k);
  const slots = combUnrank(comb, nslots, k);
  const order = permUnrank(perm, items);
  for (let i = 0; i < nslots; i++) arr[i] = -1;
  for (let i = 0; i < k; i++) arr[slots[i]] = order[i];
}

const COORD = {
  twist: {
    size: 2187,
    get(c) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; },
    set(c, v) { let s = 0; for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; s += c.co[i]; v = (v / 3) | 0; } c.co[7] = (3 - (s % 3)) % 3; },
  },
  flip: {
    size: 2048,
    get(c) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; },
    set(c, v) { let s = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; s += c.eo[i]; v = (v / 2) | 0; } c.eo[11] = (2 - (s % 2)) % 2; },
  },
  slice: { // middle-slice edges 8..11: 495 combinations x 24 orders
    size: 11880,
    get(c) { return permCoordGet(c.ep, [8, 9, 10, 11], 12); },
    set(c, v) { permCoordSet(c.ep, [8, 9, 10, 11], 12, v); },
  },
  corner6: { // corners 0..5: 28 combinations x 720 orders
    size: 20160,
    get(c) { return permCoordGet(c.cp, [0, 1, 2, 3, 4, 5], 8); },
    set(c, v) { permCoordSet(c.cp, [0, 1, 2, 3, 4, 5], 8, v); },
  },
  edge6: { // edges 0..5: 28 combinations x 720 orders inside the subgroup
    size: 20160,
    get(c) { return permCoordGet(c.ep, [0, 1, 2, 3, 4, 5], 12); },
    set(c, v) { permCoordSet(c.ep, [0, 1, 2, 3, 4, 5], 12, v); },
  },
  edge3a: { // edges 0..2: 220 combinations x 6 orders
    size: 1320,
    get(c) { return permCoordGet(c.ep, [0, 1, 2], 12); },
    set(c, v) { permCoordSet(c.ep, [0, 1, 2], 12, v); },
  },
  edge3b: { // edges 3..5: 220 combinations x 6 orders
    size: 1320,
    get(c) { return permCoordGet(c.ep, [3, 4, 5], 12); },
    set(c, v) { permCoordSet(c.ep, [3, 4, 5], 12, v); },
  },
};

const cornerParity = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ------------------------------------------------------------------ tables
// Move table for a coordinate: entry [value*18 + move] is the coordinate
// after that move. Built by setting a fresh cube to each value and turning
// it. A quarter turn is applied four times to return to the start, so the
// three powers of one face come from three successive quarter turns.
function buildMoveTable(coord) {
  const table = new Int32Array(coord.size * 18);
  const cube = new Cube();
  for (let i = 0; i < coord.size; i++) {
    coord.set(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        cube.turn(f * 3);
        table[i * 18 + f * 3 + p] = coord.get(cube);
      }
      cube.turn(f * 3);
    }
  }
  return table;
}
// Breadth-first distances from `root` over a move graph given by next(i, m).
function buildPruneTable(size, moves, next, root = 0) {
  const dist = new Uint8Array(size).fill(255);
  dist[root] = 0;
  const queue = [root];
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head], d = dist[i];
    for (const m of moves) {
      const j = next(i, m);
      if (j >= 0 && j < size && dist[j] === 255) { dist[j] = d + 1; queue.push(j); }
    }
  }
  return dist;
}

// Joint (twist, flip) pruning table: exact BFS distance of the pair to
// (0, 0), ignoring slice. 2187*2048 states, max depth 9. Any phase-1
// sequence must orient every corner and edge, so this distance is a lower
// bound on the remaining phase-1 moves, and it dominates the max of the
// two separate (slice, twist) / (slice, flip) tables whenever the two
// orientations interact. Built once, ~1-2 s, 4.5 MB.
const TF_SIZE = 2187 * 2048;
function buildTFTable(mt) {
  const dist = new Uint8Array(TF_SIZE).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(TF_SIZE);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i];
    const twist = (i / 2048) | 0, flip = i % 2048;
    const tb = twist * 18, fb = flip * 18;
    for (let m = 0; m < 18; m++) {
      const j = mt.twist[tb + m] * 2048 + mt.flip[fb + m];
      if (dist[j] === 255) { dist[j] = d + 1; queue[tail++] = j; }
    }
  }
  return dist;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
// Phase 2 moves only: U U2 U' R2 F2 D D2 D' L2 B2.
const SUB_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
// Slice positions are 495 combinations; in the subgroup they are the four
// slice slots, combination index 494.
const N_SLICE_POS = 495;
const SLICE_HOME = 494;

let T = null;
function buildTables() {
  if (T) return T;
  const mt = {};
  for (const name of Object.keys(COORD)) mt[name] = buildMoveTable(COORD[name]);
  // Merge: the edge6 coordinate of a subgroup cube from its two halves
  // (edges 0..2 and 3..5). In the subgroup both halves are under 336.
  const merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.edge3a.set(a, x);
      COORD.edge3b.set(b, y);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = bad ? -1 : COORD.edge6.get(b);
    }
  }
  // Phase-1 pruning: (slice position, twist) and (slice position, flip).
  // A new slice position depends only on the old one, so the representative
  // slice coordinate slicePos*24 (order 0) gives it: result / 24. The
  // subgroup is slice position 494 (the four slice edges in their home
  // slots) with zero twist/flip, so the BFS root is index 494, not 0.
  const slicePosAfter = (slicePos, m) => (mt.slice[slicePos * 24 * 18 + m] / 24) | 0;
  const p1twist = buildPruneTable(N_SLICE_POS * 2187, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE_POS, twist = (i / N_SLICE_POS) | 0;
    return mt.twist[twist * 18 + m] * N_SLICE_POS + slicePosAfter(slice, m);
  }, SLICE_HOME);
  const p1flip = buildPruneTable(N_SLICE_POS * 2048, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE_POS, flip = (i / N_SLICE_POS) | 0;
    return mt.flip[flip * 18 + m] * N_SLICE_POS + slicePosAfter(slice, m);
  }, SLICE_HOME);
  // Joint exact (twist, flip) distance, ignoring slice (see buildTFTable).
  const tfDist = buildTFTable(mt);
  // Phase-2 pruning: (slice order, corner6, parity) and (slice order,
  // edge6, parity). In the subgroup the slice position is SLICE_HOME, so the
  // slice coordinate is SLICE_HOME*24 + order and the order after a move is
  // the new coordinate mod 24. Parity flips on quarter turns, holds on half.
  const parityAfter = (parity, m) => parity ^ (m % 3 === 1 ? 0 : 1);
  const p2corner = buildPruneTable(24 * 20160 * 2, SUB_MOVES, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % 24, c = ((i / 2 / 24) | 0);
    return (mt.corner6[c * 18 + m] * 24 + (mt.slice[(SLICE_HOME * 24 + slice) * 18 + m] % 24)) * 2 + parityAfter(parity, m);
  });
  const p2edge = buildPruneTable(24 * 20160 * 2, SUB_MOVES, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % 24, c = ((i / 2 / 24) | 0);
    return (mt.edge6[c * 18 + m] * 24 + (mt.slice[(SLICE_HOME * 24 + slice) * 18 + m] % 24)) * 2 + parityAfter(parity, m);
  });
  T = { mt, merge, p1twist, p1flip, p2corner, p2edge, tfDist };
  return T;
}

// ------------------------------------------------------------------ search
// Moves allowed after a move of face `last` (6 = none yet): no face twice
// running, and opposite faces only in the order U D, R L, F B (U D and D U
// reach the same cube, so one order suffices).
function allowedMoves(last, phase2) {
  const pool = phase2 ? SUB_MOVES : ALL_MOVES;
  const out = [];
  for (const m of pool) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    out.push(m);
  }
  return out;
}
const IN_SUB = new Uint8Array(18);
for (const m of SUB_MOVES) IN_SUB[m] = 1;

// Phase-1 depths in the order they are tried: ascending, so the shortest
// phase-1 parts (and with them the shortest solutions) are found first.
const D1_ASC = Array.from({ length: 23 }, (_, i) => i);

// The shortest solution of `cube` within maxLen moves and nodeBudget search
// nodes (or, with first, the first one found). Deterministic: the budget is
// counted in nodes, never in wall time. Returns {moves, nodes}.
function search(cube, maxLen, nodeBudget, first, d1order) {
  const { mt, merge, p1twist, p1flip, p2corner, p2edge, tfDist } = T;
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const slice0 = COORD.slice.get(cube);
  const slicePos0 = (slice0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const corner60 = COORD.corner6.get(cube);
  const edge3a0 = COORD.edge3a.get(cube);
  const edge3b0 = COORD.edge3b.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slicePos) =>
    Math.max(p1flip[flip * N_SLICE_POS + slicePos], p1twist[twist * N_SLICE_POS + slicePos], tfDist[twist * 2048 + flip]);
  const dist2 = (edge6, corner6, sliceOrd, parity) =>
    Math.max(p2edge[(edge6 * 24 + sliceOrd) * 2 + parity], p2corner[(corner6 * 24 + sliceOrd) * 2 + parity]);
  const parityAfter = (parity, m) => parity ^ (m % 3 === 1 ? 0 : 1);

  function phase2(depth, togo, edge6, corner6, sliceOrd, parity, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(edge6, corner6, sliceOrd, parity) === 0;
    if (dist2(edge6, corner6, sliceOrd, parity) > togo) return false;
    for (const m of allowedMoves(last, true)) {
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        mt.edge6[edge6 * 18 + m], mt.corner6[corner6 * 18 + m],
        mt.slice[(SLICE_HOME * 24 + sliceOrd) * 18 + m] % 24,
        parityAfter(parity, m), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let corner6 = corner60, slice = slice0, parity = parity0;
    let edge3a = edge3a0, edge3b = edge3b0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      corner6 = mt.corner6[corner6 * 18 + m];
      slice = mt.slice[slice * 18 + m];
      parity = parityAfter(parity, m);
      edge3a = mt.edge3a[edge3a * 18 + m];
      edge3b = mt.edge3b[edge3b * 18 + m];
    }
    const edge6 = merge[edge3a * 336 + edge3b];
    const sliceOrd = slice % 24;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(edge6, corner6, sliceOrd, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, edge6, corner6, sliceOrd, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slicePos, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      // In the subgroup, and the phase boundary is unambiguous (the last
      // phase-1 move is not itself a subgroup move).
      if (dist1(flip, twist, slicePos) === 0 && (depth === 0 || !IN_SUB[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slicePos) > togo) return;
    for (const m of allowedMoves(last, false)) {
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        mt.flip[flip * 18 + m], mt.twist[twist * 18 + m],
        (mt.slice[slicePos * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (const d1 of d1order) {
    if (d1 >= bestLen || stop) continue;
    phase1(0, d1, flip0, twist0, slicePos0, 6);
  }
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ------------------------------------------------------------------ axes
// Re-aiming the cube: the three choices of which face pair is "up". A whole
// cube rotation moves each facelet to a new position and renames its colour;
// the 3D coordinates below give the facelet permutation for the two
// non-trivial rotations (about the F-B axis and about the R-L axis).
function faceletGeom(face, n) {
  const r = (n - 1) / 3 | 0, c = (n - 1) % 3;
  switch (face) {
    case 'U': return { p: [c - 1, 1, r - 1], n: [0, 1, 0] };
    case 'D': return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] };
    case 'F': return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] };
    case 'B': return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] };
    case 'R': return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] };
    case 'L': return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] };
  }
}
const GEOM = [];
for (let f = 0; f < 6; f++) for (let n = 1; n <= 9; n++) GEOM.push({ idx: f * 9 + n - 1, ...faceletGeom(FACE[f], n) });
const geomKey = (p, n) => p.join(',') + '|' + n.join(',');
const GEOM_BY_KEY = new Map(GEOM.map((g) => [geomKey(g.p, g.n), g.idx]));
function rotationPerm(fn) {
  const perm = new Array(54);
  for (const g of GEOM) {
    const p2 = fn(g.p), n2 = fn(g.n);
    perm[GEOM_BY_KEY.get(geomKey(p2, n2))] = g.idx;
  }
  return perm;
}
const ROT = {
  id: Array.from({ length: 54 }, (_, i) => i),
  z: rotationPerm(([x, y, z]) => [y, -x, z]), // U -> R (R/L pair is up)
  x: rotationPerm(([x, y, z]) => [x, -z, y]), // U -> F (F/B pair is up)
};
// Colour rename under each rotation (old colour -> new colour).
const RENAME = {
  id: { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' },
  z: { U: 'R', R: 'D', F: 'F', D: 'L', L: 'U', B: 'B' },
  x: { U: 'F', R: 'R', F: 'D', D: 'B', L: 'L', B: 'U' },
};
// Move rename back: a move on a face in the rotated frame is a move on this
// face in the original frame (same power; a rotation keeps clockwise).
const UNROTATE_FACE = {
  id: { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' },
  z: { U: 'L', R: 'U', F: 'F', D: 'R', L: 'D', B: 'B' },
  x: { U: 'B', R: 'R', F: 'U', D: 'F', L: 'L', B: 'D' },
};
function rotateFacelets(s, perm, axis) {
  const fm = RENAME[axis];
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = fm[s[perm[j]]];
  return out.join('');
}
function unrotateMoves(names, axis) {
  const fm = UNROTATE_FACE[axis];
  return names.map((t) => fm[t[0]] + t.slice(1));
}

// ------------------------------------------------------------------ solve one cube
const NODES_PER_RUN = 6000000; // fixed node budget per improvement run
const IMPROVE_MAX = 20; // only look for solutions of at most 20 moves
const FALLBACK_NODES = 20000000;

function solveCube(cube) {
  buildTables();
  // Fallback first: a solution of at most 22 moves, always kept.
  const fb = search(cube, 22, FALLBACK_NODES, true, D1_ASC);
  let best = fb.moves ? fb.moves.map(moveName) : null;
  // Then improve it: the cube and its inverse, each under three aims.
  const inv = invertCube(cube);
  for (const [isInv, base] of [[false, cube], [true, inv]]) {
    for (const ax of ['id', 'z', 'x']) {
      const c2 = fromFacelets(rotateFacelets(toFacelets(base), ROT[ax], ax));
      if (!c2) continue;
      const r = search(c2, IMPROVE_MAX, NODES_PER_RUN, false, D1_ASC);
      if (!r.moves) continue;
      let names = unrotateMoves(r.moves.map(moveName), ax);
      if (isInv) names = invertMoves(names);
      if (!best || names.length < best.length) best = names;
    }
  }
  return best;
}

// ------------------------------------------------------------------ driver
const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildTables();
for (const id of readdirSync(IN_DIR).sort()) {
  const cube = fromFacelets(readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim());
  if (!cube) throw new Error(`${id}/cube.txt names no cube`);
  const sol = solveCube(cube);
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), (sol ?? []).join(' ') + '\n');
}

export { Cube, fromFacelets, toFacelets, invertCube, invertMoves, moveName, buildTables, search, solveCube, COORD, T };
