# Q (kdb+)

`src/languages/q.ts`, from `prism-q.js` as Obsidian loads it. No other component changes it, it
has no hook and no other language inside it. The effective grammar
(`scripts/dump-grammar.ts q 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`string`, `comment` (four patterns, all greedy, two with lookbehind), `symbol`, `datetime`
(alias `number`), `number`, `keyword`, `adverb` (alias `function`), `verb` (alias `operator`),
`punctuation`. No flag but `m` (on `comment[2]` and `comment[3]`): no case folding anywhere. The
only shared file that changed is `registry.ts`, which is generated.

## Prism quirks reproduced

- **`string`** (`"(?:\\.|[^"\\\r\n])*"`, not greedy): only CR and LF end the body, so a string
  spans U+2028; a backslash before a line terminator (U+2028 too: `.`) or the end fails it.
  Units have no choices, so the first unescaped `"` closes. The body scan is memoized on the text
  the fragment is part of (`located`), as each match cuts a new fragment.
- **`comment[0]`** (`([\t )\]}])\/.*`, greedy): `/` after a tab, a space or `)`, `]`, `}` only:
  not after U+00A0, `\v` or a line break (`a/b` is an adverb, `a /b` a comment). The lookbehind
  character has to be at the search's start or later.
- **`comment[1]`** (`(^|\r?\n|\r)\/[\t ]*(?:(?:\r?\n|\r)…|\S.*)`, greedy, no `m`): `^` is the
  text's start only (and only for a search from 0); otherwise the `/` follows CR or LF (not
  U+2028). After `/` and tabs/spaces: a non-space character makes a comment to the line's end; a
  CR or LF starts a multi-line comment; anything else (U+00A0, `\v`, the end) no match. The
  multi-line comment ends after a `\` that starts a line and is followed by tabs/spaces and CR or
  LF, or at the end of the text (`$`); every line before that has to end in CR or LF. So it
  **fails** (no comment at all) when a U+2028 / U+2029 comes before the closing `\` (`.*` stops
  there and no CR/LF follows), or when the text ends without a line break and no `\` line closes
  it. A `\` line followed by spaces and the end of the text doesn't close it either.
- **`comment[2]`** (`^\\[\t ]*(?:\r?\n|\r)[\s\S]+`, `m`, greedy): a `\` alone on a line comments
  to the end of the text, if at least one character follows the line break. Its `^` holds after
  U+2028 too (`m`), and `\\\r\n` at the very end still matches (the `\r` alone, then the `\n` is
  `[\s\S]+`).
- **`comment[3]`** (`^#!.+`, `m`): a shebang at any line start (U+2028 included) with at least one
  character after `#!`.
