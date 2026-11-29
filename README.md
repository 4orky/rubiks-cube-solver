# Rubik's Cube Solver — a hand-built two-phase search

Entry for the make.fun bounty
[rubiks-cube-solver-01-run-20261129](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

![entry badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)
![rank badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/4orky/rubiks-cube-solver/rank.svg)
![reward badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/4orky/rubiks-cube-solver/reward.svg)

Leaderboard: https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard

## What this is

A from-scratch implementation of Kociemba's two-phase algorithm for the
3x3x3 cube, in a single dependency-free TypeScript file. Nothing in it is
adapted from an existing solver: the six quarter turns were derived from
3D geometry (each facelet is a point with an outward normal, and a turn
rotates the facelets of one layer by a right angle about the face axis),
and every table the search uses is rebuilt from the coordinate
definitions each time the program starts.

## How the search is organised

The cube is held in cubie form: a permutation and an orientation for the
eight corners and the twelve edges.

* Phase one walks the cube into the subgroup H — corners untwisted,
  edges unflipped, the four slice edges home. It is steered by three
  coordinates (corner twist 2187, edge flip 2048, slice position 495)
  and pruned by three pairwise breadth-first tables.
* Phase two solves the cube without leaving H, using the ten moves that
  preserve it. Its coordinates are corner permutation (40320), U/D-edge
  permutation (40320) and slice permutation (24), pruned by two more
  pairwise tables.
* The driver deepens phase one a move at a time, up to thirteen moves.
  Twelve always suffice to reach H; the extra round pays off whenever
  the deeper H state finishes enough shorter. At each H state, phase two
  runs as an ascending iterative-deepening search, so that state's
  completion is its shortest, and the best combined length wins.
* A phase-one branch dies the moment its lower bound says it can no
  longer beat the best total already found.

Determinism is structural, not hoped for: the only budget is a fixed
allowance of 20,000,000 visited nodes per cube. No clock is consulted
and nothing is random, so repeated runs write identical bytes.

## Practice-set score

Measured with the kit's own scorer on the published practice set (ten
cubes scrambled by 16–18 moves, par two under the scramble):

- solution lengths: 16, 20, 19, 20, 19, 20, 20, 19, 20, 20 moves
- average length 19.3 moves; total score **670,078** of 1,000,000
- the house two-phase 1.0.0 baseline scores 564,967 on the same set, so
  this entry sits about 19% above the mark it has to beat
- the full set takes roughly twenty seconds on one CPU, comfortably
  inside the sixty-second wall, and two runs agree byte for byte

## Running it

`node main.ts` reads every `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt`; set `MAKEFUN_INPUT_DIR` and
`MAKEFUN_OUTPUT_DIR` to point it elsewhere (the kit's starter honours
the same variables). Node 22, no dependencies, nothing to install.
