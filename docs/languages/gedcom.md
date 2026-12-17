# GEDCOM

`src/languages/gedcom.ts`, from `prism-gedcom.js` (no other component changes it, no hook).
Token types in Obsidian's order: `line-value` (with an inner `pointer`), `record` (alias `tag`),
`level` (alias `number`), `pointer` (alias `variable`). None is greedy, so there are no
rematches; each pattern runs on the fragments between the tokens found before it.

## Prism quirks reproduced

- **Three patterns are anchored to a line start** (`^` with `m`) and share the head
  `[\t ]*\d+ +(?:@\w P*@ +)?`, where P is
  `[\w!"$%&'()*+,\-./:;<=>?[\\\]^`{|}~\x80-\xfe #]`: every printable ASCII character but `@`,
plus U+0080 to U+00FE. No quantifier in the head can give back anything the next item
accepts, so a line start has at most one way to match, found left to right (`head` in the
  module). P has no line terminator, so every scan stays in its line.
- **Only space and tab indent a line**; only U+0020 separates level, pointer, tag and value. A
  `\v`, U+00A0 or a second tab after the level ends the head (`1 A b` has a `level` but no
  `record`).
- **The `^` of `m` mode holds after `\n`, `\r`, U+2028 and U+2029**, and `.+` stops at all four:
  `1 A b c` gives the value `b`, and `c` starts a new line.
- **A value needs one space and at least one character**: `1 BIRT` and `1 BIRT ` have no
  `line-value` (the record is still a `tag`); `1 BIRT  x` has the value ` x` (the second space
  belongs to the value).
- **A pointer between level and tag needs its closing `@` followed by a space**; `@` after the
  level's spaces with no such pointer means no head at all (skipping the optional group leaves
  `@` for `\w+`). Then `level` still matches and the top-level `pointer` may.
- **P lacks `@`, `\t`, `\x7f`, `\xff` and everything above it**: `@a\xff@`, `@a\t@` and `@a@b@`
  (one pointer `@a@`, then `b@` stays text) follow from that. `@@` in a value (an escaped `@` in
  GEDCOM) is no pointer (`@` must be followed by `\w`).
- **The inner `pointer` is `^…$` without `m`**: a value is a `pointer` token only when the whole
  value is one pointer (`1 FAMS @F1@`); `2 DATE @#DGREGORIAN@ 31 DEC 1997` has none (and the
  top-level `pointer` never sees inside a `line-value`).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                    | Caught by                                                                |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| ` +` after the level takes one space only (backtracking / greedy loop) | `line-value[0]`, `record[0]`, random input (all three kinds), real files |
| a line start is assumed at `from` (lookbehind starts before `from`)    | `line-value[0]`, `record[0]`, `level[0]`                                 |
| P takes `\xff` (character class edge)                                  | `pointer[0]`, inner `pointer[0]`, random input (all three kinds)         |
| `.+` stops at `\n` and `\r` only, not U+2028/U+2029 (line terminators) | `line-value[0]`, random input (all three kinds)                          |
| inner pointer without `$` (a value that starts with a pointer is one)  | inner `pointer[0]`, random input (all three kinds), real files           |
| `\v` indents a line (`[\t ]` widened)                                  | `line-value[0]`, `record[0]`, `level[0]`, random input (all three kinds) |

Real files caught two of the six; the pattern-level and random-input tests caught all.

## Growth

Nothing to fix: no pattern is greedy, every line-anchored search moves from line start to line
start, and a failed `@` leaves no `@` before the end of its scan (P has none). `check-language`'s
growth search: 0 of 484 inputs grow faster than 8x. Repeat units probed by hand (ms, best of 3,
tsx, so ours carries tsx's closure overhead; ours and Prism at 4k / 16k / 64k), none
superlinear:

| Unit                          | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ----------------------------- | ------------------- | -------------------- |
| `@a`                          | 1.40 / 3.66 / 8.52  | 0.88 / 1.81 / 3.96   |
| `0 @a`                        | 0.55 / 2.14 / 6.34  | 0.28 / 0.98 / 1.92   |
| `0 @a@ X`                     | 0.11 / 0.40 / 1.34  | 0.02 / 0.03 / 0.06   |
| `1 A b\n`                     | 3.93 / 7.85 / 30.92 | 1.30 / 1.74 / 12.90  |
| `1 A\n`                       | 0.99 / 3.17 / 17.72 | 0.54 / 2.32 / 16.75  |
| `@`                           | 0.67 / 2.05 / 8.10  | 0.03 / 0.07 / 0.27   |
| `\t`                          | 0.60 / 2.36 / 9.08  | 0.08 / 0.30 / 1.17   |
| `@a\n`                        | 0.63 / 2.51 / 10.09 | 0.03 / 0.08 / 0.30   |
| `0 @I1@ INDI\n1 NAME a /b/\n` | 0.87 / 3.48 / 16.00 | 0.28 / 1.13 / 5.80   |
| `1 A @a@\n`                   | 1.45 / 5.08 / 28.33 | 0.27 / 1.12 / 21.12  |

The large gaps under tsx (`@`, `\t`, `@a\n`) are tsx's wrapper: the built package
(`scripts/bench.ts dist`) on the 64k `@`, `\t`, `@a\n` and `1 A @a@\n` texts together takes
17.3 ms warm against Prism's 20.5 ms. No `growth()` cases: there was no superlinear input to fix.

## Speed

`check-language` on the 154 real files (3.9M characters):
`{"coldMs":{"ours":264.9,"prism":175.6},"warmMs":{"ours":171.1,"prism":148.1},"warmRatio":1.16}`.

## For a reviewer

- No GEDCOM files exist on this machine, so `test/corpus/gedcom.txt` lists none; the corpus is
  the 150 GitHub files from `test/corpus/github.json` plus Prism's 4 fixtures (no RosettaCode
  language).