- **`symbol`**: every backtick is one. `` `: `` followed by a non-space takes everything up to the
  next whitespace (backticks included); `` `: `` followed by whitespace is just `` ` ``.
- **`datetime`** has no `\b`: it can start inside a word or a run of digits (`12345.67.89` has
  `2345.67.89`; `a12:30` has `12:30`). `2020.01` alone is no datetime (the `m` or `.dd` part is
  required); `T` takes as many nested parts as are complete; `12:30:45.12` stops at `12:30:45`.
- **`number`**: `\b` before a digit only at a word's start; `0:` and `1:` are never numbers (the
  verbs). After a failed exponent (`1e`, `1e+`, `1ex`), `[hjfeb]?` takes the `e`: `1e+5` is
  `1e+5`, `1e+` is `1e`. `0x` without a hex digit is `0`.
- **`keyword`**: `\` followed by a word is a keyword to the word's end (`\l`, `\ts`); the listed
  words only as whole words (`avgsx` is none).
- **`verb`**: `.` only between non-word characters; `_` only on its own (it is a word character);
  `0:` / `1:` at a word start; each one optionally followed by `:` (`0::`, `>=:`).

## Planted bugs (recipe step 5)

Each one was planted on its own in a saved copy of the module and then restored with `cp`. All
but one were caught:

| Bug                                                                                  | Caught by                                                                                            |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| string: a backslash before U+2028 escapes it (escape rule, line terminators)         | `string[0]`, random input (all three)                                                                |
| comment[0]: the lookbehind character may be before the search's start (lookbehind)   | `comment[0]`                                                                                         |
| comment[1]: `^` holds at 0 for a search from later (lookbehind edge)                 | `comment[1]`, random input (all three), real files                                                   |
| comment[2]: `^` (`m`) not after U+2028 (line terminators)                            | `comment[2]`, random input (all three)                                                               |
| number: no `[hjfeb]` `e` after a failed exponent (backtracking)                      | `number[0]`, random input (all three), real files                                                    |
| comment[1]: the closing `\` line accepts U+2028 as its line break (line terminators) | `comment[1]`, random input (all three)                                                               |
| datetime: no `[.:]ddd` after the seconds                                             | `datetime[0]`, random input (all three), real files                                                  |
| comment[1]: `\S.*` accepts U+00A0 after the `/`                                      | `comment[1]`, random input (all three)                                                               |
| string: body scan not memoized                                                       | growth: "escaped quotes without a closing quote" (16x)                                               |
| comment[1]: the walk over `\` lines not memoized                                     | growth: "unclosed multi-line comments over \l lines" (quadratic: 25 ms, 174 ms, 3 s at 4k, 16k, 64k) |

The one that survived, treating `\r\n` in a multi-line comment as two line ends (`\r` then an
empty line before `\n`), is equivalent: the empty line before `\n` is never a `\` or the end, so
the comment ends at the same place. (The current matcher doesn't step line by line any more: it
looks up the closing `\` lines and U+2028 / U+2029.)

Review round (planted by an independent reviewer): eight more bugs were caught (`[dz]` after a
datetime's `m`, `:\S+` treating U+00A0 as non-space, the string's fragment-end check off by one,
`\B\.\B` checking one side, `0W` taking `e`, keyword without `\b` before, comment[1]'s line
break at `from - 1`, the shebang stopping only at CR/LF). Two touched `blockEnd`'s memo:

- Storing a failed walk (-1, a U+2028 / U+2029 before any closing `\` line) as -2 ("the end of
  the text") survived: no test read a failed walk back from the memo (it only starts past
  `BLOCK_MEMO_AFTER` `\` lines, on texts of 256 characters or more, inside a tokenize). Pieces
  now have two `/` lines over the same run of `\l x` lines failed by a U+2028 / U+2029 (LF and
  CR), and the long-random and other-whitespace tests catch it: with the plant, the second `/`
  became a comment running to the end of the text.
- Storing -2 as -1 survives and is equivalent. A walk ending in -2 has no closing `\` line and no
  U+2028 / U+2029 after it, so if the text ends in CR or LF it matches, and its comment runs to
  the end of the text: a later walk through the memoized positions starts inside that token, or
  would itself have been the leftmost match. If the text doesn't end in CR or LF, -2 already
  means -1. (12k fuzz inputs heavy in `\` lines showed no difference.)

## Growth

`check-language`'s growth search: 0 to a few of 627 inputs flagged per run, each a different
one-character-class input at 5-6 ms (`"1e+5"`, `"}("`, `"!til"`, `""`, …), on a machine with a
load average of 15-30. Timed again (best of 3 at 4k, 16k, 64k, 256k characters), all were linear
in both, with ours within 1-2x of Prism (`1e+5`: 0.6, 2.3, 17.6 ms; Prism 0.5, 2.2, 19.4 ms). The final run flagged `` `LF`/ 0Nt` `` (ours 8.6x at 6 ms): timed again, 3.7, 10.5 and 23.7 ms at
16k, 64k and 256k (Prism 3.0, 3.4, 17.8 ms), linear.

Rematch cascades and unclosed constructs, probed by hand (built package, best of 3, ms, ours /
Prism, at 4k, 16k and 64k characters):

