// A two-phase Rubik's Cube solver, written from scratch for the make.fun
// bounty rubiks-cube-solver-01-run-20261129.
//
// The method is Herbert Kociemba's two-phase search, re-implemented here
// in full: cubie model, six coordinates, transition tables, BFS pruning
// tables and an IDA* search over both phases. The quarter-turn tables
// below were worked out from the geometry of the cube (a facelet is a
// point plus an outward normal; turning a face rotates one layer of
// facelets by a right angle around that face's axis) and only checked
// against the kit's own cube model afterwards.
//
// Phase one steers the cube into the subgroup H whose members have every
// corner twisted home, every edge flipped home and the four slice edges
// sitting in the slice. Three coordinates describe that journey: corner
// twist (3^7 = 2187), edge flip (2^11 = 2048) and slice position
// (C(12,4) = 495). Phase two solves the cube inside H with the ten moves
// that keep it there, using corner permutation (8! = 40320), U/D edge
// permutation (8! = 40320) and slice permutation (4! = 24). Pairwise BFS
// tables give admissible lower bounds for both phases.
//
// Determinism is a hard requirement of the contest, so the search spends
// a fixed count of visited nodes per cube and never looks at a clock;
// two executions therefore emit identical bytes. Every table is derived
// at start-up from the coordinate definitions, so this single file is
// the whole entry: no shipped lookup data, no dependencies, Node 22.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Faces carry the numbers 0 to 5 in the order U, R, F, D, L, B. A move
// packs face and power into one number, move = face * 3 + power, with
// power 0, 1 and 2 meaning a clockwise quarter turn, a half turn and a
// counter-clockwise quarter turn; each of them costs one move.
const FACE_GLYPH = "URFDLB";
const MOVE_GLYPH = [];
for (let face = 0; face < 6; face += 1) {
  for (const suffix of ["", "2", "'"]) MOVE_GLYPH.push(FACE_GLYPH[face] + suffix);
}

