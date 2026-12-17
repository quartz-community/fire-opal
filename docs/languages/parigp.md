# PARI/GP

`src/languages/parigp.ts`, from `prism-parigp.js` (no other component changes it, no hook, not
built on another language). Token types in Obsidian's order: `comment`, `string` (the only greedy
pattern), `keyword`, `function`, `number` (lookbehind), `operator`, `punctuation`. No `inside`
grammars, no aliases. PARI/GP ignores spaces, so most patterns allow ` *` between their
characters: that is U+0020 only (not tabs, not `\s`).

## Prism quirks reproduced

- **Keywords with spaces between every letter**: Prism builds `\b(?:b *r *e *a *k *p *o *i *n *t|b *r *e *a *k|…)\b`
  from its list by `keyword.split('').join(' *')`; the matcher walks the same list in the same
  order (`breakpoint` before `break`, `for…` before `for`, `iferr` before `if`), skipping spaces
  between letters. `b r e a k` is one keyword, `b r e a kx` none, `f o r p r i m e s` is no
  `forprime` but neither `for` (no `\b` after the `r`). The keyword never includes trailing spaces.
- **`function` (`\b\w(?:[\w ]*\w)?(?= *\()`) spans words and spaces**: `a b (` is the function
  `a b`. The greedy `[\w ]*` takes the whole run of word characters and spaces after a word start,
  and the lookahead only holds when that run is followed by `(`; the name then ends at the run's
  last word character (the trailing spaces are given back to the lookahead). Every word start in
  one run shares that run's end, so a run without `(` is skipped whole.
- **Numbers with spaces**: `1 2 3`, `1 . 5`, `1 e + 5` are single numbers. The fraction's
  `(?!\. *\.)` keeps `1..5` and `1. .5` from being `1.`: they are `1`, then `..` (operator), then
  `5`. The lookbehind group `((?:\. *\. *)?)` makes the regex start at a `..` before the number:
  where a `..` is followed (after spaces) by no number, there is no number at that `.` at all
  (giving back the trailing spaces leaves a space; without the `..`, `\. *\d` meets the second
  `.`). `.5` and `. 5` are numbers (`\. *\d`).
- **Exponent `e` is case-insensitive** (`i` flag, ASCII only: no non-ASCII character folds to
  `e`). `2.5e` is `2.5` and `e`; `3e+` is `3`.
- **Strings**: `[^"\\\r\n]` lets U+2028/U+2029 into a string, but `\\.` doesn't escape any line
  terminator (`"\` + U+2028 is no string). The loop has no choices (a `"` is consumed only as the
  second half of `\"`), so a string that fails, fails at the same place from every quote it
  passed: the search continues at the first `"` after that place. The body scan is memoized
  (`parigp-string`) and quotes are found with `nextOccurrence` (the pattern is greedy).
- **Comments**: `/*` needs its `*/`; `\\` comments run to any line terminator (including
  U+2028/U+2029). Only the first `/*` can close (a later one sees fewer `*/` after it), so the
  matcher compares it with the first `\\` and falls back to the `\\` comment.
- **Operators**: one alternative per first character, each with ` *` before its optional parts:
  `% #''` is one operator, `< < =`, `= = =` (at most three `=`), `\ / =`, `- >`. `.` alone and
  `|` alone are punctuation (`\. *\.` and `\| *\|` need their second character).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                    | Caught by                                                 |
| ---------------------------------------------------------------------- | --------------------------------------------------------- |
| function: trailing spaces of the run not given back (backtracking)     | `function[0]`, random input (all three kinds), real files |
| number: the `..` lookbehind may start up to 2 characters before `from` | `number[0]`                                               |
| string: `\` escapes a line terminator (escape rule)                    | `string[0]`, random input (all three kinds)               |
| exponent: lower-case `e` only (case folding)                           | `number[0]`, random input (all three kinds), real files   |
| string: U+2028 ends a string (line-terminator rule)                    | `string[0]`, random input (all three kinds)               |
| fraction lookahead `(?!\. *\.)` without its spaces                     | `number[0]`, random input (all three kinds)               |
| number: no `\b` before the first digit                                 | `number[0]`, random input (all three kinds), real files   |
| ` *` also takes a tab                                                  | `keyword[0]`, `number[0]`, `operator[0]`, random input    |
| keyword: spaces allowed only between the first three letters           | `keyword[0]`, random input (all three kinds), real files  |

All were caught on the first pieces; none needed new pieces.

## Growth

`check-language`'s growth search: 0 of 611 inputs grow faster than 8x. Probed by hand as well
(rematch cascades of the greedy string with comment openers, unclosed constructs followed by
others), at 4k / 16k / 64k characters, ms, best of 3 (built package against the oracle):

| Unit          | Ours                | Prism                 |
| ------------- | ------------------- | --------------------- |
| `a `          | 0.20 / 0.36 / 1.37  | 14.1 / 227.5 / 3957.4 |
| `f a b `      | 1.01 / 0.72 / 3.14  | 14.1 / 247.2 / 4175.2 |
| `1 `          | 0.16 / 0.23 / 1.26  | 13.3 / 300.0 / 4100.1 |
| `"/*`         | 1.18 / 1.52 / 9.14  | 3.1 / 22.1 / 374.3    |
| `/*"`         | 0.18 / 0.73 / 3.56  | 1.3 / 21.6 / 340.8    |
| `""/*`        | 0.25 / 1.24 / 6.61  | 1.3 / 18.4 / 308.1    |
| `/*\\` + `\n` | 1.60 / 1.61 / 14.93 | 0.8 / 11.9 / 181.9    |
| `"\"`         | 1.90 / 1.60 / 15.40 | 0.6 / 1.1 / 7.6       |
| `%'`          | 0.33 / 1.43 / 6.39  | 0.2 / 0.7 / 6.4       |
| `"` + U+2028  | 1.08 / 1.46 / 9.09  | 1.3 / 0.9 / 4.7       |
| `/*"*/"`      | 2.75 / 2.36 / 8.93  | 2.3 / 1.9 / 12.9      |

Prism is quadratic on the first seven, ours linear (also at 256k and 1M: 4x to 5x per 4x, the
step being allocation of many small tokens). The first three are the regexes' own backtracking
(`function`'s `[\w ]*` rescanned from every word start, `number`'s `(?: *\d)*` from every digit
of a spaced number); the next four are the greedy string's rematch cascade with `/*` openers that
never close (the `/*` scan is a `nextBlockClose` lookup). These seven are the `growth()` cases in
`parigp.test.ts`. Nothing is quadratic in ours.

## Speed

From `check-language` (278 corpus files, 67,508 characters), the final
check-language run: `warmMs {"ours":5.2,"prism":4.6}`, ratio 1.12; cold 30.7 ms against 18.9 ms.

## For a reviewer

- The corpus is thin in characters: RosettaCode's PARI-GP solutions (816, of which `corpus()`
  takes 300 by every nth; most are a few lines) and Prism's fixtures, 67k characters in all. There
  is no PARI/GP on this machine (the `*.gp` files in `/nix/store` are gnuplot scripts), and
  `test/corpus/github.json` has no PARI/GP files, so `test/corpus/parigp.txt` lists none.
- `number`: at a `.` that starts a `..`, only the number after the `..` is tried; the proof that
  nothing else can match there is in the matcher's comment (and planted bug 2 checks the edge).
