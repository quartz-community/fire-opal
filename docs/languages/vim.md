# Vim script

`src/languages/vim.ts`, from `prism-vim.js` (no other component changes it, no hook). Token
types in Obsidian's order: `string`, `comment`, `function`, `keyword`, `builtin`, `number`,
`operator`, `punctuation`. No pattern is greedy and none has a lookbehind group or an inside
grammar, so there are no rematches: each pattern runs once on each text between tokens.

`keyword` (822 words) and `builtin` (1,140 words) are `\b(?:…)\b` alternations of plain words
(word characters only, case-sensitive). `scripts/vim-words.ts` expands them from the oracle's
grammar into `src/languages/vim-words.ts` and checks the list against the regex (every word
matches whole; a word with one character more or less matches exactly when it is listed). Since
every alternative is made of word characters, the regex matches a whole word exactly when the
word is listed, so the matcher looks each word up in a set.

## Prism quirks reproduced

- **A `"` is a string or a comment, decided by the line.** `string` comes first, so `"…"` with a
  closing quote on the same line is a string; otherwise `".*` makes the rest of the line a
  comment (`echo "a" " b` has the string `"a"` and the comment `" b`).
- **Double-quoted escapes**: `\\.` takes any character but a line terminator, so a backslash
  before U+2028/U+2029 (or at the end) ends the body and fails the string, while U+2028 itself is
  a body character (`[^"\\\r\n]`). The body parses one way only, so the first unescaped `"`
  closes it.
- **Single-quoted strings give the last `''` back**: the loop takes doubled quotes; at a CR, LF
  or the end without a closing quote the regex backs off the last pair and closes on its first
  half (`'a''` then a line break is the string `'a'` and a lone `'`). U+2028 doesn't end it.
- **`comment` ends at any line terminator** (`.`): U+2028 and U+2029 too.
- **`function` needs the whole word right before `(`** (`\b\w+(?=\()`): `x (` has none; `a.b(`
  has `b`; `é(` none (`é` isn't `\w`, and there is no word); `1(` is a function.
- **`number`**: `\b` before a digit; hex digits all taken and followed by a non-word character
  (`0x1g` is no number at all: `0` has `x` next); `1.5.3` is `1.5`, `.`, `3`; `1.5a` is `1` (the
  fraction backs off, `.` is a non-word character); `1a` none. `i` without `u`: `0X1F` matches.
- **`operator`**: single `|` and `&` are not operators; `==#`, `=~?`, `!~#`, `<=#`, `>?`;
  `is`/`isnot` only as whole words (`isnota`, `is_` are neither; `isn` is not `is`).
- **A token's edge is a word boundary**: each pattern runs on the text between tokens (a new
  string), so a word right after a string or comment starts at `\b` (`'a'let` has the keyword
  `let`, `"x"1` the number `1`). Inside one text, `\b` at `from` still looks at the character
  before it (a match never starts in the middle of a word).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                           | Caught by                                               |
| ----------------------------------------------------------------------------- | ------------------------------------------------------- |
| single-quoted string doesn't give the last `''` back (backtracking)           | `string[0]`, random input (all three kinds), real files |
| `\b` before a word assumed at `from` (lookbehind edge)                        | `keyword[0]`, `builtin[0]`, `number[0]`, `operator[0]`  |
| a backslash before U+2028 escapes it in `"…"` (escape rule, `.`)              | `string[0]`, random input (all three kinds)             |
| single-quoted string stops at U+2028 (line-terminator rule)                   | `string[0]`, random input (all three kinds)             |
| `0X` not accepted for hex (case folding of the `i` flag)                      | `number[0]`, random input (all three kinds)             |
| `1.5a` gives no number instead of `1` (backtracking of `(?:\.\d+)?` and `\b`) | `number[0]`, random input (all three kinds), real files |
| `function` starts in the middle of a word at `from` (no `\b` check)           | `function[0]`                                           |

A review planted more (single-quoted pair kept first, CR in either string body, `<#`/`>?`,
`isnot` before a word character, upper-case hex, comment ending only at LF, `0x` without digits,
`==?`): all caught. Two more are covered as follows:

