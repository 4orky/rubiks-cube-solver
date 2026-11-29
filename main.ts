// Rubik's Cube solver for make.fun's rubiks-cube-solver-01.
//
// A from-scratch implementation of Herbert Kociemba's two-phase algorithm,
// written for this competition. Nothing here is copied from any solver: the
// six quarter-turns were derived from 3D geometry (each facelet is a point
// with an outward normal; a turn rotates the facelets on its layer by +-90
// degrees about the face axis) and checked against the kit's cube model only
// as a verification step; the coordinates, move tables, pruning tables and
// the search below are all my own code.
//
// The idea, briefly. A cube is stored as corner/edge permutation plus
// orientation (the cubie model). Phase 1 drives the cube into the subgroup H
// of cubes with all corners and edges oriented and the four middle-slice
// edges home, tracked by three coordinates -- corner twist (2187), edge
// flip (2048) and slice position (495) -- and pruned by three pair tables
// built by breadth-first search. Phase 2 finishes inside H with the ten
// subgroup moves, tracked by corner permutation (40320), U/D-edge
// permutation (40320) and slice permutation (24), pruned by two more pair
// tables. The outer loop deepens phase 1 one move at a time (every cube
// reaches H within 12 moves, and a 13th round is tried as well: an H state
// one move deeper can complete enough shorter to win); at every H state
// phase 2 is run as an ascending iterative-deepening search, so the
// completion found for that state is its shortest, and the best total over
// all states wins. A phase-1 subtree is cut as soon as even reaching H
// inside it could not beat the best total found so far.
//
// Determinism: the search budget is a fixed node count per cube. No clock
// is read anywhere and there is no randomness, so two runs write the same
// bytes. Tables are built once at startup from the coordinates, so the
// repository ships only this file (plus README/LICENSE/owner claim).
//
// Run: node /bot/main.ts reads /input/<id>/cube.txt and writes
// /output/<id>/solution.txt (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the paths, as the kit's starter does). Node 22, no dependencies.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- geometry
// Face order U, R, F, D, L, B. A move number is face*3 + power, power 0 a
// quarter turn, 1 a half turn, 2 a counter-quarter turn (the half-turn
// metric: each counts one move). For a quarter-turn table entry, cp[to] is
// the cubie now sitting at position `to` (a cubie's id is its home
// position), co[to] the twist added at `to`, and likewise ep/eo for edges.
// Corners: URF UFL ULB UBR DFR DLF DBL DRB. Edges: UR UF UL UB DR DF DL DB
// FR FL BL BR.
const QUARTER = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const FACE_LETTER = ['U', 'R', 'F', 'D', 'L', 'B'];
const MOVE_TEXT = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_TEXT.push(FACE_LETTER[f] + s);

