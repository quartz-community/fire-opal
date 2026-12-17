# Eiffel

`src/languages/eiffel.ts`, from `prism-eiffel.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment`, `string` (aligned verbatim `"[ ]"`, non-aligned
verbatim `"{ }"`, single-line; all three greedy), `char`, `keyword`, `boolean`, `class-name`,
`number` (hex/octal/binary, then decimal), `punctuation`, `operator`. No pattern has an `inside`
grammar.

## Prism quirks reproduced

- **Verbatim strings' delimiter is everything between the quote and the first `[` (`{`)**:
  `"([^[]*)\[` can only stop at the first `[` after the quote, so the delimiter may span lines,
  contain quotes, `]` and `}`, and a quote with no `[` anywhere after it starts no verbatim
  string (nor does any later quote). The lazy body ends at the first `]` + delimiter + `"`
  (one search for that string). `"{]}"` is a non-aligned verbatim string, `"[}]"` an aligned one.
- **Single-line strings**: each position has at most one way on (`%` + spaces + `\n` + spaces +
  `%` needs a space after the `%`, `%\S` a non-space, the plain class no `%`), and no way passes a
  lone `"` (`%"` is an escape), so there is no backtracking: the string ends where the loop
  stops, if a `"` is there. Line continuation `%` … `\n` … `%`: the spaces before the `\n` must
  not include a `\n` (`(?!\n)\s`), so `\r`, U+2028, U+00A0, `\v` are allowed there; the `\n`
  itself is required (`%\r%` breaks the string; `%\r\n%` continues it). U+2028 / U+2029 are
  ordinary string characters (only `\r` and `\n` end one).
- **Chars**: `'%''` is a char (`%'` is an escape), `''` and `'''` are nothing (at least one
  character inside, and a `'` is never one);
  `%` before a line terminator (`.` excludes `\n`, `\r`, U+2028, U+2029) stops the char.
- **Keywords and booleans are case-insensitive** (ASCII folding only: `i` without `u`): `DO`,
  `RESULT`, `TRUE` are keywords/booleans, so are `End` and `VOID`. All of them are whole `\w`
  words, so an upper-case keyword (`CURRENT`) is a keyword, not a `class-name`. `ſome` and
  Kelvin-sign words are no keywords (not `\w`).
- **Class names are whole upper-case words**: `STRING_8` is one, `Ab` and `_A` aren't (`\b` at
  both ends; a shorter run is followed by a word character).
- **Hex/octal/binary** (`0x`, `0c`, `0b`, any case) take hex digits whatever the base (`0b1f`),
  and must be whole words ending in a hex digit (`0x1_` is none: then the decimal pattern sees
  nothing either, as `1_` lacks its `\b`).
- **Decimal numbers**: the integer part needs `\b` before it (`a1.5` is `.5`); the exponent group
  is optional and backtracks away (`1.5e` → `1.`, since `1.5` needs a `\b` before the `e`);
  `1.e5` and even `.e5` are numbers (the group's digits are optional). A `.` not followed by a fraction falls back to the second alternative, `1.` (with the
  dot, `\.?`). `1_.5` is `.5` only.
- **Punctuation before operators**: `<<`, `>>`, `->`, `:=`, `(|`, `|)` are punctuation, `.` is
  punctuation only before a word character (else an operator `..` or nothing); `|..|` and `..`
  are operators, `/~`, `//`, `/=` are two-character operators.

## Planted bugs (recipe step 5)

Each planted alone into a saved copy (restored with `cp`), the parity suite run:

| Bug                                                                       | Caught by                                                |
| ------------------------------------------------------------------------- | -------------------------------------------------------- |
| backtracking: no fallback to `\b\d…\b\.?` after a failed fraction (`1.x`) | `number[1]`, random input (all three kinds), real files  |
| `\b` before a decimal's integer part dropped (`a1.5` → `1.5`)             | `number[1]`, random input (all three kinds), real files  |
| escape rule: `%` + space taken as an escape in a line string (`"a% "`)    | `string[2]`, random input (all three kinds)              |
| line terminator: `%` + U+2028 taken as a `%.` escape in a char            | `char[0]`, random input (all three kinds)                |
| case folding: only lower-case `0x`/`0c`/`0b` prefixes                     | `number[0]`, random input (all three kinds)              |
| long delimiter: the rest after the head compared one character short      | random input (all three kinds)                           |
| long delimiter: the closing `"` not checked                               | `string[0]`, random input (all three kinds)              |
| long delimiter: fit check off by one (`>` → `>=`)                         | `string[0]`, `string[1]`, random input (all three kinds) |
| the original cached needle per long delimiter                             | the 256 MB heap test (out of memory)                     |

Equivalent plants that survive: the head one character shorter, and 32-character delimiters
taken by the head path instead of the whole needle (both find the same first match, only with
more candidates); a char's `%` as the text's last character continuing the loop (no closing `'`
can follow either way, and the next `indexOf` finds nothing). `LONG_VERBATIM` in the pieces has
delimiters of 32, 33 and 40 characters, closers that differ right after the head or in the last
character, and closers without their `"` or cut off by the end of the text.

## Growth