// What one clockwise quarter turn of each face does to a cubie cube,
// split into four tables. TURN_CP[face][to] names the corner that lands
// on position `to`, TURN_CO[face][to] the twist that position gains, and
// TURN_EP / TURN_EO do the same for the twelve edges. Corner positions
// run URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edge positions run UR, UF,
// UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const TURN_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7], [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const TURN_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const TURN_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const TURN_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Where each cubie's stickers live in the 54-character facelet string
// (faces U, R, F, D, L, B in blocks of nine, row by row from outside).
// A corner's first listed facelet is its U- or D-face sticker; an edge's
// first listed facelet is its primary sticker (the U/D one, or the F/B
// one for the four slice edges).
const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38],
  [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24],
  [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELETS = [
  [5, 10], [7, 19],
  [3, 37], [1, 46],
  [32, 16], [28, 25],
  [30, 43], [34, 52],
  [23, 12], [21, 41],
  [50, 39], [48, 14],
];
const CORNER_HOME = ["URF", "UFL", "ULB", "UBR", "DFR", "DLF", "DBL", "DRB"];
const EDGE_HOME = ["UR", "UF", "UL", "UB", "DR", "DF", "DL", "DB", "FR", "FL", "BL", "BR"];

// A cube in cubie form: four parallel arrays. cp[i] is the corner cubie
// resting at corner position i and co[i] says which of its slots holds
// its U/D sticker (0, 1 or 2); ep and eo mirror that for the edges, with
// eo[i] = 0 when the edge's primary sticker sits in its first slot.
function decodeCube(text) {
  const flat = text.trim();
  if (flat.length !== 54 || /[^URFDLB]/.test(flat)) return null;
  const cube = { cp: [], co: [], ep: [], eo: [] };
  for (let slot = 0; slot < 8; slot += 1) {
    const stickers = CORNER_FACELETS[slot].map((at) => flat[at]);
    const home = CORNER_HOME.findIndex((name) => (
      stickers.includes(name[0]) && stickers.includes(name[1]) && stickers.includes(name[2])
    ));
    if (home < 0) return null;
    cube.cp.push(home);
    cube.co.push(stickers.indexOf(CORNER_HOME[home][0]));
  }
  for (let slot = 0; slot < 12; slot += 1) {
    const stickers = EDGE_FACELETS[slot].map((at) => flat[at]);
    const home = EDGE_HOME.findIndex((name) => (
      stickers.includes(name[0]) && stickers.includes(name[1])
    ));
    if (home < 0) return null;
    cube.ep.push(home);
    cube.eo.push(stickers[0] === EDGE_HOME[home][0] ? 0 : 1);
  }
  return cube;
}

// One clockwise quarter turn of `face`, returned as a fresh cube; the
// argument cube is left untouched.
function applyQuarter(cube, face) {
  const turned = { cp: [], co: [], ep: [], eo: [] };
  for (let to = 0; to < 8; to += 1) {
    const from = TURN_CP[face][to];
    turned.cp.push(cube.cp[from]);
    turned.co.push((cube.co[from] + TURN_CO[face][to]) % 3);
  }
  for (let to = 0; to < 12; to += 1) {
    const from = TURN_EP[face][to];
    turned.ep.push(cube.ep[from]);
    turned.eo.push((cube.eo[from] + TURN_EO[face][to]) % 2);
  }
  return turned;
}

// Any of the eighteen moves: repeat the face's quarter turn power + 1
// times (once, twice or three times).
function applyMove(cube, move) {
  const face = Math.floor(move / 3);
  let state = cube;
  for (let k = 0; k <= move % 3; k += 1) state = applyQuarter(state, face);
  return state;
}

// ------------------------------------------------------------------
// Coordinates. Each coordinate squeezes one aspect of a cubie cube into
// a small integer range, small enough for transition and pruning tables.
// ------------------------------------------------------------------
const FACTORIAL = [1];
for (let n = 1; n <= 8; n += 1) FACTORIAL.push(FACTORIAL[n - 1] * n);

// Lehmer-code rank of a permutation of 0..n-1; the solved order ranks 0.
function rankPerm(perm) {
  let rank = 0;
  for (let i = 0; i < perm.length; i += 1) {
    let below = 0;
    for (let j = i + 1; j < perm.length; j += 1) {
      if (perm[j] < perm[i]) below += 1;
    }
    rank += below * FACTORIAL[perm.length - 1 - i];
  }
  return rank;
}

// The permutation of 0..n-1 whose Lehmer-code rank is `rank`.
function unrankPerm(rank, n) {
  const pool = Array.from({ length: n }, (_, value) => value);
  const perm = [];
  let rest = rank;
  for (let i = 0; i < n; i += 1) {
    const block = FACTORIAL[n - 1 - i];
    const pick = Math.floor(rest / block);
    rest -= pick * block;
    perm.push(pool.splice(pick, 1)[0]);
  }
  return perm;
}

// Binomial coefficients C(n, k) for n up to 12 and k up to 4, built by
// Pascal's rule; slice ranking below needs nothing larger.
const CHOOSE = [];
for (let n = 0; n <= 12; n += 1) {
  CHOOSE.push([]);
  for (let k = 0; k <= 4; k += 1) {
    if (k === 0) CHOOSE[n].push(1);
    else if (n === 0 || k > n) CHOOSE[n].push(0);
    else CHOOSE[n].push(CHOOSE[n - 1][k - 1] + CHOOSE[n - 1][k]);
  }
}

// Colex rank of the four edge positions that hold slice edges, mirrored
// so the solved cube (slice edges on positions 8, 9, 10, 11) ranks 0.
function rankSlice(ep) {
  let rank = 0;
  let seen = 0;
  for (let at = 0; at < 12; at += 1) {
    if (ep[at] >= 8) {
      seen += 1;
      rank += CHOOSE[at][seen];
    }
  }
  return 494 - rank;
}

// Inverts rankSlice: the four positions that hold the slice edges.
function unrankSlice(rank) {
  const spots = [0, 0, 0, 0];
  let rest = 494 - rank;
  for (let i = 3; i >= 0; i -= 1) {
    let spot = i;
    while (CHOOSE[spot + 1][i + 1] <= rest) spot += 1;
    spots[i] = spot;
    rest -= CHOOSE[spot][i + 1];
  }
  return spots;
}

// The six coordinates of one cube, each extracted on its own so the
// table builder below can reuse the same code as the search.
function twistCoord(cube) {
  let value = 0;
  let place = 1;
  for (let i = 0; i < 7; i += 1) {
    value += cube.co[i] * place;
    place *= 3;
  }
  return value;
}
function flipCoord(cube) {
  let value = 0;
  let place = 1;
  for (let i = 0; i < 11; i += 1) {
    value += cube.eo[i] * place;
    place *= 2;
  }
  return value;
}
function coordsOf(cube) {
  return {
    twist: twistCoord(cube),
    flip: flipCoord(cube),
    slice: rankSlice(cube.ep),
    corners: rankPerm(cube.cp),
    udEdges: rankPerm(cube.ep.slice(0, 8)),
    slicePerm: rankPerm(cube.ep.slice(8).map((edge) => edge - 8)),
  };
}

// ------------------------------------------------------------------
// Transition tables. A coordinate changes under a move without any
// help from the other coordinates, so each table is filled by decoding
// a coordinate value into the smallest cube that carries it, turning
// that cube, and reading the coordinate back off.
// ------------------------------------------------------------------
const TWIST_STATES = 2187;
const FLIP_STATES = 2048;
const SLICE_STATES = 495;
const CORNER_STATES = 40320;
const UD_EDGE_STATES = 40320;
const SLICE_PERM_STATES = 24;

// The eighteen moves, and the ten of them that keep a cube inside H:
// quarter and half turns of U and D, half turns of R, F, L and B.
const EVERY_MOVE = Array.from({ length: 18 }, (_, move) => move);
const SUBGROUP_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Smallest carriers for one coordinate value each. The eighth corner's
// twist and the twelfth edge's flip are forced by the orientation sums,
// which is exactly why the coordinates stop one cubie early.
function cubeWithTwist(value) {
  const cube = solvedCube();
  let rest = value;
  let sum = 0;
  for (let i = 0; i < 7; i += 1) {
    cube.co[i] = rest % 3;
    sum += cube.co[i];
    rest = Math.floor(rest / 3);
  }
  cube.co[7] = (3 - (sum % 3)) % 3;
  return cube;
}
function cubeWithFlip(value) {
  const cube = solvedCube();
  let rest = value;
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    cube.eo[i] = rest % 2;
    sum += cube.eo[i];
    rest = Math.floor(rest / 2);
  }
  cube.eo[11] = sum % 2;
  return cube;
}
function cubeWithSlice(value) {
  const cube = solvedCube();
  const spots = unrankSlice(value);
  let sliceId = 8;
  let udId = 0;
  for (let at = 0; at < 12; at += 1) {
    cube.ep[at] = spots.includes(at) ? sliceId++ : udId++;
  }
  return cube;
}
function cubeWithCorners(value) {
  const cube = solvedCube();
  cube.cp = unrankPerm(value, 8);
  return cube;
}
function cubeWithUdEdges(value) {
  const cube = solvedCube();
  cube.ep = [...unrankPerm(value, 8), 8, 9, 10, 11];
  return cube;
}
function cubeWithSlicePerm(value) {
  const cube = solvedCube();
  cube.ep = [0, 1, 2, 3, 4, 5, 6, 7, ...unrankPerm(value, 4).map((edge) => edge + 8)];
  return cube;
}

