# BASIC

`src/languages/basic.ts`, from `prism-basic.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (inside: `keyword`), `string` (greedy), `number`,
`keyword`, `function`, `operator`, `punctuation`. VB.NET (`prism-vbnet.js`) extends this
grammar: the module exports the grammar, every matcher, `wordsDollar` (the `\b(?:…)(?:\$|\b)`
builder with ASCII-only case folding), `stringEnd` (not memoized: see "Growth"),
`lower`/`startsWithI` and the keyword and function lists (`KEYWORDS`, `FUNCTIONS`, lower case,
optional groups spelled out) for it.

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
  `"a"` (the rest, `"b@`, is no string). A single quote after a doubled one closes as usual:
  `""""` is one string (a doubled quote inside). Without a doubled quote there is no string from
  that quote.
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

`stringEnd` had a memo (a closing quote or the last doubled quote, recorded per position). A
review showed the whole suite read it once, so a planted bug in its read paths (a recorded last
doubled quote equal to the reader's position ignored) survived. No input needs it (see
"Growth"), so it was removed rather than tested: there is no memo left to plant bugs in.

Planted in review (all caught, besides the memo plant above): an exponent sign without digits
kept (`1e+` one number), `wordsDollar` without fallback to a later alternative (`COM` before
`COMMON`, `CALL` after `CALL ABSOLUTE`), `>>` as one operator, a digit after `_` or another
digit starting a number, the string class without `'`, `REM_` as a comment, `1AND` with the
operator `AND`.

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

**Quadratic in Prism**: `x"!"` and `e1"!"` repeated on one line (found in review; the growth
search, 0 of 567, didn't surface them). Each string `"!"` swallows the comment `!"x"!"…` that
runs to the end of the line; the rematch finds the comment again on the rest after the string,
and Prism's `.+` runs to the line's end every time. Ours finds the end with `nextLineEnd`
(indexed), so it is linear. Best of 3, ms, a busy machine (the other rows above ran ~2x faster;
Prism at 256k measured once):

| Unit    | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| ------- | --------------------- | ---------------------- |
| `x"!"`  | 15.2 / 17.8 / 89.0    | 36.0 / 474.3 / 8,895   |
| `e1"!"` | 5.9 / 17.6 / 85.2     | 25.9 / 386.1 / 6,891   |

The reviewer's quieter run, best of 5: `x"!"` 16k 3.9/15.8, 64k 10.0/229.6 (ours/Prism), ours
51.7 at 256k; `e1"!"` 16k 2.2/12.2, 64k 9.6/180.3, ours 47.7 at 256k. Planting a plain loop to
the line's end in place of `nextLineEnd` makes both growth cases fail (15.6x and 16.1x per 4x).

The other units are linear for both. The reviewer also measured 34 further units against Prism at
4k/16k/64k (quote runs, `"\n!`, `"\r!`, `"` + U+2028, `"a""@`, `REM "`, `FOREM "`, `!REM"`,
`ON COM`, `CALL ABSOLUTEX `, `1e+`, `.5.`, `ANDY `, long doubled-quote strings with stop
characters): all linear for ours up to 256k. BASIC has a single greedy pattern, so there are no
cascades of mixed greedy openers.

**No string memo.** No position is scanned by `stringEnd` more than twice: a failed scan passes
no quote (the next opener lies past where it stopped), and a string that closes on the first half
of its last doubled quote leaves only the rest after that quote, which holds no quote, to be
scanned once more from the second half. A string can't contain a line terminator, so one that
starts inside a comment ends inside it too, and the next greedy search starts after the comment.
The memo the first version had was read once in the whole suite; removing it changed none of the
growth cases. Five of these units are `growth` cases in `test/parity/basic.test.ts`.

On one-line inputs with nothing to match (`"@`, `ON COM`, `ANDY `) Prism's native regex scans
are faster per character than our loops (each of the seven matchers walks the text), up to ~7x
at 256k, linear for both.

## Speed

From `check-language` (285 corpus files, 171,780 characters):
`warmMs {"ours":9.9,"prism":7}`, ratio 1.4; cold 32.6 ms against 23.8 ms (after removing the
string memo; before: 11 against 7.5, ratio 1.46, and 10 against 7.5, ratio 1.34).

## For a reviewer

- The corpus is RosettaCode's 274 BASIC solutions, Prism's 7 fixtures and 4 local VBScript
  files (`.vbs`, the only BASIC-like files on this machine; no `.bas`). `test/corpus/github.json`
  has no BASIC files.
- `wordsDollar` spells optional groups out as separate alternatives (`call absolute`, `call`),
  which is the regex's own backtracking order; `KEYWORDS` is written out by hand from the regex.
