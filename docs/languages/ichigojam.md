# IchigoJam

`src/languages/ichigojam.ts`, from `prism-ichigojam.js` (no other component changes it, no hook,
no `require`). Token types in Obsidian's order: `comment`, `string` (greedy), `number`,
`keyword`, `function`, `label`, `operator`, `punctuation`, none with an inside grammar or alias.
`string` is BASIC's regex character for character, so its matcher is BASIC's (`string` from
`basic.ts`, including its doubled-quote backtracking; see [basic.md](basic.md)). `keyword` and
`function` use BASIC's `wordsDollar` (`\b(?:…)(?:\$|\b)` with ASCII-only case folding) with
IchigoJam's own word lists. Nothing in `basic.ts` was changed: everything used was already
exported.

## Prism quirks reproduced

- **`REM` starts a comment anywhere**: `(?:\B'|REM)` has no `\b` around `REM`, so `PREMIUM`,
  `REMARK` and `FOREM` hold comments from their `REM` on. The keyword `REM` is never reached at
  the top level (the comment takes every `REM` first), and `REM` alone is a comment (the body is
  `*`, not `+` as in BASIC).
- **`'` needs `\B`**: no word character directly before it (`a'b` is no comment; `('` is).
- **A comment ends at `\n` or `\r` only** (`[^\n\r]*`, not `.`): U+2028 and U+2029 are part of
  it.
- **`number`**: `\B#[0-9A-F]+` (hex, either case, ASCII only; `a#F` is no number) and
  ``\B`[01]+`` (binary) take no exponent: the `(?:E[+-]?\d+)?` belongs to the decimal
  alternatives only (`#FFe5` is all hex digits anyway; `` `1e5 `` is `` `1 `` then other
  tokens). `\B\.\d+` needs no word character before the `.`; `1.` is a number; the exponent
  backs off whole (`1e`, `1e+`).
- **`(?:\$|\b)` after keywords and functions** takes a trailing `$` (`RIGHT$`, `STR$`); the
  alternatives are tried in the regex's order with that tail, so `FILES` is found after `FILE`
  fails its tail. `END` is in both lists: the keyword wins.
- **`label`** is `\B@\S+`: no word character before the `@`, then every non-space (by `\s`,
  so U+00A0 and U+2028 end it): `@x(1)` is one label.
- **`operator`**: `||` and `&&` before the single characters; `AND`, `NOT`, `OR` with `\b` on
  both sides and no `$`.
- **`/i` without `u`** folds only ASCII letters: pieces with dotted İ, the Kelvin sign and long ſ
  check that they don't fold onto keywords, functions or hex digits.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`; the file was byte-identical after):

| Bug                                                                          | Caught by                                                  |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| an exponent sign without digits kept (`1e+` one number; backtracking)        | `number[0]`, random input (all three kinds)                |
| `'` accepted after a word character (the `\B` lookbehind edge)               | `comment[0]`, random input (all kinds), real files         |
| a comment ending at U+2028 too (line-terminator rule)                        | `comment[0]`, random input (all kinds)                     |
| hex digits case-sensitive (`#ff` not a number; case folding)                 | `number[0]`, random input (all kinds), real files          |
| a label stopping at ASCII whitespace only (`\S` as `[^ \t\n…]`, U+00A0 kept) | `label[0]`, random input (all kinds)                       |
| a label's `\B` dropped (`a@b` a label)                                       | `label[0]`, random input (all kinds)                       |
| `\|\|` and `&&` as two one-character operators                               | `operator[0]`, random input (all kinds), real files        |
| a plain loop to the line's end in place of the lookups (`crlfEnd`)           | all four `growth` cases in `test/parity/ichigojam.test.ts` |

The string's escape rule (doubled quotes) and its backtracking to the last doubled quote are
BASIC's matcher and are planted against in BASIC's suite; the same pieces (`"a""b@`, `"x""`,
`""""`) are here too.

## Growth

