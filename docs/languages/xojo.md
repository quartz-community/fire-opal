# Xojo

`src/languages/xojo.ts`, from `prism-xojo.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (greedy), `string` (greedy), `number` (two patterns),
`directive` (alias `property`), `keyword`, `operator`, `punctuation`. The first `number` pattern
is BASIC's regex character for character, so it reuses `number` from `basic.ts` (with `lower` and
`startsWithI`); nothing in `basic.ts` changed.

## Prism quirks reproduced

- **`Rem` has no `\b` before it.** `(?:'|\/\/|Rem\b).+` finds `rem a` inside `xrem a`: the
  comment starts mid-word. `Rem` needs a `\b` after it (`remark` is no comment, `Rem.` is), and
  every opener needs at least one character of the line after it: `'`, `//` or `Rem` at the end
  of a line or of the text is no comment (`'` then stays text, `//` two operators, `Rem` a word).
  `.` stops at `\n`, `\r`, U+2028 and U+2029.
- **Strings take anything but a single `"`**, line breaks included: `"(?:""|[^"])*"`. Without a
  single closing quote, the regex gives iterations back down to the last doubled quote and closes
  on its first half (`"a""` is the string `"a"`, then `"`); without a doubled quote there is no
  string from that quote, nor from any later one (there is no quote after it).
- **Keywords and word operators are whole words.** Every alternative is made of word characters
  and ends at `\b`, so at a word's start only the alternative equal to the whole word can match:
  a word (a run of ASCII `\w`) is a keyword when it is one of the list, optional groups spelled
  out (`As`/`Assigns`, `Int`, `Int8` … `Interface`, `UInt…`, `Var`/`Variant`, …). `Int128` and
  `CurrentMethodNameX` are no keywords.
- **`/i` without `u` folds only ASCII letters.** Inside a word a non-ASCII letter ends the word
  (`\w` is ASCII), so keywords never see one; where it shows is `directive` (`#ıf`, `#Elſe` are
  no directives) and `&[bchou][a-z\d]+` (`&hFK` with a Kelvin sign is `&hF`).
- **`number`**: `\B\.\d+` needs no word character before the `.` (`a.5` has the number `5`);
  `1.` is a number; the exponent backs off whole (`1e`, `1e+`); `&h`, `&x1` and `&h_` are no
  numbers (a letter of `bchou` and at least one letter or digit).
- **`directive`** tries `Else` before `ElseIf`: `#ElseIf` is a directive only because `Else`
  fails its `\b`; `#Elsex`, `#If_` and `#Pragma1` are no directives, `#End` neither.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                          | Caught by                                                          |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| a string without a closing quote doesn't fall back to its last doubled quote (backtracking)  | `string[0]`, random input (all three kinds)                        |
| the comment's first character may be `\r` or U+2028 (only `\n` treated as a line terminator) | `comment[0]`, random input (all three kinds)                       |
| `\"` treated as an escaped quote in strings (an escape rule Xojo doesn't have)               | `string[0]`, random input (all three kinds), real files            |
| `Rem` without its `\b` after it (`remark` a comment; the boundary edge)                      | `comment[0]`, random input (all three kinds), real files           |
| the comment search skips one position at each chunk boundary (its memoized scan)             | `comment[0]`, random input (all three kinds), real files           |
| `[a-z\d]` in `&h…` folded as with `u` (Kelvin sign, long s)                                  | `number[1]`, random input (all three kinds)                        |
| directives compared with `toUpperCase` (`#ıf`, `#Elſe`: case folding beyond ASCII)           | `directive[0]`, random input (all three kinds)                     |
| keywords compared with `toLowerCase` / `toUpperCase` folding                                 | survives: equivalent (a non-ASCII letter ends the word, see above) |

The two folding plants that are caught first survived too: the pieces had no non-ASCII letter
after `#` or `&h`. `#ıf`, `#Elſe`, `#ENDıF`, `&hFK` (Kelvin sign), `&hſ` and `&b1ſ` were added.

## Growth

`scripts/growth.ts xojo`: no input grows faster than 8x (its one report, `.5E2Not` at 5 ms, was
timer noise: 6.1, 6.8 and 33.6 ms at 16k, 64k and 256k characters, Prism 4.9, 4.6, 46.7 ms).

Rematch cascades probed by hand (unclosed strings, doubled quotes, string openers followed by
comment openers of each kind, an unclosed construct followed by another, at 4k to 1M
characters) are all linear here. Three are quadratic in Prism, as in BASIC: on one line, each
string swallows the comment that starts inside it, and the comment found again after the string
runs to the line's end, which is the text's end (`.+`), on every rest. At 64k characters:

| Unit (repeated) | Ours   | Prism  |
| --------------- | ------ | ------ |
| `a"b'c"d`       | 13 ms  | 181 ms |
| `x"//y"`        | 6.3 ms | 281 ms |
| `r"'r"`         | 19 ms  | 308 ms |

Ours finds the line's end by lookup (`nextLineEnd`). These three, and `r` repeated, are in
`test/parity/xojo.test.ts` (`growth`).

The comment search has no lookbehind or anchor, so the first comment at or after a position
doesn't depend on where the search began: it is memoized (`memoized`) at 32-character chunk
boundaries. A first version memoized per candidate (`'`, `//`, `r`, `R`, found by
`nextOccurrence`): linear, but `r` repeated recorded every position (1M characters: 337 ms,
Prism 7 ms); with chunks, 23 ms.

The string scan is not memoized: a failed scan passes no quote (there is none after it), and a
match closing on a doubled quote's first half leaves only a rest without quotes, so no position
is scanned more than twice. Probes of doubled quotes in and around comments (`'"""\n`,
`'""\n`, `""'"\n`, `x"'a""\n`) grow linearly, as in Prism.

## Speed

`scripts/check-language.ts xojo` (173 files, 1.65M characters): warm 60.3 ms against Prism's
40 ms (1.51x), cold 116.9 ms against 63.7 ms. Before the word matchers looked words up without
building a string, warm was 2.43x.

The engine's own loop (`matchGrammar`) takes the largest share; of the matchers, `keyword` and
`operator` (every word, twice) do. Both look a word up by its first letter and length, without
building a string.
