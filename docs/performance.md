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
The **cold ratio** is the same for each side's first pass in a fresh process (which side goes
first alternates between processes): nothing compiled yet, neither our code nor Prism's regexes,
as for the first blocks of a build. Prism compiles its regexes on first use, so we are usually
well ahead cold and behind warm; a real build sits in between.
It holds across machines and under load far better than either time does, so runs from different
machines (a laptop, a CI runner) can be compared by it. Absolute times can't.

Options: `--languages a,b` (Prism ids), `--passes 15`, `--processes 3`, `--max-chars 400000`, `--no-save`.

## Comparing

`compare [base.json] [head.json]` lists the languages whose ratio worsened or improved by more
than `--threshold` (default 0.2, i.e. 20% relative) and every language over 2x Prism
(`--cold`: the cold ratios instead). With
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

## What has been tried (December 2026)

Kept:

- **SQL** (2.2x → about 1.5x): its keyword, function, boolean and operator matchers look only at
  word starts (they all begin with a letter), and strings go from quote to quote, instead of
  testing every character.
- **Mermaid** (2.8x → about 2.1x): within one search, only the first search for each needle goes
  through the text index; the next ones run `indexOf` to the next occurrence.
- **JavaScript and TypeScript without the one-pass first stage** (`src/fast/`): the engine alone
  has been faster since its text index and memos (JavaScript 1.7x → 1.4x).

Measured and dropped:

- **A dense table for `memoized`** (an `Int32Array` per memo instead of the `Map`): +6% faster
  markup, but +23% slower CSS (a table for every fragment) or, for whole texts only, +30% slower
  JSX (its inside texts); created only after 4096 entries, no gain anywhere. The `Map` stays.
- **A whole-word lookup in `words()`**: 6% on the matcher alone; the cost is walking the text,
  not comparing candidates.
- **One table of a text's words shared by its word patterns** (Python's keyword, builtin and
  boolean: binary search to the fragment, then word by word): slower or equal (Python 29–42 ms
  without, 42–49 ms with). V8 compiles a tight `charCodeAt` loop into fast machine code; lookups,
  binary searches and mapping a fragment back to its text cost more than the walk they replace.
- **A generic single pass** (highlight.js combines a context's rules into one regex and scans
  once): our matchers are searches (the next match from a position), not anchored checks at one
  position, so combining them still scans once per pattern; it would need an anchored variant
  of every language's matchers, and the one hand-written stage we had lost to the engine.
- **Loading languages lazily** or **minifying the bundle**: importing the whole package takes
  about 130 ms and 17.5 MB once per process (a Quartz build pays it once); minified it imported
  more slowly (V8 parses lazily anyway). Not worth an asynchronous API.

Not done: working on offsets instead of slicing a string per fragment and token (garbage
collection is 3–9% of the time, the engine loop 11–23% with its bookkeeping); it would change
how every language's matchers get their text, for perhaps 5–10%.
