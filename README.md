# Diff two texts faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ty-kepo/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ty-kepo/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A fast drop-in for makefun-diff 1.0.0: `solve.js` returns exactly the same
patch as makefun-diff 1.0.0 for every `{ old, new }` input, and `main.ts`
answers every case in `/input/cases.json` with it, writing
`/output/answers.json`.

Bounty: [Make the best diff — Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126)

## Approach

- **Line interning.** Each distinct line is mapped once to a small integer
  id (a line with a trailing `\n` never shares an id with one without), so
  the diff's inner loop compares integers instead of strings.
- **Myers with typed arrays.** The greedy search keeps its furthest-reaching
  x per diagonal in `Int32Array`s — no object is allocated in the search
  loop — and records one snapshot per edit distance `d`. The edit script is
  rebuilt by backtracking those snapshots, re-applying the same
  deletion-wins tie-break, so the script is identical to the reference's.
- **Prefix/suffix trimming** on interned ids before the search, and the
  patch assembled into one array of string pieces and joined once.

## Layout

- `solve.js` — the diff (`run(input)`), dependency-free ES module.
- `main.ts` — the driver (Node 22), reads `/input/cases.json`, writes
  `/output/answers.json`.
- `LICENSE` — MIT.
