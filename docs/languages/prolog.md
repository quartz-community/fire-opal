# Prolog

`src/languages/prolog.ts`, from `prism-prolog.js` as Obsidian loads it: no other component
changes it, no hook, no inside grammars, no other language required. The effective grammar
(`scripts/dump-grammar.ts prolog 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment` (greedy), `string` (greedy), `builtin`, `function`, `number`, `operator`,
`punctuation`, one pattern each. No regex has a flag or a lookbehind group. No shared file
changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`\/\*[\s\S]*?\*\/|%.*`): every `%` starts a line comment up to the next line
  terminator (`\n`, `\r`, U+2028, U+2029), an empty one included. A `/*` needs its `*/` (not
  overlapping the opener: `/*/` isn't closed); a `/*` without one has no closed `/*` after it
  either, so the search falls back to the next `%`. Both openers are found by lookup
  (`nextOccurrence`), the close by `nextBlockClose`.
- **`string`** (`(["'])(?:\1\1|\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1(?!\1)`): a doubled quote is
  part of the body, `\` escapes any character (a line break included; `\` + CR LF takes both),
  an unescaped CR or LF ends it unclosed, U+2028 is an ordinary character. The loop stops only
  at a lone quote (closes), a CR or LF, a `\` at the end, or the end; backtracking can't close
  anywhere else (a given-back `QQ` unit has a quote after its first half, `\` + CR given back
  from `\` + CR LF leaves an LF), so the first lone quote closes and an unclosed body is no
  match: `'''x` unclosed is the string `''` at the second quote. Either quote kind is tried at
  each start, leftmost first.
- **`builtin`**: `fx fy xfx xfy xf yfx yf` as whole words only (`xfz`, `yfy` are nothing).
- **`function`** (`\b[a-z]\w*(?:(?=\()|\/\d+)`): only a lowercase run start counts (`Foo(`,
  `_foo(`, `1foo(` are not functions; `f1(` is), and only the run's end decides (`foo(`, or
  `foo/12` with the arity in the token). `foo/` and `foo/x` are no function.
- **`number`** (`\b\d+(?:\.\d*)?`): a digit run start only (`a1` has none), `1.` keeps the dot,
  `1.5e10` is `1.5` then plain `e10`.
- **`operator`**: a run of `:\=><-?*@/;+^|!$.` (so `:-`, `-->`, `=..`, `\+` are one token each;
  `.` ending a clause joins a preceding symbol run), or `is mod not xor` as whole words.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                     | Caught by                                                          |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `\` + CR LF takes only the CR (escape rule)                                             | `string[0]`, random input (all three kinds)                        |
| `\` doesn't escape an LF (escape rule)                                                  | `string[0]`, random input, real files                              |
| an unclosed string closes on its first half of a doubled quote (backtracking, SQL-like) | `string[0]`, random input (all three kinds)                        |
| `%` comment ends at CR/LF only, not U+2028 (line-terminator rule)                       | `comment[0]`, random input (all three kinds)                       |
| `number`'s `\b` assumed at `from` (boundary edge)                                       | `number[0]`                                                        |
| `function` accepts an uppercase start (`[a-z]`, no `i`: case rule)                      | `function[0]`, random input, real files                            |
| `quoteClose` without its memo                                                           | the three escape-chain `growth` cases (16x to 17x for 4x text)     |
| the block close found with `text.indexOf` instead of `nextBlockClose`                   | the `/*%\n` and `/*"%\n` `growth` cases (14x to 15x); added for it |

Before the last two growth cases were added, the `indexOf` plant survived: the engine remembers
where a greedy pattern found nothing, so an unclosed `/*` costs one scan unless a later `%`
comment makes the pattern search again past each `/*`, which those units do.

## Growth

`check-language`'s growth search: 0 of 546 inputs grow faster than 8x. Repeat units probed by
hand (best of 3, ms; ours from the built package at 4k / 16k / 64k, Prism at 4k / 16k):

| Unit        | Ours 4k / 16k / 64k   | Prism 4k / 16k |
| ----------- | --------------------- | -------------- |
| `"\`        | 14.60 / 11.11 / 51.62 | 39.12 / 647.00 |
| `'\`        | 2.32 / 10.33 / 50.33  | 31.85 / 630.86 |
| `'\"`       | 1.37 / 6.39 / 39.10   | 16.36 / 225.37 |
| `"\'`       | 1.29 / 5.98 / 34.80   | 27.09 / 315.97 |
| `"/*`       | 1.92 / 4.72 / 10.07   | 7.11 / 79.91   |
| `/*"`       | 0.43 / 2.25 / 14.91   | 2.75 / 42.77   |
| `'/*"`      | 0.38 / 1.66 / 9.82    | 2.99 / 75.13   |
| `"%"'`      | 0.82 / 4.28 / 22.84   | 1.83 / 21.90   |
| `/*"%` + LF | 0.48 / 1.67 / 7.71    | 1.07 / 11.82   |
| `"'` / `'"` | 0.74 / 6.19 / 22.81   | 0.34 / 2.83    |
| `''"`       | 0.50 / 5.81 / 36.85   | 0.29 / 5.00    |
| `a(`        | 0.71 / 2.31 / 31.82   | 0.85 / 7.44    |

Every Prism-quadratic unit is linear here (in `test/parity/prolog.test.ts`: the escape chains,
strings over comments and unclosed block comments). At larger sizes (16k / 64k / 256k / 1M,
best of 5) ours stays near-linear, e.g. `"\` 22.9 / 44.6 / 219.1 / 1485.7 ms and `a(` 6.4 /
17.5 / 132.1 / 714.2 ms; the 256k-to-1M step runs 5x to 8x, which is the allocation of a token
(or a memo entry) per one to three characters, not a rescan. No input was found where Prism is
quadratic through its own rematch cascade and ours too, so no known case is recorded.

## Speed

`check-language` (268 files, 231,724 characters):
`{"coldMs":{"ours":42.7,"prism":26},"warmMs":{"ours":11.8,"prism":10},"warmRatio":1.18}`.

## For a reviewer

- The corpus is RosettaCode's Prolog solutions and Prism's fixtures only: no Prolog sources
  exist on this machine (`.pl` files here are Perl, `.pro` files qmake/ProGuard), and
  `test/corpus/github.json` has no Prolog entries.
- `quoteClose` uses `located()` like Erlang's, although `string` is greedy and always gets the
  whole text (offset 0); it costs nothing and keeps it right if the pattern were ever used on
  fragments.