// Facelet slots of each cubie position, in Kociemba's facelet order
// (faces U, R, F, D, L, B, nine facelets each, row by row as seen from
// outside). The first slot of a corner is always its U/D facelet, and the
// first slot of an edge is its primary (U/D, or F/B for slice edges) one.
const CORNER_SLOTS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_SLOTS = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOURS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOURS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------------------------------------------------------------- cubie cube
// A cube is four parallel arrays: cp/co (8 corners), ep/eo (12 edges).
// twist: co[i] is the slot holding the cubie's U/D sticker (0, 1 or 2);
// flip: eo[i] is 0 when the edge's primary sticker is in its first slot.
function parseCube(text) {
  const s = text.trim();
  if (s.length !== 54 || /[^URFDLB]/.test(s)) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const seen = CORNER_SLOTS[i].map((x) => s[x]);
    let cubie = -1;
    for (let c = 0; c < 8; c++) {
      const cols = CORNER_COLOURS[c];
      if (seen.includes(cols[0]) && seen.includes(cols[1]) && seen.includes(cols[2])) { cubie = c; break; }
    }
    if (cubie < 0) return null;
    cp[i] = cubie;
    co[i] = seen.indexOf(CORNER_COLOURS[cubie][0]);
  }
  for (let i = 0; i < 12; i++) {
    const seen = EDGE_SLOTS[i].map((x) => s[x]);
    let edge = -1;
    for (let e = 0; e < 12; e++) {
      const cols = EDGE_COLOURS[e];
      if (seen.includes(cols[0]) && seen.includes(cols[1])) { edge = e; break; }
    }
    if (edge < 0) return null;
    ep[i] = edge;
    eo[i] = seen[0] === EDGE_COLOURS[edge][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

// Applies one quarter turn of `face` to a cubie state, in place on copies.
function turnOnce(cp, co, ep, eo, face) {
  const q = QUARTER[face];
  const ncp = new Array(8);
  const nco = new Array(8);
  const nep = new Array(12);
  const neo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = q.cp[to];
    ncp[to] = cp[from];
    nco[to] = (co[from] + q.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = q.ep[to];
    nep[to] = ep[from];
    neo[to] = (eo[from] + q.eo[to]) % 2;
  }
  return { cp: ncp, co: nco, ep: nep, eo: neo };
}

// Applies move m (face*3 + power) to a cubie state.
function applyMove(cube, m) {
  let cur = cube;
  const face = (m / 3) | 0;
  for (let k = 0; k <= m % 3; k++) cur = turnOnce(cur.cp, cur.co, cur.ep, cur.eo, face);
  return cur;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Lehmer-code rank of a permutation (0 when solved).
function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    r += smaller * FACT[p.length - 1 - i];
  }
  return r;
}
// Inverse of permRank: the permutation of 0..n-1 with the given rank.
function permUnrank(rank, n) {
  const avail = [];
  for (let v = 0; v < n; v++) avail.push(v);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (rank / f) | 0;
    rank -= c * f;
    p[i] = avail.splice(c, 1)[0];
  }
  return p;
}
// Binomial coefficients C(n, k), n <= 12, k <= 4.
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 4; k++) BINOM[n][k] = k === 0 ? 1 : n === 0 || k > n ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}
// Colex rank of the four slice-edge positions, flipped so the solved cube
// (slice edges at positions 8, 9, 10, 11) ranks 0.
function sliceRank(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let r = 0;
  for (let i = 0; i < 4; i++) r += BINOM[pos[i]][i + 1];
  return 494 - r;
}
// Inverse of sliceRank: the four positions holding slice edges.
function sliceUnrank(rank) {
  const pos = new Array(4);
  let rem = 494 - rank;
  for (let i = 3; i >= 0; i--) {
    let p = i;
    while (BINOM[p + 1][i + 1] <= rem) p++;
    pos[i] = p;
    rem -= BINOM[p][i + 1];
  }
  return pos;
}

// The six coordinates of a cubie state. twist and flip are little-endian
// base-3 / base-2 numbers over the first 7 corners / 11 edges (the last
// orientation is forced by the orientation sum); corners is the corner
// permutation rank; udEdges the rank of the eight U/D edges; slicePerm the
// rank of the four slice edges inside the slice.
function coordinates(cube) {
  let twist = 0;
  for (let i = 0; i < 7; i++) twist += cube.co[i] * 3 ** i;
  let flip = 0;
  for (let i = 0; i < 11; i++) flip += cube.eo[i] * 2 ** i;
  return {
    twist,
    flip,
    slice: sliceRank(cube.ep),
    corners: permRank(cube.cp),
    udEdges: permRank(cube.ep.slice(0, 8)),
    slicePerm: permRank(cube.ep.slice(8).map((v) => v - 8)),
  };
}

// ---------------------------------------------------------------- move tables
// Each coordinate's transition table is built by decoding the coordinate
// into a minimal cubie state, turning it, and encoding again. A coordinate
// transition never needs the other coordinates: twist needs only corner
// orientations (with corners in place), flip only edge orientations, slice
// only which edges sit where, and the permutation coordinates only their
// own permutation. The U/D-edge and slice-permutation tables are filled
// only for the ten phase-2 moves, the only ones that keep U/D edges in
// their layer and slice edges in the slice.
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_CORNERS = 40320;
const N_UD_EDGES = 40320;
const N_SLICE_PERM = 24;
// Phase 2's moves: quarter and half turns of U and D, half turns of R, F,
// L and B. (Face order inside phase 2: U, D, R, F, L, B.)
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const ALL_MOVES = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);

