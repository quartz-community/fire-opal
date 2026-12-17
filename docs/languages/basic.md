# BASIC

`src/languages/basic.ts`, from `prism-basic.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (inside: `keyword`), `string` (greedy), `number`,
`keyword`, `function`, `operator`, `punctuation`. VB.NET (`prism-vbnet.js`) extends this
grammar: the module exports the grammar, every matcher, `wordsDollar` (the `\b(?:…)(?:\$|\b)`
builder with ASCII-only case folding), `stringEnd`, `lower`/`startsWithI` and the keyword and
function lists (`KEYWORDS`, `FUNCTIONS`, lower case, optional groups spelled out) for it.

## Prism quirks reproduced

- **`REM` has no `\b` before it.** `(?:!|REM\b).+` finds `REM x` inside `FOREM x` (and
  `ELSEREM 1`): the comment starts mid-word. `REM` needs a `\b` after (`REMARK` is no comment,
  `REM.` and `REM$` are) and at least one character of the line after it (`REM` alone, or at the
  end of a line, is no comment: it is then a keyword). `!` likewise needs one character after it.
- **The comment's inner `keyword` is `^REM` without `m`**: only at the comment token's start,
  so `!REM` has no inner keyword.
- **Strings are a narrow class.** `"(?:""|[!#$%&'()*,\/:;<=>?^\w +\-.])*"`: a tab, `@`, `[`,
  `]`, `\`, `` ` ``, `{`, `|`, `}`, `~` and every non-ASCII character end the string attempt.
  Where the loop stops on such a character (or the end of the text), the regex gives back
  iterations down to the last doubled quote and closes on its first half: `"a""b@` is the string
  `"a"`, and `""""` is `""` then `""`. Without a doubled quote there is no string from that
  quote.
- **`(?:\$|\b)` after keywords and functions**: a `$` directly after the word is part of the
  token (`STRING$`, `LEFT$`). Alternatives are tried in the regex's order with that tail, so
  `ELSE` loses to `ELSEIF` only because the tail fails, `CALL ABSOLUTE` and `ON ERROR` take the
  space and the next word (a literal U+0020, not `\s`), `ON COMMON` is the keyword `ON` (the
  optional group's `COM` fails its `\b`), and `DEF` alone is a function, not a keyword
  (`DEF(?: FN| SEG|DBL|…)` needs its suffix).
- **`/i` without `u` folds only ASCII letters**: `DEFİNT`, `LOCK` with a Kelvin sign and
  `XORſ` are not the keywords and operator they fold to with Unicode case folding.
- **`number`**: `\B\.\d+` needs no word character before the `.` (`a.5` has the number `5`, not
  `.5`; `(.5` has `.5`); `1.` is a number; the exponent is optional and backs off whole (`1e`, `1e+` leave the
  `e` to other patterns).
- **`operator`'s words have a plain `\b` after them** (no `$`): `AND$` is `AND` then `$`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                          | Caught by                                                    |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| a string without a closing quote doesn't fall back to its last doubled quote (backtracking)  | `string[0]`, random input, long input, other whitespace      |
| `\B\.\d+` without the `\B` (word character before the `.` allowed; the boundary edge)        | `number[0]`, random input (all kinds), real files            |
| `\` and tab accepted inside strings (the string class / escape rule)                         | `string[0]`, random input (all kinds), real files            |
| non-ASCII letters folded with `toLowerCase` (case folding as with `u`)                       | `keyword[0]`, `function[0]`, random input (all kinds)        |
| the comment's first character may be U+2028 or `\r` (only `\n` treated as a line terminator) | `comment[0]`, random input with other whitespace, long input |

The case-folding plant first survived: a non-ASCII letter at a word's start can't follow `\b`,
so it only matters after the first letter. Pieces such as `DEFİNT`, `LOCK` (Kelvin sign) and
`ON TİMER` were added; it is caught since.

While writing the matcher, the long random input caught a real bug of the string memo: a
recorded "last doubled quote" lying before the position it is read at was taken over (strings of
length 0). A reader now keeps its own doubled quote then (as SQL's `quotedEnd` does).

## Growth

`check-language`'s growth search: 0 of 567 inputs grow faster than 8x. Repeat units probed by
hand (best of 3, ms, ours from the built package; mixed openers: string after comment, comment
inside string, doubled quotes before a stop character, unclosed strings on every line):

| Unit        | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| ----------- | --------------------- | ---------------------- |
| `"a !b"`    | 0.5 / 0.4 / 2.2       | 0.1 / 0.1 / 0.5        |
| `"a""@`     | 2.7 / 3.4 / 17.3      | 2.9 / 3.1 / 23.9       |
| `"!\n"`     | 1.0 / 5.5 / 25.7      | 0.9 / 5.6 / 28.9       |
| `!"a""@\n"` | 1.5 / 8.4 / 40.8      | 1.3 / 10.1 / 46.3      |
| `""""\n!"`  | 4.6 / 4.3 / 28.4      | 1.8 / 4.1 / 28.2       |
| `"@`        | 0.5 / 2.0 / 8.2       | 0.1 / 0.4 / 1.7        |
| `ON COM`    | 0.9 / 3.5 / 14.6      | 0.1 / 0.5 / 2.0        |
| `ANDY `     | 1.6 / 2.9 / 11.7      | 0.1 / 0.5 / 2.0        |
| `" x`       | 1.0 / 3.2 / 15.6      | 0.6 / 2.4 / 13.9       |

No unit is superlinear for either. Prism has no quadratic cascade here: only `string` is greedy,
the comment before it is not, and a string that swallows a comment leaves a rest on which the
comment is found again from that rest's start (linear). The string memo isn't needed for
linearity in any input found (disabling it changes nothing in the growth search or the probes);
it is kept for scans repeated in rematches, and records only two neighbouring positions in every
32 (a scan steps 1 or 2, so it can't pass both): recording every position made one 256k-character
string cost 18 ms instead of 2 ms. Three of these units are `growth` cases in
`test/parity/basic.test.ts`.

On one-line inputs with nothing to match (`"@`, `ON COM`, `ANDY `) Prism's native regex scans
are faster per character than our loops (each of the seven matchers walks the text), up to ~7x
at 256k, linear for both.

## Speed

From `check-language` (285 corpus files, 171,780 characters):
`warmMs {"ours":11,"prism":7.5}`, ratio 1.46; cold 47.1 ms against 42.5 ms (an earlier run:
10 against 7.5, ratio 1.34).

## For a reviewer

- The corpus is RosettaCode's 274 BASIC solutions, Prism's 7 fixtures and 4 local VBScript
  files (`.vbs`, the only BASIC-like files on this machine; no `.bas`). `test/corpus/github.json`
  has no BASIC files.
- `wordsDollar` spells optional groups out as separate alternatives (`call absolute`, `call`),
  which is the regex's own backtracking order; `KEYWORDS` is written out by hand from the regex.
