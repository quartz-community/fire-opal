# Visual Basic

`src/languages/visual-basic.ts`, from `prism-visual-basic.js` (Prism id `visual-basic`, aliases
`vb` and `vba`; no other component changes it, no hook). Token types in Obsidian's order:
`comment` (inside: `keyword` `^REM`), `directive` (greedy, alias `property`), `string` (greedy),
`date` (alias `number`), `number`, `boolean`, `keyword`, `operator`, `punctuation`. Every pattern
but `operator` and `punctuation` has the `i` flag without `u`: ASCII case folding only.

## Prism quirks reproduced

- **`REM` has no `\b` before it**: `xREM y` is `x` then a comment `REM y`; `REMx` and `REM1`
  are no comment (`\b` after it), `REM_` neither (`_` is a word character). The comment's inner
  `keyword` is `^REM`, so only a comment that starts with `REM` (any case) has one.
- **Comments run on over a `_` right before a line break** (`_\r\n` whole, `_\r`, `_\n`), with
  no `\b` or blanks: `' a _\n b` is one comment, `' _ \n` ends at the line break. U+2028 and
  U+2029 are comment characters (`[^\r\n_]`), so they never end a comment.
- **Directives continue only after `\b_`, blanks and `\r`/`\n`**: `#If a _\n b` is one
  directive, `#If a_\n` ends at the line break (no `\b` before `_`), `#If _ x` keeps `_` as an
  ordinary character. `.` stops at all four line terminators. The name has no `\b` after it:
  `#Ifx`, `#Elsewhere` are directives; `#Else` at the end of a line or the text is none (the body
  needs one character).
- **Strings**: any of `"`, `“`, `”` opens, closes and doubles (`“a“”b”` is one string, `"mixed”`
  too); line breaks are string characters. Without a closing quote, the regex gives back the last
  doubled quote and closes on its first half (`"""x` is `""`; its second half is
  not a `C`), and with no doubled quote either, no string starts at
  that quote nor at any later one. `$` is taken only when right before the quote (and at or
  after the search start).
- **Dates** run from a `#` to the next `#` (nothing in a date can be a `#`), and the regex's
  backtracking only decides whether what lies between is a date: blanks, one of the three forms
  (`m/d/y` or `m-d-y` with the same separator twice and an optional time, `4 PM`, `4:5[:6][ AM]`),
  blanks. The time after a date is `\d+[ \t]*(?:AM|PM)` or the `h:m` form; `#1/2/3 4#` is none.
  `#4:5::6#`, `#1-2/3#` are none either.
- **Numbers**: `\b` only before the digit alternative (`x.5` has the number `.5`, `x1` none);
  hex/octal `&H…`/`&O…` take `D` and `F` as digits before the suffix (`&HFFL`: `FF`, then `L`);
  `2U` is `2` (the `U` is given back when no `I`/`L`/`S` follows), `2Ux` too.
- **Keywords and booleans** are letters only between `\b`s, so a match is a whole `\w` run equal
  to a keyword (ASCII case-insensitive): `Andx` is nothing, `short`/`SHORT` both keywords.