// Fills one transition table: entry [value * 18 + move] is the
// coordinate of the decoded cube after `move`, for every listed move.
function stepCoord(decode, encode, size, moves, Cell) {
  const table = new Cell(size * 18);
  for (let value = 0; value < size; value += 1) {
    const base = decode(value);
    for (const move of moves) {
      table[value * 18 + move] = encode(applyMove(base, move));
    }
  }
  return table;
}

let moveTwist;
let moveFlip;
let moveSlice;
let moveCorners;
let moveUdEdges;
let moveSlicePerm;

// ------------------------------------------------------------------
// Pruning tables. A breadth-first walk over a pair of coordinates,
// starting from the solved pair, stamps every reachable pair with the
// fewest moves that can produce it; that stamp lower-bounds the moves
// any cube with those coordinates still needs, which is what makes the
// IDA* searches below practical.
// ------------------------------------------------------------------
function bfsPairs(tabA, sizeA, tabB, sizeB, moves) {
  const dist = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = [0];
  dist[0] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head];
    const a = Math.floor(cell / sizeB);
    const b = cell % sizeB;
    const stamp = dist[cell] + 1;
    for (const move of moves) {
      const na = tabA[a * 18 + move];
      const nb = tabB[b * 18 + move];
      const nextCell = na * sizeB + nb;
      if (dist[nextCell] === 255) {
        dist[nextCell] = stamp;
        queue.push(nextCell);
      }
    }
  }
  return dist;
}

