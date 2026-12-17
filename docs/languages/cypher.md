# Cypher

`src/languages/cypher.ts`, from `prism-cypher.js` as Obsidian loads it: no other component
changes it, no hook, no other language inside it. The effective grammar
(`scripts/dump-grammar.ts cypher 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment`, `string` (greedy), `class-name` (greedy, lookbehind), `relationship` (greedy,
lookbehind, alias `property`), `identifier` (greedy), `variable`, `keyword`, `function`,
`boolean`, `number`, `operator`, `punctuation`. No inside grammars. No shared file changed apart
from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`\/\/.*`) isn't greedy: a string or identifier swallows a comment it overlaps
  (`"// no"` is a string), and the rematch runs the comment pattern again on the rest.
- **`string`** (`"(?:[^"\\\r\n]|\\.)*"|'…'`): the body takes U+2028 and U+2029 (only `\r` and
  `\n` are excluded), but a backslash before any line terminator (U+2028 included) fails the
  string. Deterministic: the first unescaped quote of the same kind closes.
- **`class-name`** (``(:\s*)(?:\w+|`…`)(?=\s*[{):])``): every `\s*` takes all spaces and `\w+`
  can't give back usefully, so one choice per `:`. `:Person:Admin` makes `Person` a class name
  (the lookahead accepts `:`), the last label only before `{`, `)` or `:`. U+00A0 counts as a
  space on both sides.
