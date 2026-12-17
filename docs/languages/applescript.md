# AppleScript

`src/languages/applescript.ts`, from `prism-applescript.js` (no other component changes it, no
hook). Token types in Obsidian's order: `comment` (block, `--`, `#`), `string`, `number`,
`operator` (symbols, then words), `keyword`, `class-name`, `punctuation`. No pattern is greedy
and none has an `inside` grammar or an alias, so there are no rematches: each matcher runs on the
text between the tokens found so far.

## Prism quirks reproduced

- **Block comments nest one level**, as the pattern's comment says, and only one: the lazy loop
  stops at the first `*)` it reaches at a unit boundary; a `(*` inside is taken whole as a nested
  comment up to the first `*)` after its own `(*` (so `(*)` inside is not a close). In
  `(* a (* b (* c *) d *) e *)` the comment ends at the second `*)`. A nested `(*` without a
  `*)` after it fails the comment (the other unit refuses `(*`), but a later `(*` can still start
  one: `(* (* (* *)` is the comment `(* *)` at the third `(*`. `(*)` alone is no comment.
- **Strings end only at CR and LF**: `[^"\\\r\n]` lets U+2028 and U+2029 into a string, but a
  backslash before them fails it (`\\.`: `.` stops at all four line terminators), as does a
  backslash at the end.
- **Line comments need one character**: `--.+` and `#.+`; `--` before a line break is no comment
  (and then `-` `-` are two operators).
- **Numbers give their fraction back**: `\b\d+(?:\.\d*)?` with a `\b` at the end tries all the
  fraction's digits, then none (`\b` between `.` and a digit), then no fraction: `1.5x` is `1.`,
  `1. ` is `1`, `1.x` is `1.`. The exponent (`e`/`E`: `i` without `u` folds ASCII only) is
  taken whole or given back, and then the mantissa needs its own `\b` (`1e5x` is no number: `1` is
  followed by `e`). `\B\.\d+` needs no word character before the `.`:
  `a.5` is `5` (the `\b\d` alternative at the digit).
- **Operator words are case-sensitive and literal**: `is not`, `isn't` (ASCII apostrophe),
  `is greater than or equal to` with single spaces only. The alternatives are spelled out in the
  regex's backtracking order (`WORD_OPERATORS`); the first that has a `\b` after it wins.
  Where two entries can both match at one start, the earlier one in that order is also the longer
  (`is not equal to` before `is not`, `a ref to` before `a ref`), so a "longest match" bug would
  be equivalent; a "shortest match" one is caught.
- `class-name` has multi-word entries (`POSIX file`, `degrees Kelvin`, `square kilometres`), and
  `keyword` too (`apart from`, `instead of`, `out of`); `in` is tried before `instead of`/`into`
  and fails on its `\b`.

## How the matchers are fast

- Block comments: the walk from a position doesn't depend on where the comment started, so it
  is memoized on the whole text (via `located`), from its first step. It jumps between `*)` and
  `(*` with `nextOccurrence`. (`memoized` would walk 64 steps before recording; `(*)` repeated
  then cost 385 ms at 64k characters: each of its ~21k failing starts walked 64 steps.)
- Strings: memoized on the whole text (`applescript-string`), as Kotlin's.
- `number`, `operator[0]`, the three word lists and `punctuation` scan every fragment the
  earlier patterns leave. For a long text (256 characters or more, inside a tokenize), one pass
  records the runs of word characters (with `first character << 6 | length` per run), the
  positions where a number can start and the operator and punctuation characters; each matcher
  steps through its positions with a forward cursor (Prism tries a pattern on fragment after
  fragment) and checks each on the fragment itself. A word list only looks at runs one of its
  entries could start (by first character and run length) and walks a trie of its entries there.
  The tables hang on the text's `TextIndex` (a symbol-keyed property), so they live as long as
  the tokenize.
- A fragment's edges are the only places where it differs from the whole text; a fragment that
  starts or ends inside a word (`cutsWord`) is scanned instead. That never happens while
  tokenizing (no token edge falls inside a word: every token that starts or ends with a word
  character has a `\b` or a fragment edge there), so the check is a guard: planting a bug in the
  edge handling (before it was replaced by the guard) survived, as expected.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                       | Caught by                                                  |
| ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| number: the fraction is never given back to `1.` (backtracking)           | `number[0]`, random input (all three kinds), real files    |
| number: `\B` before `.` not checked (lookbehind / boundary edge)          | `number[0]`, random input (all three kinds), real files    |
| string: backslash before U+2028 accepted (escape rule)                    | `string[0]`, random input (all three kinds)                |
| line comments: `.+` stops only at CR/LF (line-terminator rule)            | `comment[1]`, `comment[2]`, random input (all three kinds) |
| exponent: only lower-case `e` (case folding)                              | `number[0]`, random input (all three kinds), real files    |
| nested comment: its `*)` searched from `open + 1` (`(*)` inside)          | `comment[0]`, random input (all three kinds)               |
| word lists: the shortest entry that matches instead of the first in order | `operator[1]`, random input (all three kinds), real files  |
| tables: the last character of a fragment never tried                      | random input (all three kinds), real files                 |
| tables: the cursor skips a position equal to `from`                       | random input (all three kinds), real files                 |
| tables: no handling of a fragment that ends inside a word                 | not caught: equivalent (see above), now a guard            |

## Growth

`check-language`'s growth search: 0 of 608 inputs grow faster than 8x. Since no pattern is
greedy there are no rematch cascades; Prism's quadratic cases are single regex searches that
scan to the end from every `(*`. Probed by hand (ms, best of 3, the machine under load):

| Unit          | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------------- | ------------------- | -------------------- |
| `(*)`         | 4.7 / 5.4 / 25.2    | 8.8 / 75.7 / 1146    |
| `(*(*)`       | 1.0 / 4.5 / 22.1    | 5.0 / 77.1 / 1305    |
| `(* (* *) `   | 1.2 / 3.2 / 14.8    | 1.8 / 26.2 / 406     |
| `(* `         | 0.5 / 2.1 / 10.5    | 7.2 / 103 / 1613     |
| `(*(*`        | 4.8 / 2.7 / 11.4    | 12.1 / 163 / 2777    |
| `"(*`         | 0.7 / 3.0 / 18.5    | 19.9 / 218 / 4024    |
| `(*"`         | 0.7 / 8.1 / 42.6    | 17.6 / 225 / 3986    |
| `x(*"--`      | 0.3 / 0.7 / 2.8     | 6.9 / 145 / 2875     |
| `(*--` + LF   | 1.4 / 2.7 / 14.8    | 9.7 / 141 / 2085     |
| `"--` LF `(*` | 0.8 / 3.2 / 18.0    | 6.8 / 78.2 / 1424    |
| `is not `     | 1.6 / 0.9 / 3.5     | 0.4 / 0.4 / 2.6      |
| `--` + LF     | 0.9 / 3.3 / 35.1    | 0.5 / 1.9 / 12.4     |

The first eight are in `applescript.test.ts` as growth cases. Also probed, all linear: `"\"`,
`"\\`, `"a\"` + LF, `"\\(*`, `--(*`, `#"`, `(**)"`, `*)(*`, `(* *)*)`, `1.`, `.5e`, `1.5e-`,
`a1 .5`, `"` + U+2028, `is greater than or equal to `. Where ours is a few times slower than
Prism on such units (`(**)"`, `*)(*`: 4x at 64k), it is linearly so: one token per few
characters, and the engine's cost per token. `is not ` was 8x slower than Prism (each `is`
tried ~25 operator entries with `startsWith`) before the trie.

## Speed

From `check-language` (488 corpus files, 2,062,252 characters):
`warmMs {"ours":82.1,"prism":44.7}`, ratio 1.84; cold 111.8 ms against 56.5 ms.

Before the tables, the plain per-character scans gave 2.26 (warm 100 ms against 44.2 ms): the
word lists, `number`, `operator[0]` and `punctuation` each walked every remaining character,
about 2x the cost of V8's native regex scan per character. The engine's own work (tokenize,
fragment splitting) is about 20 ms of the 84.

## For a reviewer

- The tables path (`tablesOf`, `byTable`, `wordList`) is the part with the most room for a
  subtle mistake; the long-random-input test, the real files and the planted table bugs cover
  it. `cutsWord`'s fallback is unreachable while tokenizing (see above).
- The corpus is RosettaCode's AppleScript solutions, the 200 GitHub files listed in
  `test/corpus/github.json` and Prism's fixtures, plus two local files (clang's
  `clang-format-bbedit.applescript`, vite's `openChrome.applescript`); the other `.scpt` files on
  this machine are compiled (binary) scripts.