- **Quotes found with `indexOf` instead of `nextOccurrence`** in `string` (all four lookups, or
  only the two for `'`): the parity tests can't see it (same tokens), and the growth helper
  didn't either when the whole file ran (a warm process stopped its sizing at 16k to 64k, where a
  native scan still looks linear). `vim.test.ts` now times `"a" ` and `'a' ` at fixed sizes, 256k
  and 1M characters: ~4x by lookup, 10x to 14x with `indexOf` (limit 8x). Caught in the full-file
  run (both plants).
- **Equivalent: the fragment-end check in `doubleQuotedEnd`** (`e <= offset + text.length`).
  `string` is the first pattern and isn't greedy, and no language embeds vim, so every fragment
  the string pass sees is a suffix of the text being tokenized (the rest after the last string
  found): an end past the fragment can't occur. The check stays for a fragment that ends earlier
  (if vim were ever embedded, or the pattern order changed), at no cost.

## Growth

`check-language`'s growth search found 7 inputs, all with `\"'` in the unit (ours ~30x per 4x,
Prism ~13x): the `"` before each `'\"'` fails only at the end of the line, and each string found
leaves a new fragment, so a memo per fragment died with it and every fragment scanned the line
again (Prism does the same scan, natively). Fixed: the double-quoted scan is memoized on the text
the fragment is part of (`located`, as kotlin.ts's `inFragment`). Quotes are found with
`nextOccurrence`: with `indexOf`, a text of `"a" ` (no `'`) searched each new fragment to its end
for a `'` (16k to 64k: 103.9 ms to 1,147 ms in the growth test before the fix).

Repeat units probed by hand at 4k / 16k / 64k characters (best of 3, ms):

| Unit   | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------ | ------------------- | -------------- |
| `\"'`  | 2.47 / 3.93 / 16.03 | 3.26 / 39.02   |
| `\"`   | 1.26 / 4.73 / 16.63 | 4.84 / 80.69   |
| `"a" ` | 1.25 / 1.39 / 4.68  | 0.28 / 1.13    |
| `'a' ` | 0.26 / 1.06 / 4.73  | 0.17 / 0.67    |
| `"""`  | 0.33 / 1.59 / 9.87  | 0.15 / 0.67    |
| `'"`   | 0.28 / 1.30 / 6.13  | 0.10 / 0.43    |

Prism is quadratic on `\"'` and `\"` (every `"` scans to the line end); ours is linear (64k to
256k: ~4x). `test/parity/vim.test.ts` has these two in its `growth` block (they fail, ~11x to
~24x, with the memo taken out), and `"a" ` and `'a' ` in a block of their own at fixed sizes
(256k and 1M characters, limit 8x): with `indexOf`, `"a" ` takes 11 / 96 / 1,143 ms at 64k /
256k / 1M (by lookup 9 / 51 / 186 ms), so a native scan hides the quadratic search below ~256k,
and the growth helper, sizing until the small text takes 20 ms, stopped below that in a
warm process. Units of many short tokens (`"""`, `'"`) grow ~6x from
16k to 64k for ours: allocation of many small tokens and fragments, not a scan (~4x to 6x again
from 64k to 256k).

## Speed

From `check-language` (574 corpus files, 4,387,895 characters), after the fixes:
`warmMs {"ours":174.1,"prism":121.7}`, ratio 1.43; cold 203.9 ms against 150.6 ms. On texts that
are mostly short tokens Prism's native regex scans are faster per token than our JavaScript
loops, but both are linear there.

## For a reviewer

- `wordSet` in vim.ts replaces the 822- and 1,140-alternative regexes by a set lookup of the
  whole word; it relies on every alternative being word characters only, which
  `scripts/vim-words.ts` checks when it generates the lists.
- The corpus: 224 local files (Vim's runtime from `/nix/store`: syntax, indent, ftplugin,
  keymap, autoload, colors, compiler and plugin files, 1.5 to 60 KB), RosettaCode's 46 Vim Script
  solutions, 297 GitHub files and Prism's fixtures.