| Unit                   | 4k         | 16k          | 64k           |
| ---------------------- | ---------- | ------------ | ------------- |
| `\"`                   | 6.4 / 21.7 | 14.5 / 173.2 | 33.4 / 1767.6 |
| `x"\`U+00A0`"`LF`/`    | 2.5 / 2.0  | 2.4 / 8.1    | 10.4 / 150.0  |
| LF`/`LF`\`LF           | 1.8 / 1.9  | 2.6 / 8.1    | 23.7 / 130.5  |
| LF`/`CR`\`CR           | 0.5 / 1.1  | 3.9 / 8.6    | 20.0 / 110.7  |
| LF`/`LF`\l x`          | 1.5 / 3.0  | 2.4 / 52.6   | 14.4 / 939.2  |
| LF`/`LF`x`             | 0.7 / 9.9  | 2.9 / 112.2  | 7.9 / 1478.1  |
| LF`/`LF`\l x`LF U+2028 | 1.4 / 1.0  | 2.6 / 1.4    | 10.4 / 5.5    |
| `"\"`LF`/`LF`\`LF      | 0.8 / 0.6  | 2.9 / 5.6    | 9.5 / 80.0    |
| `"`LF`/`LF             | 0.1 / 0.0  | 0.4 / 0.1    | 1.6 / 0.4     |
| `" /"`LF               | 0.5 / 0.3  | 1.9 / 1.2    | 11.2 / 4.9    |
| `"a /x`                | 0.1 / 0.1  | 0.3 / 0.2    | 1.6 / 0.8     |
| LF`/x"`                | 0.6 / 0.3  | 2.4 / 1.4    | 11.5 / 5.3    |
| `)/"`LF`/`LF           | 0.3 / 0.1  | 1.3 / 0.4    | 4.6 / 1.6     |
| `` `:"/ ``             | 0.4 / 0.3  | 1.7 / 1.3    | 7.6 / 5.3     |

**Prism is quadratic** on the first six (and on `"\"`LF`/`LF`\`LF): every `"` escaped (each
quote's string scanned to the end), strings swallowed by line comments (rematch cascade),
multi-line comments closed by `\` lines (CR or LF), and unclosed multi-line comments (each line's
`/` starts one that scans to the end). Ours is linear on all of them: the string body is memoized
on the whole text, and a multi-line comment's end is found by lookup (the next `\` after a line
break that closes, the next U+2028 / U+2029), its walk over `\` lines that don't close memoized
after 4 of them. Each of these is a `growth()` case in `test/parity/q.test.ts`.

Before the lookups, the multi-line comment walked line by line (memoized after 64 lines); on
`"`LF`/`LF repeated that took 5.4 ms at 64k (Prism 0.2 ms), and then 64 `\` lines per comment
start on LF`/`LF`\l x` (117 ms at 64k): both are now as above.

## Speed

`check-language` (184 files, 664,435 characters):
`{"coldMs":{"ours":219.4,"prism":102.3},"warmMs":{"ours":45.4,"prism":37.1},"warmRatio":1.22}`
(load average about 15; an earlier run at lower load: warm 36.3 / 24.5 ms, 1.48). A profile puts
most of the time in the engine (`matchGrammar`, `tokenizeText`); of the matchers, `number`,
`keyword`, `adverb` and `datetime` scan character by character.

## For a reviewer

- Real code: no q files on this machine (`test/corpus/q.txt` says so). The corpus is RosettaCode's
  65 Q solutions, 110 files from GitHub (`test/corpus/github.json`, mostly large: 664k characters
  in all) and Prism's fixtures.
- `comment[1]`'s multi-line comment isn't a line-by-line scan: it is derived as "the first `\n\`
  or `\r\` whose `\` is followed by tabs/spaces and CR or LF, unless a U+2028 or U+2029 comes
  first; else the end of the text if it ends in CR or LF". That reasoning (every `\` after CR or
  LF is at a line start, since a CR before an LF is followed by the LF) is in the comment on
  `blockEnd`; the parity suite and the planted bugs exercise it.
- Text where few patterns match (`x ` repeated) is slower than Prism (4.0 ms vs 1.0 ms at 64k),
  still linear: each matcher scans in JavaScript where Prism's regexes scan natively.
