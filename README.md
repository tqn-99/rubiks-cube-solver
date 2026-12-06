[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tqn-99/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tqn-99/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver — Six-View Two-Phase Search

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
  aims (U/D, R/L, F/B up) — six searches of 3,000,000 nodes each,
  keeping the shortest solution found (at most 20 moves).
- **Deterministic:** the search budget is counted in nodes, so two runs
  produce byte-identical outputs.

## Results

| Set | Score (of 1,000,000) | Runtime (of 60 s) |
| --- | --- | --- |
| Practice (kit) | **700,906** | 12.4 s |
| Random set 1 | 724,872 | 12.5 s |
| Random set 2 | 727,492 | 12.4 s |
| Random set 3 | 749,746 | 12.5 s |

Practice solutions: 16–20 moves (par 14–16). All 30 out-of-sample
cubes solved; no cube left unanswered.

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with i001/cube.txt, ...> \
MAKEFUN_OUTPUT_DIR=<dir for i001/solution.txt, ...> \
node main.ts
```

Plain JavaScript in a `.ts` file (no TypeScript-only syntax), so Node 22+
runs it directly. No dependencies, nothing installed.
