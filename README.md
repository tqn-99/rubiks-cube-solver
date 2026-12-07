[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tqn-99/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tqn-99/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver — Six-View Two-Phase Search (v3)

Entry for [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
($150, 50 paid). A solver for scrambled 3×3×3 cubes: it reads one
`cube.txt` (54-letter facelet string) per instance and writes a move
string to `solution.txt`, scored on solution length against par
(scramble length − 2). Deterministic: node-count budgets only, never the
wall clock.

## How it works

- **Kociemba two-phase search** (own implementation, from scratch):
  phase 1 reaches the subgroup `<U, D, R2, F2, L2, B2>` (twist + flip +
  slice coordinates, BFS pruning tables), phase 2 solves inside it
  (corner/edge + slice-order + parity tables, merge table).
- **Guaranteed fallback first:** a first solution of at most 22 moves,
  so no cube ever scores 0.
- **Then it improves it:** the cube and its inverse, each under three
  aims (U/D, R/L, F/B up) — six searches of 6,000,000 nodes each,
  keeping the shortest solution found (at most 20 moves).
- **Phase 1 is guided by an exact joint (twist, flip) pruning table**
  (see buildTFTable), which dominates the two separate orientation
  tables.
- **Deterministic:** the search budget is counted in nodes, so two runs
  produce byte-identical outputs (verified: two practice runs
  byte-identical, and identical to the earlier v3 run).

## v3 change vs v2 (the only code change)

`NODES_PER_RUN`: 3,000,000 → 6,000,000. One constant. v2's runtime
(~8 s server) left most of the 60 s wall unused, and earlier work showed
node count scales logarithmically but still positively; doubling the
budget was the highest-expected-value untried lever after ExactTF.
Two other ideas were tested and rejected on evidence (see the research
note): best-first child ordering by heuristic distance (same practice
score as v3, 716,323, but ~7× wall time) and prune-skip of already-pruned
children (same or slightly better scores, but 45–72 s VM per set — too
slow for the wall budget).

## Results (paired, same cubes for v2 and v3)

| Set | v2 | v3 | Gain |
| --- | --- | --- | --- |
| Practice (kit) | 706,600 | **716,323** | +9,723 |
| OOS set 1 (seed 20261207) | 704,644 | 763,986 | +59,342 |
| OOS set 2 | 751,162 | 760,357 | +9,195 |
| OOS set 3 | 716,209 | 751,232 | +35,023 |
| OOS set 4 | 735,860 | 750,916 | +15,056 |
| OOS set 5 | 724,668 | 745,147 | +20,479 |
| OOS set 6 | 775,710 | 775,710 | 0 |
| **OOS mean (60 cubes)** | **734,709** | **757,892** | **+23,183** |

Practice solutions: 16–20 moves (par 14–16), mean 18.80 (v2: 19.00).
All 70 cubes solved; no cube left unanswered. Estimated server runtime
~17 s of the 60 s wall (VM CPU time ~36 s on practice; VM wall is noisy
on shared CPU, 33–63 s). Repository ~27 KB, far under the 1 MiB cap.

Honest caveat: v3 is still ~116,000 points below the #50 cutoff
(~832,254) — it remains a lottery ticket, just a measurably better one
than v2 (+23k OOS mean, wins 5/6 fresh sets, ties 1/6, loses 0/6).

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with i001/cube.txt, ...> \
MAKEFUN_OUTPUT_DIR=<dir for i001/solution.txt, ...> \
node main.ts
```

Plain JavaScript in a `.ts` file (no TypeScript-only syntax), so Node 22+
runs it directly. No dependencies, nothing installed.