- **`relationship`** (``(-\[\s*(?:\w+\s*|`…`\s*)?:\s*|\|\s*:\s*)(?:\w+|`…`)``): a variable before
  the `:` must be followed by spaces and `:` only (`-[a b:C]` is none); `|:X` and `| : X` are
  relationships anywhere (`[x IN l | :Y]` too), a plain `|X` isn't.
- **Backtick identifiers** (`` `(?:[^`\\\r\n])*` ``): no escapes at all, a backslash fails them
  (`` `a\b` `` is no identifier); U+2028 is allowed inside.
- **`keyword`** (`\b(?:…|ORDER(?=\s+BY)|…)\b`, `i`): with `\b` on both sides a match is a whole
  word, so the alternatives' order doesn't matter (`AS` before `ASC`). `ORDER` needs one space
  or more and `by` in any case with no `\b` after it (`ORDER BYE` holds, `ORDER` alone and
  `ORDERBY` don't). `/i` without `u` folds ASCII letters only.
- **`function`** (`\b\w+\b(?=\s*\()`): any whole word before `(`, keywords included where the
  keyword pattern didn't take them first (`count (`, `exists(` is a keyword: keywords come
  first).
- **`number`** (`\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`): the closing `\b`
  makes the regex back off the exponent, then the fraction: `1.5x` and `1.5e5x` are `1`,
  `1e5x` and `0x1g` none, `0X1` none (lowercase `x` only), `1.` is `1`, `.5` is `5`, `3e+` is
  `3`.
- **`operator`**: `<--?` before `<>` and `[<>]=?` (`<-->` is `<--` then `>`), `--?>?` takes
  `-->`, `..` and `...` are operators, a single `.` punctuation.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`):

| Bug                                                                 | Caught by                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `number` without the back-off to the digits (`1.5x`) (backtracking) | `number[0]`, random input (all three), real files                        |
| `class-name`'s `:` searched from `from - 1` (lookbehind edge)       | `class-name[0]`, long random input, random input with other whitespace   |
| `relationship`'s `-[` searched from `from - 1` (lookbehind edge)    | `relationship[0]`, long random input, random input with other whitespace |
| a backslash in a string escapes a line terminator (escape rule)     | `string[0]`, random input (all three)                                    |
| strings stop at U+2028 / U+2029 too (line terminator)               | `string[0]`, random input (all three)                                    |
| `ORDER`'s `by` case-sensitive (case folding)                        | `keyword[0]`, random input (all three), real files                       |
| one memo for both quote kinds                                       | long random input                                                        |
| `class-name`'s lookahead without `:`                                | `class-name[0]`, random input (all three), real files                    |
| backtick identifiers accept a backslash                             | `identifier[0]`, `relationship[0]`, random input (all three)             |
| string scans without their memo                                     | the `"\` and `'\` growth cases (time out the 4x ratio)                   |

A review's plants, also each alone:

| Bug                                                          | Caught by                                                                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `ORDER`'s lookahead checks only the `b` of `by` (`ORDER Bx`) | `keyword[0]`, random input (all three) — pieces `ORDER Bx`, `order bar`, `ORDER B`, `ORDER`LF`b`, `b`, `B` (it survived before them) |
| exponent sign `-` only                                       | the suite                                                                                                                            |
| backtick body stops at U+2028 / U+2029                       | the suite                                                                                                                            |
| `class-name`'s `\s*` only ASCII space, tab, LF               | the suite                                                                                                                            |
| hex accepts `0X`                                             | the suite                                                                                                                            |
| after a failed quote the next search starts at `s + 2`       | the suite                                                                                                                            |
| `relationship`'s `\|` needs `:` right after it               | the suite                                                                                                                            |
| `function` without its leading `\b`                          | the suite                                                                                                                            |
| comment `.*` ends only at LF / CR                            | the suite                                                                                                                            |

Survivors, equivalent:

- `ORDER`'s `\s+` accepting no space. The keyword is a whole word run, so the character after
  it is no word character and can't be the `b` of `by`.
- `number` trying the fraction-only end before the fraction+exponent end. When a valid exponent
  follows the fraction, the character after the fraction is `e`/`E`, a word character, so the
  fraction-only end fails the closing `\b` whichever order they are tried in.

## Growth

`check-language`'s growth search: 0 of 625 inputs grow faster than 8x on a quiet run. On a busy
machine (other sessions' jobs) single inputs at ~10 ms come out above 8x, a different one each
run: ``|: ON:`T x` {`` at 11.6x and `"'"-[:` at 11.3x. By hand both are linear (best of 3, ms, 4k
/ 16k / 64k / 256k characters): ``|: ON:`T x` {`` ours 2.5 / 2.1 / 10.2 / 39.4, Prism 1.8 / 1.1 /
7.2 / 48.8; `"'"-[:` ours 4.0 / 15.9 / 16.0 / 52.2, Prism 9.0 / 1.8 / 20.5 / 50.6.

With the review's `ORDER`/`b` pieces the search has 631 inputs (the random pairs and triples
change). On a busy run it flagged 11: ``"`"`` is the rematch cascade below (Prism 19.5x too); the
other ten were 5 to 12 ms, and by hand (best of 5, ms, ours, 4k / 16k / 64k / 256k) all are linear,
e.g. ` ``\ ` 6.1 / 3.0 / 14.1 / 65.2, `"s"ANDIS` 0.8 / 1.6 / 6.8 / 33.2, `^<=1.` 0.6 / 2.1 /
17.5 / 94.1, ``:Person-[`r`: T]`` 2.0 / 7.5 / 11.7 / 66.7. The next run flagged 9 others (`(`, `%`, `1.`, `` :`T` ``, …: ``"`"`` again the only real
one); by hand `(` 0.3 / 1.2 / 8.5 / 48.5, `1.` 0.5 / 1.1 / 4.5 / 34.4, `` :`T` `` 1.9 / 1.3 / 6.5 / 38.1.

Repeat units probed by hand, mixing openers (string quotes of both kinds, backticks, comments,
`:`, `-[`, `|`), best of 3, ms, built package, 4k / 16k characters:

| Unit          | Ours 4k / 16k | Prism 4k / 16k |
| ------------- | ------------- | -------------- |
| `"\`          | 2.8 / 4.9     | 4.9 / 80.6     |
| `'\`          | 1.1 / 4.4     | 5.1 / 88.4     |
| `//`LF`` ` `` | 0.4 / 1.7     | 2.2 / 32.2     |
| `` `" ``      | 83.0 / 1622.7 | 55.0 / 1231.0  |
| `` "` ``      | 87.5 / 1617.5 | 55.1 / 1210.4  |
| `` `'" ``     | 44.0 / 1013.5 | 25.1 / 510.7   |
| ``"`'``       | 45.5 / 857.4  | 28.9 / 433.0   |
| `` `": ``     | 38.4 / 719.0  | 30.0 / 530.0   |
| ``:`"`)``     | 43.7 / 748.3  | 28.6 / 468.3   |

The first three are `growth` cases in `test/parity/cypher.test.ts` (ours linear, Prism 16x to
17x): an escape chain (`"\"\"\…`) has every later quote start a string that scans to the end of
the line again (the string scans are memoized on the whole text, one memo per quote kind; the
backtick scan has its own), and an identifier swallowing a comment reruns the comment pattern
on the rest (line ends by lookup).

The other six are **Prism's own rematch cascade**, quadratic in both: a string ``"`"`` takes the
backtick an identifier needs; the identifier `` `"` `` then swallows the string, the rematch
finds a string from the swallowed one's rest that reaches into the next unit, which swallows the
next identifier, and so on to the end of the text. The engine runs Prism's algorithm step for
step, so it is as quadratic; the tokens are Prism's (`CASCADES` in the test file, checked at 300
repetitions). Ours is 1.3x to 2x Prism's time on them. The six are examples, not the whole
set: the cascade applies to any unit holding both a quote and a backtick (a review's exhaustive
probe of three-symbol units found 118, all quadratic in both, e.g. ``"`$``: ours 40.1 / 820.3,
Prism 27.1 / 530.8; ``'`1``: ours 39.0 / 757.0, Prism 30.4 / 550.6). About 23 other units mixing the openers
(`"'`, `"//"` and a line break, a colon, `-[` or `|:` before a backtick, `-[a:"`, `"|:a"`,
`$a"`, spaces after `-[`, `|`, `ORDER`, …) are linear in both.

## Speed

`check-language` (161 files, 755,580 characters):
`{"coldMs":{"ours":112.7,"prism":89},"warmMs":{"ours":53,"prism":43.2},"warmRatio":1.23}`

## For a reviewer

- No Cypher on this machine and none on RosettaCode: the corpus is GitHub's 150 files
  (`test/corpus/github.json`) and Prism's fixtures. `test/corpus/cypher.txt` only says so.
- The rematch cascade (`` `" `` repeated) is 1.3x to 2x slower than Prism in absolute terms
  (both quadratic); not profiled further.
- `keyword` and `boolean` lowercase each word run up to the longest keyword's length to look it
  up in a set; a word longer than that is skipped without it.
