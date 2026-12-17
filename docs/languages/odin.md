# Odin

`src/languages/odin.ts`, from `prism-odin.js` (no other component changes it, no hook; the
effective grammar from `scripts/dump-grammar.ts odin 3` is the file's). Token types in Obsidian's
order: `comment` (three greedy patterns: block, `#!`, `//`), `char` (greedy, inside: `symbol`),
`string` (greedy: raw backtick strings, then `"` strings with `symbol` inside), `directive`,
`number`, `discard`, `procedure-definition`, `keyword`, `procedure-name`, `boolean`,
`constant-parameter-sign`, `undefined`, `arrow`, `operator`, `punctuation`.

Prism's `char` and `string` insides are two grammar objects around one regex (`escapes`); ours are
two alike objects too, each compared with its own (`char[0] > symbol[0]`, `string[1] > symbol[0]`).

## Prism quirks reproduced

- **Block comments nest one level**: `/*` then units, where a nested `/*` runs to its first `*/`
  or to the end of the text (`$` without the m flag). Every `/*` starts a match (each unit's
  first choice succeeds), so an unclosed comment, or one whose nested comment is unclosed, runs to
  the end of the text. A `/*` inside the nested one is text: `/* a /* b /* c */ d */` closes at
  the second `*/`. `/*/` is unclosed; `*/*` closes on the `*/`.
- **`#!` and `//` comments** run to the next CR or LF (`[^\n\r]*`): U+2028 and U+2029 are inside
  them.
- **`char`**: one unit between quotes. `\\.` first (any character but a line terminator, so
  `'\<U+2028>'` is no char while `'<U+2028>'` is), then, backtracking into the alternation,
  `[0Uux]` and one to six hex digits: `{1,6}` only gives back hex digits, so the whole run must be
  followed by `'` (`'\U01F600'` is a char, `'\U0001F600'` is not: seven or more digits).
- **`string`**: a backslash takes any character but a line terminator (U+2028 too), a raw CR or
  LF ends it unclosed, a raw U+2028 is inside it.
- **`symbol`** (escapes): `\0` needs two octal digits, `\x` two hex digits, `\u` four, `\U` six;
  `\q` is nothing.
- **Numbers**: the prefixed form (`0b`, `0d`, `0o`, `0x`, `0z`, lower case only) needs the whole
  run followed by a non-word character (`0b12` is no binary number, and then the decimal form
  fails on `b` too). `0h` counts hex digits among any underscores: exactly 4, 8 or 16. The decimal
  form: `1..` is `1` (`(?!\.)`), a failing fraction falls back to the integer (`1.5x` is `1`, the
  `.` being where `(?!\w)` holds), and the exponent's sign is given back when what follows it is a
  word (`1e+x` is `1e`, `1ex` nothing). `\B\.\d+` needs a non-word before the `.` (`a.5` has
  none). A `[ijk]` suffix needs a non-word after it.
- **`procedure-definition`**: `[ \t]*` before the first `:` (a line break there breaks it), `\s*`
  (any JavaScript whitespace) after each colon, and `proc` as a whole word (`procx` is not).
- **`procedure-name`**: only spaces and tabs between the word and `(`. `nil(` is a procedure name
  (it comes before `boolean`); keywords and `_` are taken earlier.
- **Operators**: `&~` before `&`; `[%&<>|]{1,2}` takes any two of them (`<>`, `|&`), then an
  optional `=`; `..` with an optional `<` or `=`. `->` is `arrow` and `---` `undefined`, both
  before `operator`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                          | Caught by                                           |
| ---------------------------------------------------------------------------- | --------------------------------------------------- |
| `number`: exponent sign not given back (`1e+x`: backtracking)                | `number[0]`, random input (all three)               |
| `number`: `\B` before `.` dropped (boundary edge)                            | `number[0]`, random input (all three)               |
| `char`: `\\.` takes U+2028 (escape rule, line terminators)                   | `char[0]`, random input (all three)                 |
| `string`: a raw U+2028 ends it (line-terminator rule)                        | `string[1]`, random input (all three)               |
| `char`: `{1,5}` hex digits instead of `{1,6}`                                | `char[0]`, random input (all three), real files     |
| `procedure-definition`: `\s*` instead of `[ \t]*` before the first `:`       | `procedure-definition[0]`, random input (all three) |
| `comment[0]`: an unclosed nested comment is no match (instead of to the end) | `comment[0]`, random input (all three)              |

The `{1,5}` bug at first survived everything but the real files: the pieces had no char with
exactly six hex digits (`'\U0001F600'` has eight, so is no char). `'\U01F600'`, `'\x123456'` and
the like were added.

Odin has no case folding (no `i` flag anywhere) and no lookbehinds; the `\B` edge and the
whitespace class took their place.

## Growth

- **Fixed**: a long line of block comments with a `//` (or `#!`) inside each,
  `/* c *//* a /* b */ c */1` repeated. Prism's greedy `//` search finds the one inside the next
  comment token, skips it and searches again, each time scanning to the line's end: quadratic in
  Prism (4k 0.6 ms, 16k 2.6 ms, 64k 38.6 ms). Ours scanned the same way (16k 8.8 ms, 64k 183 ms);
  the line's end is now looked up (`nextOccurrence` of `\n` and `\r`): 16k 1.3 ms, 64k 1.8 ms,
  256k 7.5 ms. In `test/parity/odin.test.ts` (`growth`), with `/*#!*/`.
- **Fixed**: `//*// c` and a line repeated (the growth search found it). `//*//` holds a `/*`
  then a `*/` that the next line's `/*` nests around, so each block comment runs to the end of
  the text one nested comment at a time; the `//` before it swallows its start, and Prism tries
  the next line's `/*` again: quadratic in Prism (16k 15.9 ms, 64k 206 ms). Ours hopped the same
  nested comments each time (16k 78 ms, 64k 1,156 ms); the outer loop's end is now memoized
  (`odin-block`): 16k 24 ms, 64k 73 ms, 256k 249 ms (single cold runs). In the growth tests.
- **Recorded, Prism's own rematch cascade (worse in Prism)**: one line of greedy openers of
  different kinds that swallow each other, so that each greedy match removes the previous one and
  the earlier patterns are tried again on the rest:

  | Unit repeated | 4k ours / Prism   | 16k ours / Prism     | 64k ours  |
  | ------------- | ----------------- | -------------------- | --------- |
  | `` "` ``      | 96 ms / 817 ms    | 1,676 ms / 49,673 ms | (not run) |
  | `` `'" ``     | 39 ms / 329 ms    | 683 ms / 20,648 ms   | 14,505 ms |
  | `` `"' ``     | 42 ms / 636 ms    | 884 ms / 54,658 ms   | 32,170 ms |
  | `"'`          | 214 ms / 1,228 ms | (8k: 1,785 / 9,813)  | (not run) |

  Prism grows about 60x for 4x the text (cubic), ours about 17x (quadratic). A profile of ours
  (`"'` at 8k, `` "` `` at 16k) is the engine's rematch loop (`matchGrammar`, list removal) and
  the garbage collector, 80% or more; the matchers are constant time per call there (a char is
  at most ten characters, the `"` body is memoized, backticks are looked up). Making it linear
  needs a change to the shared engine (or a single-pass stage for Odin), not to this module. They
  need a whole file on one line of nothing but quotes of different kinds.

- Everything else probed (each piece, the growth search's pairs and triples, and by hand: string
  openers before comment openers, unclosed strings and comments before other openers, at 4k to
  256k) is linear.

## Speed

`scripts/check-language.ts odin` (235 files, 1.45M characters):
`{"coldMs":{"ours":131.1,"prism":80},"warmMs":{"ours":78.3,"prism":58.3},"warmRatio":1.34}`.

## Corpus

85 RosettaCode solutions, 131 GitHub files (`test/corpus/github.json`), Prism's fixtures, and 4
local files (two pairs of test samples from Neovim plugins in `/nix/store`: the machine has no
other `.odin` files).

## For a reviewer

- The cascade table above: those inputs are quadratic in ours (cubic in Prism).
- `number`'s backtracking analysis (`decimalEnd`, `tailEnd`) argues that only the longest digit
  runs can succeed; the fuzz checks it against the regex, with the planted bugs above.