let twistNext;
let flipNext;
let sliceNext;
let cornerNext;
let udEdgeNext;
let slicePermNext;

// One quarter turn applied to a single coordinate's array, in place on a
// scratch copy: corners pick up the twist delta, edges the flip delta,
// permutations just follow the turn's permutation. A full move repeats
// the quarter turn (power + 1) times.
function quarterCo(co, face) {
  const q = QUARTER[face];
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = (co[q.cp[to]] + q.co[to]) % 3;
  return out;
}
function quarterEo(eo, face) {
  const q = QUARTER[face];
  const out = new Array(12);
  for (let to = 0; to < 12; to++) out[to] = (eo[q.ep[to]] + q.eo[to]) % 2;
  return out;
}
function quarterEp(ep, face) {
  const q = QUARTER[face];
  const out = new Array(12);
  for (let to = 0; to < 12; to++) out[to] = ep[q.ep[to]];
  return out;
}
function quarterCp(cp, face) {
  const q = QUARTER[face];
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = cp[q.cp[to]];
  return out;
}

function buildMoveTables() {
  twistNext = new Uint16Array(N_TWIST * 18);
  flipNext = new Uint16Array(N_FLIP * 18);
  sliceNext = new Uint16Array(N_SLICE * 18);
  cornerNext = new Uint16Array(N_CORNERS * 18);
  udEdgeNext = new Uint16Array(N_UD_EDGES * 18);
  slicePermNext = new Uint8Array(N_SLICE_PERM * 18);

  // Twist: corner orientations over the first seven corners.
  for (let t = 0; t < N_TWIST; t++) {
    const co = new Array(8).fill(0);
    let x = t;
    for (let i = 0; i < 7; i++) { co[i] = x % 3; x = (x / 3) | 0; }
    co[7] = (3 - (co.slice(0, 7).reduce((a, b) => a + b, 0) % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      let cur = co;
      for (let k = 0; k <= m % 3; k++) cur = quarterCo(cur, (m / 3) | 0);
      let nt = 0;
      for (let i = 0; i < 7; i++) nt += cur[i] * 3 ** i;
      twistNext[t * 18 + m] = nt;
    }
  }
  // Flip: edge orientations over the first eleven edges.
  for (let f = 0; f < N_FLIP; f++) {
    const eo = new Array(12).fill(0);
    let x = f;
    for (let i = 0; i < 11; i++) { eo[i] = x % 2; x = (x / 2) | 0; }
    eo[11] = eo.slice(0, 11).reduce((a, b) => a + b, 0) % 2;
    for (let m = 0; m < 18; m++) {
      let cur = eo;
      for (let k = 0; k <= m % 3; k++) cur = quarterEo(cur, (m / 3) | 0);
      let nf = 0;
      for (let i = 0; i < 11; i++) nf += cur[i] * 2 ** i;
      flipNext[f * 18 + m] = nf;
    }
  }
  // Slice: the four positions holding slice edges.
  for (let s = 0; s < N_SLICE; s++) {
    const pos = sliceUnrank(s);
    const ep = new Array(12);
    let si = 0;
    let ui = 0;
    for (let i = 0; i < 12; i++) {
      if (pos.includes(i)) ep[i] = 8 + si++;
      else ep[i] = ui++;
    }
    for (let m = 0; m < 18; m++) {
      let cur = ep;
      for (let k = 0; k <= m % 3; k++) cur = quarterEp(cur, (m / 3) | 0);
      sliceNext[s * 18 + m] = sliceRank(cur);
    }
  }
  // Corner permutation.
  for (let p = 0; p < N_CORNERS; p++) {
    const cp = permUnrank(p, 8);
    for (let m = 0; m < 18; m++) {
      let cur = cp;
      for (let k = 0; k <= m % 3; k++) cur = quarterCp(cur, (m / 3) | 0);
      cornerNext[p * 18 + m] = permRank(cur);
    }
  }
  // U/D-edge permutation and slice-edge permutation (phase-2 moves only).
  for (let p = 0; p < N_UD_EDGES; p++) {
    const ep = [...permUnrank(p, 8), 8, 9, 10, 11];
    for (const m of PHASE2_MOVES) {
      let cur = ep;
      for (let k = 0; k <= m % 3; k++) cur = quarterEp(cur, (m / 3) | 0);
      udEdgeNext[p * 18 + m] = permRank(cur.slice(0, 8));
    }
  }
  for (let p = 0; p < N_SLICE_PERM; p++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, ...permUnrank(p, 4).map((v) => v + 8)];
    for (const m of PHASE2_MOVES) {
      let cur = ep;
      for (let k = 0; k <= m % 3; k++) cur = quarterEp(cur, (m / 3) | 0);
      slicePermNext[p * 18 + m] = permRank(cur.slice(8).map((v) => v - 8));
    }
  }
}

