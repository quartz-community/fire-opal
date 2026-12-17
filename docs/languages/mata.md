# Mata

`src/languages/mata.ts`, from `prism-mata.js` (Stata's matrix language; no other component
changes it, no hook). Token types in Obsidian's order: `comment` (greedy), `string` (greedy),
`class-name`, `type` (alias `class-name`; inside: `punctuation`, `keyword`), `keyword`,
`constant`, `number`, `missing` (alias `symbol`), `function`, `operator`, `punctuation`.

Stata (`prism-stata.js`) tokenizes its `mata:` blocks with `Prism.languages.mata` itself, so the
module exports the grammar (`mata`) and its matchers (`mataMatchers`) for Stata to reuse.

## Prism quirks reproduced

- **Block comments nest one level**: `/\*(?:[^*/]|\*(?!/)|/(?!\*)|/\*(?:[^*]|\*(?!/))*\*/)*\*/`.
  Every character takes exactly one alternative, so there is no backtracking: from the opener,
  the first of `*/` (the end) and `/*` (a nested comment, which ends at its own first `*/`)
  decides each step. A nested comment that doesn't close makes the whole comment fail at that
  opener (`/* a /* b` is no comment; the next `/*` is tried). `/*/` opens a nested comment at
  its `/`: `/*/**/*/` is one comment. `/* /*` repeated holds `*/` (in `/*/*`), so the openers
  chain through nested comments to the end of the text.
- **Strings**: `"[^"\r\n]*"` stops only at `\r` and `\n` (U+2028/U+2029 are string characters),
  with no escapes. Compound strings ``[‘`']".*?"[’`']`` open one character before their `"`
  (`'"…"'`, `` `"…"' ``, `‘"…"’`, any opener with any closer), end at the first `"` followed by a
  closing quote, and stop at any line terminator (`.`). At one `"`, the compound string one
  character before it is tried first (it starts further left).
- **`class-name`** (`(\b(?:class|extends|struct)\s+)\w+(?=\s*(?:\{|\bextends\b))`): the word
  needs no `\b` after it (`\s+` follows); the name is taken whole (a shorter `\w+` is followed by
  a word character, which neither `{` nor `\bextends` accepts).
- **`type`**: `void` and `(col|row)?vector|matrix|scalar` need `\b` on both sides, but
  `complex|numeric|pointer|real|string|transmorphic` and `(class|struct)\s+\w+` only before
  them: `realx` is the type `real`, `stringify` the type `string`. `pointer(…)` takes the
  parenthesis only when the first `(` or `)` after its `(` is a `)` (across lines:
  `[^()]*`). The optional trailing `\s*<org>` needs all the spaces (a `\b` follows them), so
  `real matrix` is one type and `realmatrix` is `real` then the word `matrix`.
- **Numbers** (i flag, lookbehind `(^|[^\w.])`): `\d+(?:\.\d+)?(?:e[+-]?\d+)?` or the
  hexadecimal `\d[a-f0-9]*(?:\.[a-f0-9]+)?x[+-]?\d+`, then `i?(?![\w.])`. Each run must be taken
  whole and each optional part whenever it can match (skipping it leaves `.` or `e` that the end
  refuses), so each alternative has one candidate end: `1.` and `1e` are no numbers, `1.8x+3`,
  `1fx2`, `3I` are. `^` is the fragment's start; a digit right at `from > 0` has no lookbehind
  character and is skipped.
- **`missing`** (`(^|[^\w.])\.[a-z]?(?![\w.])`, no i flag): `.a`…`.z` and `.`; `.A` and `..`
  are none.
- **Operators**: `:` takes a following operator (`:==`, `:!=`, `:+`, `::`), but `:=` is `:`
  then `=`. `’`, `` ` `` and `'` are operators where no string took them.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`); every one was caught:

| Planted bug                                                 | Failed tests |
| ----------------------------------------------------------- | ------------ |
| exponent taken without digits (`1e` → number; backtracking) | 5            |
| number lookbehind character before `from`                   | 2 (later 1)  |
| `missing` lookbehind character before `from`                | 1            |
| compound string closes on `‘` too (closing-quote rule)      | 2            |
| compound string stops only at `\n` (line terminators)       | 4            |
| `"…"` stops at U+2028 too (line terminators)                | 4            |
| `missing` folds case (`.A` accepted; case-folding)          | 5            |
| trailing `<org>` without its `\b` (`realmatrix`)            | 4            |
| `pointer(` closes at any later `)`, past a `(`              | 5            |
| a nested comment's `*/` ends the outer comment              | 5            |

## Growth

`scripts/growth.ts mata 8 400`: 0 of 588 inputs grow faster than 8x. (One run at a load
average of ~40 flagged a dozen inputs at 8-11x on 5-7 ms timings, `*/`, `.5`, `pointer`, …;
repeated to 64k characters each grows 4-5x per 4x, and the next run flagged none.) Rematch cascades probed by
hand (repeated, ~4k / ~16k / ~64k characters, best of three, ms; Prism not run at 64k):

| Unit        | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ----------- | ------------------- | -------------- |
| `/* /*`     | 19.5 / 63.8 / 273   | 9.8 / 149      |
| `/*/**/`    | 6.3 / 28.4 / 124    | 3.6 / 46.0     |
| `/**/"/*`   | 8.1 / 35.7 / 159    | 4.5 / 65.1     |
| `"/*`       | 1.3 / 2.2 / 10.1    | 8.0 / 90.3     |
| `/*"`       | 0.5 / 2.2 / 9.4     | 6.5 / 98.6     |
| `` `""/* `` | 4.7 / 18.7 / 81.7   | 5.5 / 79.8     |
| `'"x""/*`   | 1.9 / 8.2 / 39.7    | 2.9 / 41.9     |
| `` `"a"b `` | 4.1 / 18.8 / 85.3   | 1.5 / 20.9     |

All of them are linear here (memoized block-comment bodies, `mata-block`, and compound-string
closes, `mata-compound`, plus lookups for every character a greedy matcher looks for) and
quadratic in Prism; they are in `test/parity/mata.test.ts` as `growth` cases. The block-comment
cascades are slower than Prism below ~10k characters (each memoized scan runs 64 steps before
it consults its memo; every step is a lookup), faster above.

## Speed

`scripts/check-language.ts mata` (106 files, 1.7M characters):
`{"coldMs":{"ours":258.8,"prism":121.1},"warmMs":{"ours":163.1,"prism":108.2},"warmRatio":1.51}`
(a first run measured 2.14 before the word scans lost their generator and per-call arrays). Most
of the remaining time is the engine (`matchGrammar`, `finish`).

## For a reviewer

- No Mata files exist on this machine (`test/corpus/mata.txt` only says so); the corpus is 96
  GitHub files (`test/corpus/github.json`) and Prism's fixtures. RosettaCode has no Mata.
- Stata isn't added yet: when it is, its `mata` pattern's `inside` should be this `mata`
  grammar object (Prism's is the same object), so the shared-grammar check passes.