`check-language`'s growth search, final run: 0 of 646 inputs above 8x. A first run reported 1 of 646, `"@é\u2028"` repeated (9.6x at 5 ms,
Prism 3.3x). Measured again by hand (best of 3, ms, ours/Prism): 4k 2.9/2.9, 16k 5.7/1.2, 64k
7.6/8.1, 256k 35.7/38.5: linear for both, timer noise at a few milliseconds.

**Quadratic in Prism, linear here**: a string that swallows a comment running to the line's
end. In `x"'"` repeated on one line, the comment `'"x"'"…` runs to the end; the string `"'"`
before it swallows it, the rematch finds the next comment on the rest, and Prism's `[^\n\r]*`
runs to the line's end every time. Ours finds the line's end with `nextOccurrence` lookups of
`\n` and `\r` (`crlfEnd`), so each rematch costs O(1). Best of 3, ms, ours/Prism (ours alone
past 64k):

| Unit        | 4k          | 16k         | 64k          | 256k | 1M    |
| ----------- | ----------- | ----------- | ------------ | ---- | ----- |
| `x"'"`      | 5.8 / 5.1   | 5.7 / 27.9  | 16.5 / 398.9 | 72.4 | 286.3 |
| `e1"'"`     | 11.0 / 10.8 | 3.3 / 27.7  | 20.9 / 327.1 | 60.0 | 257.4 |
| `@"'"`      | 0.5 / 1.9   | 2.4 / 24.1  | 20.5 / 406.1 | 60.6 | 223.9 |
| `a@ "REM" ` | 0.3 / 0.6   | 1.3 / 11.4  | 8.2 / 174.7  | 39.7 | 149.7 |
| `("'"`      |             | 10.0 / 26.6 | 14.3         | 64.7 | 284.7 |
| `#F"'"`     |             | 2.1 / 17.4  | 16.6         | 53.4 | 240.2 |

The first four are `growth` cases in `test/parity/ichigojam.test.ts`; planting a plain loop to
the line's end makes all four fail.

Other units probed by hand (mixed openers: unclosed strings after comments, comments inside
strings, doubled quotes before a stop character, `\r` and U+2028 line ends), 4k/16k/64k, all
linear for both: `"'\n"` (64k 10.9/14.7), `'"a""@\n"` (12.2/14.2), `"a""@` (6.1/6.2),
`""""\n'"` (4.1/2.5), `"@` (3.0/0.5), `"'\r"` (13.9/13.5), `"'\u2028"`, `"REM"`, `REM"`,
`"REM`, `"x""REM`, `PREM"REM"`, `REM"'"\n` (256k 27.3, 1M 149.3). IchigoJam has a single greedy
pattern, so there are no cascades between greedy openers of different kinds.

No memo: the string matcher scans each position at most twice (BASIC's argument, unchanged here:
a string can't hold a line terminator), the comment's end is a lookup, and the other matchers
are not greedy and stop at their first match.

## Speed

From the final `check-language` run (282 corpus files, 168,504 characters):
`warmMs {"ours":8.6,"prism":7.2}`, ratio 1.19; cold 32.8 ms against 22.5 ms. An earlier run on a
busier machine: warm 15 against 9.7 (1.55), cold 49.5 against 41.1. Within 2x.

## For a reviewer

- **The corpus is a stand-in**: IchigoJam has no files on GitHub or RosettaCode and none on this
  machine; `test/corpus/ichigojam.txt` lists RosettaCode's 274 BASIC solutions (the main
  checkout's `.corpus/rosetta`), which are close in syntax, plus Prism's 8 fixtures. IchigoJam's
  own constructs (`@labels`, `#hex`, `` `binary ``, `'` comments, `&&`/`||`) are covered by the
  pieces, not by real code. The listed paths are absolute paths into the main checkout
  (`/home/saberzero1/Repos/highlighter/.corpus/rosetta/…`); they are skipped on machines where
  that checkout isn't there.
- The keyword and function lists are written out by hand from the regex, in its order.
