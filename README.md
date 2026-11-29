# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129][badge-entry]][bounty-page]
[![rank][badge-rank]][leaderboard-page]
[![reward][badge-reward]][bounty-page]

[badge-entry]: https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg
[badge-rank]: https://make.fun/badge/rubiks-cube-solver-01-run-20261129/4orky/rubiks-cube-solver/rank.svg
[badge-reward]: https://make.fun/badge/rubiks-cube-solver-01-run-20261129/4orky/rubiks-cube-solver/reward.svg
[bounty-page]: https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129
[leaderboard-page]: https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129

A hand-written Kociemba two-phase solver for 3x3x3 cubes, built for
[make.fun's Rubik's Cube solver bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

## How it works

A cube is stored as corner/edge permutation plus orientation (the cubie
model). The six quarter-turns were derived from 3D geometry: every facelet
is a point with an outward normal, and a turn rotates the facelets on its
layer by +-90 degrees about the face axis.

- **Phase 1** drives the cube into the subgroup H (all corners and edges
  oriented, the four middle-slice edges home), tracked by three
  coordinates: corner twist (2187), edge flip (2048) and slice position
  (495), pruned by three pair tables built by breadth-first search.
- **Phase 2** finishes inside H with the ten subgroup moves, tracked by
  corner permutation (40320), U/D-edge permutation (40320) and slice
  permutation (24), pruned by two more pair tables.
- The outer loop deepens phase 1 one move at a time (every cube reaches H
  within 12 moves, and a 13th round is tried as well, since an H state one
  move deeper can complete enough shorter to win). At every H state,
  phase 2 runs as an ascending iterative-deepening search, so the
  completion found for that state is its shortest; the best total over
  all states wins. A phase-1 subtree is cut as soon as even reaching H
  inside it could not beat the best total found so far.

The search budget is a fixed node count per cube (20,000,000). No clock is
read anywhere and there is no randomness, so two executions write the same
bytes. All tables are built once at startup from the coordinates, so the
repository ships only this program plus its README, LICENSE and owner
claim — no lookup tables, no dependencies.

## Practice-set result

On the kit's practice set (10 cubes, 16–18 move scrambles, par 14–16),
scored with the kit's own scorer:

| cube | moves | par | points |
| ---- | ----- | --- | -------: |
| i001 | 16 | 14 | 812,500 |
| i002 | 20 | 15 | 650,000 |
| i003 | 19 | 14 | 634,349 |
| i004 | 20 | 14 | 592,000 |
| i005 | 19 | 16 | 767,313 |
| i006 | 20 | 14 | 592,000 |
| i007 | 20 | 14 | 592,000 |
| i008 | 19 | 15 | 698,615 |
| i009 | 20 | 16 | 712,000 |
| i010 | 20 | 15 | 650,000 |

Total score **670,078** (average 19.3 moves per cube), against the house
two-phase 1.0.0 baseline's 564,967 — about 19% above it. The whole set
runs in ~20 seconds on one CPU, inside the 60-second wall budget, and two
runs produce byte-identical output.

## Run

`node main.ts` reads `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt` (or `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`
to override, as the kit's starter does). Node 22, no dependencies, nothing
installed.