let pruneTwistFlip;
let pruneTwistSlice;
let pruneFlipSlice;
let pruneCornerSlice;
let pruneEdgeSlice;

function buildTables() {
  moveTwist = stepCoord(cubeWithTwist, twistCoord, TWIST_STATES, EVERY_MOVE, Uint16Array);
  moveFlip = stepCoord(cubeWithFlip, flipCoord, FLIP_STATES, EVERY_MOVE, Uint16Array);
  moveSlice = stepCoord(cubeWithSlice, (cube) => rankSlice(cube.ep), SLICE_STATES, EVERY_MOVE, Uint16Array);
  moveCorners = stepCoord(cubeWithCorners, (cube) => rankPerm(cube.cp), CORNER_STATES, EVERY_MOVE, Uint16Array);
  moveUdEdges = stepCoord(cubeWithUdEdges, (cube) => rankPerm(cube.ep.slice(0, 8)), UD_EDGE_STATES, SUBGROUP_MOVES, Uint16Array);
  moveSlicePerm = stepCoord(cubeWithSlicePerm, (cube) => rankPerm(cube.ep.slice(8).map((edge) => edge - 8)), SLICE_PERM_STATES, SUBGROUP_MOVES, Uint8Array);
  pruneTwistFlip = bfsPairs(moveTwist, TWIST_STATES, moveFlip, FLIP_STATES, EVERY_MOVE);
  pruneTwistSlice = bfsPairs(moveTwist, TWIST_STATES, moveSlice, SLICE_STATES, EVERY_MOVE);
  pruneFlipSlice = bfsPairs(moveFlip, FLIP_STATES, moveSlice, SLICE_STATES, EVERY_MOVE);
  pruneCornerSlice = bfsPairs(moveCorners, CORNER_STATES, moveSlicePerm, SLICE_PERM_STATES, SUBGROUP_MOVES);
  pruneEdgeSlice = bfsPairs(moveUdEdges, UD_EDGE_STATES, moveSlicePerm, SLICE_PERM_STATES, SUBGROUP_MOVES);
}

// Admissible lower bounds: phase one reads its three pairwise tables
// and takes the largest stamp; phase two does the same with its two.
function phase1Bound(twist, flip, slice) {
  return Math.max(
    pruneTwistFlip[twist * FLIP_STATES + flip],
    pruneTwistSlice[twist * SLICE_STATES + slice],
    pruneFlipSlice[flip * SLICE_STATES + slice],
  );
}
function phase2Bound(corners, udEdges, slicePerm) {
  return Math.max(
    pruneCornerSlice[corners * SLICE_PERM_STATES + slicePerm],
    pruneEdgeSlice[udEdges * SLICE_PERM_STATES + slicePerm],
  );
}

// ------------------------------------------------------------------
// Search. After a move of some face, the next move never repeats that
// face, and of two opposite faces only one order is ever tried (U
// before D, R before L, F before B): the skipped orders retrace
// sequences the search has already covered. `followers` builds the
// allowed list for a previous face (6 means "no previous move").
// ------------------------------------------------------------------
const FACE_OPPOSITE = [3, 4, 5, 0, 1, 2];
function followers(lastFace, pool) {
  return pool.filter((move) => {
    const face = Math.floor(move / 3);
    if (lastFace === 6) return true;
    if (face === lastFace) return false;
    if (face === FACE_OPPOSITE[lastFace] && face < lastFace) return false;
    return true;
  });
}
const AFTER = [];
const AFTER_SUB = [];
for (let last = 0; last < 7; last += 1) {
  AFTER.push(followers(last, EVERY_MOVE));
  AFTER_SUB.push(followers(last, SUBGROUP_MOVES));
}

// One shared node budget per cube. The counters live at module level so
// both phases draw from the same allowance; when it runs out, every
// search unwinds at once and the best complete answer found stands.
const NODE_LIMIT = 20000000;
let champion = 24;
let bestSolution = null;
let visited = 0;
let visitCap = 0;
let exhausted = false;