- `operator` includes `#`, `@`, `$`, `!`, `%`, and a `_` after a non-word character followed by
  blanks and `\r`/`\n` (the line continuation).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`), all caught:

| Bug                                                                     | Caught by                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------- |
| unclosed string closes on the second half of its last `""` (backtrack)  | `string[0]`, random input (all kinds)             |
| `$` taken before the search start (lookbehind edge)                     | `string[0]`                                       |
| directive's `.` takes U+2028 (line-terminator rule)                     | `directive[0]`, random input (all kinds)          |
| string suffix `C?` upper case only (case folding)                       | `string[0]`, random input (all kinds), real files |
| comment continuation `_\r\n` takes only the `\r`                        | `comment[0]`, random input (all kinds)            |
| date: no `\d+ AM` time after a date (backtracking between alternatives) | `date[0]`, random input (all kinds)               |
| directive continuation without its `\b` (boundary edge)                 | `directive[0]`, random input (all kinds)          |
| operator `_` without its `\b`                                           | `operator[0]`, random input (all kinds)           |
| time: `:` taken without its seconds' digits                             | `date[0]`, random input (all kinds)               |

## Growth

`check-language`'s growth search: 0 of 626 inputs grow faster than 8x. A first run (before the
scans jumped between line breaks and quotes) flagged a dozen units at 8x to 13x, all at 5 to
9 ms for 16k characters; at 16k / 64k / 256k by hand they were linear (ms, best of 3):

| Unit             | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| ---------------- | --------------------- | ---------------------- |
| `#4:5#1e+5##`    | 3.8 / 4.9 / 35.0      | 2.1 / 4.2 / 22.7       |
| `-`              | 1.0 / 6.5 / 56.8      | 1.1 / 8.1 / 53.4       |
| `,`              | 1.1 / 6.1 / 39.9      | 1.3 / 8.9 / 55.0       |
| `$’ c#4:#`       | 0.6 / 1.9 / 8.5       | 0.1 / 0.1 / 0.5        |
| `#1/2/3\t12:30#` | 1.4 / 2.3 / 9.8       | 0.5 / 0.7 / 3.3        |

Rematch cascades probed by hand at 4k / 16k / 64k (string openers followed by comment openers,
directives followed by strings, unclosed strings before comments, curly and straight quotes
mixed, dates around strings: `"'`, `'"`, `"' _\n`, `#If "`, `"#If `, `#If '"`, `"“`, `“'”`,
`#4:5 "#`, `""'`, `"x" '"\n`, `REM "`, `$"'`, `#Else '"\n"`, `'"\n#If "\n`, `"\n'`): all linear
for both, Prism included. A string swallowing a comment that runs to the end of the text causes
one rematch, after which the outer greedy loop skips the new comment token, so no cascade forms.

The comment, directive and string scans are memoized anyway (`vb-comment`, `vb-directive` on the
text a fragment belongs to, `vb-string`), and step from line break to line break (`nextOccurrence`
of `\r` and `\n`; `nextLineEnd` for directives) and from quote to quote. The first version
stepped character by character and recorded every position of a long scan in its memo: a comment
spanning a 256k-character line took 36 ms (Prism 0.5 ms); now 8.5 ms. Without the memos the
growth cases below stay linear (checked by disabling them), so they are insurance against
cascades nobody found. `growth()` in `visual-basic.test.ts` covers: strings swallowing comments
continued over every line, directives continued over every line, strings swallowing continued
directives, doubled quotes without a closing one, curly after straight quotes, CRLF-continued
comments.

Linear but slower than Prism: one-line inputs of a single huge token (`$’ c#4:#`, `"“`, a
continued comment): the engine and the index tables against one native regex run, a few ms at
256k.

## Speed

From `check-language` (265 corpus files, 1,738,993 characters): warm 76 ms against Prism's 40 ms,
ratio 1.9; cold 122 ms against 69.6 ms. The first version was at 2.24: the number
matcher now skips whole words (a digit inside a word can't start a number), the keyword and
boolean matchers compare in place by first letter and length instead of building a lower-case
string per word, the operator matcher uses a table, and the comment matcher looks at
`'`, `‘`, `’`, `r`/`R` only.

## For a reviewer

- `date` scans from a `#` only over characters a date can contain (digits, blanks, `:`, `/`, `-`,
  `a`, `p`, `m`), so a failed `#` costs up to its next `#` or the first other character.
- `string` returns no match as soon as the first quote from `from` has none: a later quote
  would close or double inside that string's scan.
- `clamp` maps a scan memoized on the whole text back to the fragment: these scans stop only at
  what they read, so a scan running past the fragment ends at the fragment's end.
- Corpus: RosettaCode's Visual Basic (133 files), 121 GitHub files from `github.json`, Prism's
  fixtures, and 3 local VBScript files (Apache's `printenv.vbs`, two small game scripts).