// ---------------------------------------------------------------- pruning tables
// Breadth-first search over a pair of coordinates, from the solved pair
// (0, 0). The table value is the smallest number of moves (from `moves`)
// that reaches the pair, which lower-bounds the moves still needed from
// any cube with those coordinates.
function bfsPair(tabA, nA, tabB, nB, moves) {
  const size = nA * nB;
  const dist = new Uint8Array(size).fill(255);
  const qa = new Int32Array(size);
  const qb = new Int32Array(size);
  dist[0] = 0;
  qa[0] = 0;
  qb[0] = 0;
  let head = 0;
  let tail = 1;
  const nm = moves.length;
  while (head < tail) {
    const a = qa[head];
    const b = qb[head];
    head++;
    const d = dist[a * nB + b] + 1;
    const baseA = a * 18;
    const baseB = b * 18;
    for (let k = 0; k < nm; k++) {
      const m = moves[k];
      const na = tabA[baseA + m];
      const nb = tabB[baseB + m];
      const nxt = na * nB + nb;
      if (dist[nxt] === 255) {
        dist[nxt] = d;
        qa[tail] = na;
        qb[tail] = nb;
        tail++;
      }
    }
  }
  return dist;
}

let hTwistFlip;
let hTwistSlice;
let hFlipSlice;
let hCornerSlice;
let hEdgeSlice;

function buildPruningTables() {
  hTwistFlip = bfsPair(twistNext, N_TWIST, flipNext, N_FLIP, ALL_MOVES);
  hTwistSlice = bfsPair(twistNext, N_TWIST, sliceNext, N_SLICE, ALL_MOVES);
  hFlipSlice = bfsPair(flipNext, N_FLIP, sliceNext, N_SLICE, ALL_MOVES);
  hCornerSlice = bfsPair(cornerNext, N_CORNERS, slicePermNext, N_SLICE_PERM, PHASE2_MOVES);
  hEdgeSlice = bfsPair(udEdgeNext, N_UD_EDGES, slicePermNext, N_SLICE_PERM, PHASE2_MOVES);
}

// Lower bounds on the moves still needed: phase 1 from (twist, flip,
// slice), phase 2 from (corners, udEdges, slicePerm).
function bound1(t, f, s) {
  const a = hTwistFlip[t * N_FLIP + f];
  const b = hTwistSlice[t * N_SLICE + s];
  const c = hFlipSlice[f * N_SLICE + s];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function bound2(c, e, s) {
  const a = hCornerSlice[c * N_SLICE_PERM + s];
  const b = hEdgeSlice[e * N_SLICE_PERM + s];
  return a > b ? a : b;
}

// ---------------------------------------------------------------- search
// Moves allowed after a move of face `last` (6 = start): never the same
// face twice running, and of a pair of opposite faces only the order U D,
// R L, F B (the other order would repeat a sequence already tried).
const OPPOSITE = [3, 4, 5, 0, 1, 2];
const NEXT_MOVES = [];
for (let last = 0; last < 7; last++) {
  const list = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6) { for (let p = 0; p < 3; p++) list.push(face * 3 + p); continue; }
    if (face === last) continue;
    if (face === OPPOSITE[last] && face < last) continue;
    for (let p = 0; p < 3; p++) list.push(face * 3 + p);
  }
  NEXT_MOVES.push(list);
}
const NEXT_MOVES2 = [];
for (let last = 0; last < 7; last++) {
  NEXT_MOVES2.push(PHASE2_MOVES.filter((m) => {
    const face = (m / 3) | 0;
    if (last === 6) return true;
    if (face === last) return false;
    if (face === OPPOSITE[last] && face < last) return false;
    return true;
  }));
}