// Phase two proper: depth-first inside H between `depth` and `limit`,
// appending to trail2. Returns true with the winning moves left on
// trail2 as soon as the solved coordinates turn up.
const trail2 = [];
function dive2(corners, udEdges, slicePerm, depth, limit, lastFace) {
  if (exhausted) return false;
  visited += 1;
  if (visited > visitCap) {
    exhausted = true;
    return false;
  }
  if (corners === 0 && udEdges === 0 && slicePerm === 0) return true;
  if (depth === limit) {
    return false;
  }
  if (depth + phase2Bound(corners, udEdges, slicePerm) > limit) return false;
  for (const move of AFTER_SUB[lastFace]) {
    trail2.push(move);
    const done = dive2(
      moveCorners[corners * 18 + move],
      moveUdEdges[udEdges * 18 + move],
      moveSlicePerm[slicePerm * 18 + move],
      depth + 1,
      limit,
      Math.floor(move / 3),
    );
    if (done) return true;
    trail2.pop();
    if (exhausted) return false;
  }
  return false;
}

// Phase two as a driver: try limits from the admissible bound upwards,
// so the first completion found for this H state is its shortest one.
// Gives up (null) when the node budget dies mid-search. Note the trail
// is reset before every attempt: a failed dive leaves it balanced, but
// resetting costs nothing and keeps the invariant obvious.
function completeInH(corners, udEdges, slicePerm, maxLen) {
  for (let limit = phase2Bound(corners, udEdges, slicePerm); limit <= maxLen; limit += 1) {
    trail2.length = 0;
    if (dive2(corners, udEdges, slicePerm, 0, limit, 6)) return trail2.slice();
    if (exhausted) return null;
  }
  return null;
}

// Phase one: depth-first hunt for H states, capped at `depthCap` moves.
// Every time the walk stands inside H, the position is replayed on the
// original cube and phase two gets its chance; a completion shortens
// `champion`, and any branch that cannot reach H and still beat the
// champion is abandoned on the spot.
function dive1(twist, flip, slice, depth, depthCap, lastFace, trail, origin) {
  if (exhausted) return;
  visited += 1;
  if (visited > visitCap) {
    exhausted = true;
    return;
  }
  const bound = phase1Bound(twist, flip, slice);
  if (depth + bound >= champion) return;
  if (twist === 0 && flip === 0 && slice === 0) {
    const room = champion - 1 - depth;
    if (room >= 0) {
      let state = origin;
      for (const move of trail) state = applyMove(state, move);
      const coords = coordsOf(state);
      const tail = completeInH(coords.corners, coords.udEdges, coords.slicePerm, room);
      if (tail !== null) {
        bestSolution = trail.concat(tail);
        champion = depth + tail.length;
      }
    }
  }
  if (exhausted) return;
  if (depth === depthCap) return;
  if (depth + bound > depthCap) return;
  for (const move of AFTER[lastFace]) {
    trail.push(move);
    dive1(
      moveTwist[twist * 18 + move],
      moveFlip[flip * 18 + move],
      moveSlice[slice * 18 + move],
      depth + 1,
      depthCap,
      Math.floor(move / 3),
      trail,
      origin,
    );
    trail.pop();
    if (exhausted) return;
  }
}

// Solves one facelet string. The phase-one cap rises one move at a time
// from zero to thirteen (every cube reaches H within twelve moves; the
// thirteenth round exists because an H state found one move deeper can
// still finish enough shorter to win overall). Answers longer than 23
// moves are never accepted, so `champion` starts at 24.
function solveOne(text) {
  const origin = decodeCube(text);
  if (origin === null) return null;
  const start = coordsOf(origin);
  visited = 0;
  exhausted = false;
  visitCap = NODE_LIMIT;
  champion = 24;
  bestSolution = null;
  for (let depthCap = 0; depthCap <= 13; depthCap += 1) {
    if (depthCap >= champion || exhausted) break;
    dive1(start.twist, start.flip, start.slice, 0, depthCap, 6, [], origin);
  }
  return bestSolution;
}

// ------------------------------------------------------------------
// Entry point: build every table once, then answer each instance in
// the input directory in sorted order. Paths default to /input and
// /output; MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR override them,
// exactly as the kit's starter does.
// ------------------------------------------------------------------
function run() {
  buildTables();
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  for (const id of readdirSync(inputDir).sort()) {
    const answer = solveOne(readFileSync(join(inputDir, id, "cube.txt"), "utf8"));
    mkdirSync(join(outputDir, id), { recursive: true });
    const text = (answer ?? []).map((move) => MOVE_GLYPH[move]).join(" ");
    writeFileSync(join(outputDir, id, "solution.txt"), text + "\n");
  }
}
run();