`check-language`'s growth search: 0 of 670 inputs grow faster than 8x. A first run flagged
seven inputs built on `"--[ a ]-"` (a line string whose `--` starts a comment, on one line):

| Unit              | Ours before 16k / 64k / 256k (ms) | Ours after 16k / 64k / 256k (ms) | Prism 16k (ms) |
| ----------------- | --------------------------------- | -------------------------------- | -------------- |
| `"--[ a ]-"`      | 39.3 / 419 / 7,415                | 14.5 / 6.4 / 26.8                | 24,226–28,872  |
| `print"--[ a ]-"` | (flagged at 14.7x)                | 4.3 / 5.5 / 22.3                 | 11,591         |
| `"--[ a ]--" `    | (flagged at 15.0x)                | 5.6 / 4.8 / 20.8                 | 30             |

This is Prism's own rematch cascade: the comment runs from the first `--` to the line's end, the
line string swallows it, and the rest of the line is a new fragment where the comment is found
again, once per string. Prism's `.*` rescans the line each time (quadratic; 24 s for 16k
characters). Our `comment` found its line end with a forward scan too; it now looks it up
(`nextLineEnd`, on the text the fragment belongs to), and the cascade is linear.
`test/parity/eiffel.test.ts` has the first two as `growth()` cases.

Prism is quadratic on many more inputs that are linear here: any quote without a later `[`
(`[^[]*` runs to the next `[` or the end for every quote): `"`, `"a`, `"%`, `]"`, `'"`, `"{`
repeated cost Prism 140–1,070 ms at 16k characters, ours 1.5–10 ms (and 50–110 ms at 256k).
Ours: verbatim strings remember, per position, the first quote at or after it that starts one
(`eiffel-verbatim-[` / `-{` memos), and stop at once when no opener follows; a delimiter's
closing string is found by `nextOccurrence` (cached per needle); a line string's loop is
memoized (one step per `%`, `eiffel-string-line`) as is the search for the next quote that
starts one (`eiffel-string-next`).

Probed by hand at 16k / 64k / 256k (all linear for ours): `"{--`, `"%--`, `"--{ a }-"`,
`"x--[ a ]x"`, `'--"`, `"--"[`, `"[--"{--`, `"%\n--"`, `"["--"`, `"{"--`, `"--'a'`,
`--"[]"`, `"--[ a ]-"\n`, `"--["--{`, `"--%"`, `"--" "%`, `"--x[a]x"`, `"%"--[ a ]-"`,
`"[`, `"[\n]""`, `"[x]""{x}""`, `"%"""[`.

### Many quotes before one far `[`

Each quote's delimiter runs to the `[`. Measured (one process, ms / RSS; before: out of memory
from n = 128k on):

| Input (n = 256k)                          | Before            | After                         | Prism (n = 16k) |
| ----------------------------------------- | ----------------- | ----------------------------- | --------------- |
| `"`×n + `[` + `x`×n                       | out of memory     | 420 / 200 MB                  | 3,639           |
| `"a`×(n/2) + `[` + `x`×n                  | out of memory     | 290 / 180 MB                  |                 |
| `"{`×(n/2) + `[` + `x`×n                  | out of memory     | 500 / 190 MB                  |                 |
| `"`×n + `[` + `]x`×n                      | (memory as above) | 1,050                         |                 |
| `"`×n + `[` + `""`×n                      | (memory as above) | 1,340                         | 6,490           |
| `"`×n + `[` + (`]` + `"`×40 + `x`)×(n/42) |                   | 986 at n = 16k, 11,467 at 64k | 4,099 (n = 16k) |

Before, time grew only ~5x per 4x of text (V8's `indexOf` is fast; memory was the cost), so a
time ratio doesn't show it: `eiffel.test.ts` tokenizes the first input at 256k characters in a
child process with a 256 MB heap (fails before, 0.4 s after), and checks the time ratio of the
others (16k → 64k quotes). Two searches tried on the way were correct but slow: walking every
`]` after the `[` (28 s for `"`×16k + `[` + `]x`×16k) and an uncached `indexOf` of the whole needle
(44 s at 256k for the first input). The last input defeats the head (every block matches its 31
characters) and stays quadratic, as Prism is, and ~4x faster than Prism.

## Speed

From `check-language` (236 corpus files, 227,180 characters):
`warmMs {"ours":15.6,"prism":12}`, ratio 1.3; cold 56.9 ms against 49.1 ms (machine under load).

## For a reviewer

- `verbatimEnd` builds the closing string (`]` + delimiter + `"`) and looks it up (cached per
  needle) only for delimiters up to 32 characters. A longer one is found by its head (`]` + the
  delimiter's first 31 characters, looked up), each occurrence checked in place for the rest and
  the `"`. Before, every delimiter became a cached needle: with many quotes before one far `[`
  (not periodic, so not in the growth search) the needles' lengths added up quadratically, 2.2 GB
  at 128k characters and out of memory (a fatal, uncatchable error) at 256k. See Growth.
- The corpus is RosettaCode's Eiffel solutions (227) plus Prism's fixtures; there are no other
  Eiffel sources on this machine and `test/corpus/github.json` lists none for Eiffel.
