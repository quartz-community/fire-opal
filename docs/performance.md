# Tracking speed against Prism

`scripts/perf.ts` measures every language we have against Prism (Obsidian's components, with
their hooks) on the language's real files, and keeps the results in `bench/history/`.

```sh
npx tsx scripts/fetch-corpus.ts   # the real files (git-ignored .corpus/)
npm run perf                      # build, measure all languages, save bench/history/<date>-<commit>.json
npm run perf:compare              # the two latest runs: which languages got slower or faster
npm run perf:report               # bench/REPORT.md: the latest run, and its change from the one before
```

## What is measured

For each language, up to 400k characters of its corpus (`corpus()` in `test/parity/corpus.ts`,
always the same files in the same order) are tokenized by ours (the built package, `dist/`) and
by Prism in one process, their passes alternating so that load on the machine hits both alike.
Each pass is timed in CPU time and lasts at least 30 ms for the faster side (the texts are
tokenized several times per pass when one pass is quicker). Cold is the first pass. Then 15 pairs of adjacent passes, which goes first alternating; the
ratio is the median of the pairs' ratios (other work on the machine slows both passes of a pair
alike), and warm is the best pass of each side. Each language is measured in 3 fresh processes
and the median taken: one Node process's ratio can be off by a third, as each compiles the hot
code its own way.

The number to track is the **ratio**, our warm time over Prism's: under 1 is faster than Prism.
It holds across machines and under load far better than either time does, so runs from different
machines (a laptop, a CI runner) can be compared by it. Absolute times can't.

Options: `--languages a,b` (Prism ids), `--passes 15`, `--processes 3`, `--max-chars 400000`, `--no-save`.

## Comparing

`compare [base.json] [head.json]` lists the languages whose ratio worsened or improved by more
than `--threshold` (default 0.2, i.e. 20% relative) and every language over 2x Prism. With
`--recheck`, each flagged language is measured again in 5 fresh processes and kept only if
the median still shows the change: use it. Two full runs of one commit on a busy machine flagged
8 of 291 languages without it and no regression with it (3 "better" flags remained, from a
noisy base run). A real slowdown planted in one matcher (+56%) was flagged and confirmed. With `--fail` it exits 1 when one worsened, for use in CI. Two runs of the same commit stay within
20% for nearly every language; check a flagged language again with
`--languages <id> --passes 20` before acting on it.

## When to run it

- Before and after a change to `src/core/` or a shared matcher: `npm run perf`, then
  `npm run perf:compare`.
- After adding or reworking a language: `npm run perf -- --languages <id>` (with `--no-save` while
  iterating).
- The **Performance** workflow (`.github/workflows/perf.yml`) runs it weekly and on demand and
  uploads the run and report as an artifact; commit a run to `bench/history/` to make it the
  next baseline.

Growth (linear time where Prism is quadratic) is a separate check: the `growth()` tests and
`scripts/growth.ts`. This tracks constant factors on real code.
