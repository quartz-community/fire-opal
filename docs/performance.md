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

## A site (`perf.ts site`)

The language runs above tokenize up to 400,000 characters of whole files, again and again. A
build is different: hundreds of small blocks (in real Markdown the median fence is about 130
characters, 90% are under 560), in many languages, each highlighted once. `perf.ts site` measures
that: about 1,000 blocks cut from the corpora to the sizes found in real Markdown, in a mix of 32
languages (`SITE_MIX`), each side in 5 fresh processes. A full `run` measures it too and saves it.

First result (2026-12-18, 996 blocks, 274,358 characters):

|                                             |   ours |  Prism |     ratio |
| ------------------------------------------- | -----: | -----: | --------: |
| loading (import / Prism and its components) | 197 ms | 165 ms |      1.2x |
| first pass, wall time                       | 123 ms | 134 ms | **0.92x** |
| first pass, CPU time                        | 376 ms | 200 ms |      1.9x |
| warm, wall time                             |  47 ms |  31 ms |      1.5x |
| warm, CPU time                              | 143 ms |  46 ms |      3.1x |

The difference between wall and CPU time is V8's optimizing compiler, which runs on background
threads (with `--no-concurrent-recompilation` our first pass takes 348 ms of wall time). One pass
over the site makes V8 optimize 184 of our functions, 277 ms of compiling, against 51 and 105 ms
for Prism: our matchers are hand-written code per language, each compiled on its own, where
Prism's grammars are data for one small loop and the regex engine. With a free core a build waits
for the wall time (we are a little faster than Prism); with every core busy it pays the CPU time.
Fewer, shared matcher functions (data-driven, like `words()`) would compile less.

Small blocks also cost more per character once warm (1.5x against 1.27x on whole files): a fixed
cost per block (entering a tokenize, the grammar's setup, the hooks).

### Against sugar-high (`@sugar-high/remark` 1.0.5, `sugar-high` 2.8.0)

The same blocks, wall time, median of 5 fresh processes. "Markdown" is remark-parse →
(`@sugar-high/remark`) → remark-rehype → (our rehype plugin) → rehype-stringify on pages of 10
blocks; without a highlighter that pipeline takes 182 ms first, 122 ms warm.

|                               |   ours | sugar-high |  Prism |
| ----------------------------- | -----: | ---------: | -----: |
| loading                       | 226 ms |      17 ms | 185 ms |
| HTML per block, first pass    | 243 ms |      42 ms | 148 ms |
| HTML per block, warm          | 150 ms |      16 ms |  50 ms |
| Markdown pipeline, first pass | 425 ms |     500 ms |        |
| Markdown pipeline, warm       | 302 ms |     391 ms |        |
| HTML written                  | 3.0 MB |     5.5 MB | 1.8 MB |

sugar-high's lexer is about 3x faster than Prism (one hand-written JavaScript-like scanner with
a keyword list per language), but its remark plugin loses that: it copies the whole tree
(`unist-util-map`) and writes every token with an inline style, so in the Markdown pipeline it
is slower than ours. It also isn't a replacement: about 9 token classes (`sh__token--keyword`, …)
instead of Prism's, so Obsidian themes don't style it; 33 languages (5 of the site's 32 — nix,
haskell, ini, latex, mermaid — fall back to JavaScript highlighting); and its tokens are
approximations, not any grammar's.

Our HTML per block is mostly serializing: tokenizing 38 ms, `toHast` 19 ms, `hast-util-to-html`
87 ms (97,000 nodes). In a build the page's serializer does that whichever highlighter made the
spans; fewer nodes (merging adjacent text, no `data-token-type` where unused) would be the lever.

## In a Quartz build (December 2026)

Measured in a Quartz build (`@quartz-community/syntax-highlighting` 2.0, Quartz's docs plus 1,000
generated notes with three of the site's code blocks each, about 3,000 blocks; warm image cache):

- **Highlighting is mostly downstream.** With highlighting on, the build takes about 16 s more CPU
  than with it off, but Opal itself (tokenizing, `toHast`) is about 1.7 s of that, across all
  worker threads (about 100 ms each). The rest is everything after it handling bigger trees:
  Obsidian Flavored Markdown walking and re-parsing them (rehype-raw), passing them between
  threads, other plugins' walks, rendering. Fewer nodes per block help everyone (the plugin no
  longer wraps plain text in spans unless characters are highlighted: a quarter fewer elements).
- **V8's optimizing compiler.** In one process, TurboFan's background compiling is most of the
  CPU of a site's first pass (`--no-opt`: 404 → 230 ms CPU, 147 → 215 ms wall). In a Quartz build
  it pays for itself: capping it (`--max-opt=2`) cost 51% more wall time for 3% less CPU on the
  generated site. Opal's language-specific compiles are about 50 ms per thread, so shared,
  data-driven matchers (fewer distinct functions to compile) would save about 2–3% of a build's
  CPU: not worth rewriting hundreds of matchers for.
- **`matchGrammar`'s greedy branch in its own function** (so the loop compiles smaller and doesn't
  deoptimize when a greedy pattern first runs): no change (site first pass 404 vs 416 ms CPU).
- **The plugin order.** Highlighting runs at order 20, before Bases, GitHub and Obsidian Flavored
  Markdown, which then walk the highlighted trees. At order 44 the generated site builds about 7%
  faster (10% less CPU), but titles get lost (rehype-raw drops the code element's `data.meta`;
  fixable by also passing it as a property) and Bases stop rendering: bases-page finds ` ```base `
  blocks by rehype-pretty-code's figure, so it needs highlighting first.

## What has been tried (December 2026)

Kept:

- **Each language loaded on first use** (2026-12-18, `scripts/lazy-registry.ts`): in the bundle
  every registry language is a synchronous lazy initializer, so importing the package neither
  runs nor compiles the ~280 languages a page doesn't use (import ~150 → ~90 ms). An earlier
  estimate from the profile (about 30 ms) missed that V8 then skips compiling them too.
  `test/bundle.test.ts` checks the bundle against the sources. Before it, Kumir alone built
  64K-entry tables at import (148 → 131 ms); they are now filled from ranges or built on first use.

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
- **Minifying the bundle**: it imported more slowly (V8 parses lazily anyway).

Not done: working on offsets instead of slicing a string per fragment and token (garbage
collection is 3–9% of the time, the engine loop 11–23% with its bookkeeping); it would change
how every language's matchers get their text, for perhaps 5–10%.