// Fixed node budget per cube: the only budget the search reads, so the
// output never depends on timing.
const NODE_BUDGET = 20000000;
let bestLen = 24; // best total found so far for the cube being solved
let nodes = 0;
let nodeCap = 0;
let outOfNodes = false;

const path2 = [];
function dfs2(c, e, s, depth, limit, lastFace) {
  if (outOfNodes) return false;
  if (++nodes > nodeCap) { outOfNodes = true; return false; }
  if (c === 0 && e === 0 && s === 0) return true;
  if (depth === limit) return false;
  if (depth + bound2(c, e, s) > limit) return false;
  for (const m of NEXT_MOVES2[lastFace]) {
    path2.push(m);
    if (dfs2(cornerNext[c * 18 + m], udEdgeNext[e * 18 + m], slicePermNext[s * 18 + m], depth + 1, limit, (m / 3) | 0)) return true;
    path2.pop();
    if (outOfNodes) return false;
  }
  return false;
}

// Phase 2 as an ascending iterative deepening: the first limit that
// succeeds gives this H state's shortest completion.
function solvePhase2(c, e, s, maxLen) {
  const low = bound2(c, e, s);
  for (let limit = low; limit <= maxLen; limit++) {
    path2.length = 0;
    if (dfs2(c, e, s, 0, limit, 6)) return [...path2];
    if (outOfNodes) return null;
  }
  return null;
}

// Phase 1 depth-first search to `d1Limit`. At every state in H, phase 2 is
// tried and the best total kept. `onH` replays the phase-1 path on the
// start cube to get the phase-2 coordinates.
function dfs1(t, f, s, depth, d1Limit, lastFace, path, start, onH) {
  if (outOfNodes) return;
  if (++nodes > nodeCap) { outOfNodes = true; return; }
  const b1 = bound1(t, f, s);
  // No completion under this node can beat the best total: reaching H
  // takes at least b1 more moves, and phase 2 at least none.
  if (depth + b1 >= bestLen) return;
  if (t === 0 && f === 0 && s === 0) onH(path, depth);
  if (outOfNodes) return;
  if (depth === d1Limit) return;
  if (depth + b1 > d1Limit) return;
  for (const m of NEXT_MOVES[lastFace]) {
    path.push(m);
    dfs1(twistNext[t * 18 + m], flipNext[f * 18 + m], sliceNext[s * 18 + m], depth + 1, d1Limit, (m / 3) | 0, path, start, onH);
    path.pop();
    if (outOfNodes) return;
  }
}

function solveCube(text) {
  const start = parseCube(text);
  if (start === null) return null;
  const { twist, flip, slice } = coordinates(start);
  nodes = 0;
  outOfNodes = false;
  nodeCap = NODE_BUDGET;
  let best = null;
  bestLen = 24; // accept at most 23 moves
  for (let d1 = 0; d1 <= 13; d1++) {
    if (d1 >= bestLen || outOfNodes) break;
    dfs1(twist, flip, slice, 0, d1, 6, [], start, (path, depth) => {
      const room = bestLen - 1 - depth;
      if (room < 0) return;
      let cur = start;
      for (const m of path) cur = applyMove(cur, m);
      const c = coordinates(cur);
      const p2 = solvePhase2(c.corners, c.udEdges, c.slicePerm, room);
      if (p2 !== null) {
        best = [...path, ...p2];
        bestLen = best.length;
      }
    });
  }
  return best;
}

// ---------------------------------------------------------------- entry point
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildMoveTables();
buildPruningTables();
for (const id of readdirSync(I).sort()) {
  const moves = solveCube(readFileSync(join(I, id, 'cube.txt'), 'utf8'));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map((m) => MOVE_TEXT[m]).join(' ') + '\n');
}
