# Pure

`src/languages/pure.ts`, from `prism-pure.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (block, line, `#!`), `inline-lang-c`, `inline-lang-cpp`,
`inline-lang-fortran`, `inline-lang` (greedy), `string` (greedy), `number`, `keyword`,
`function`, `special` (alias `builtin`), `operator`, `punctuation`. The keyword and function
lists are spelled out in `src/languages/pure-words.ts` (generated from the regexes: every
alternative of `infix[lr]?`, `add_(?:…)(?:_at)?` and so on; each regex is `\b(?:…)\b` over word
characters, so a match is a whole word in its list).

## Inline code

prism-pure.js inserts `inline-lang-<lang>` before `inline-lang` for each of C, C++ and Fortran
that is loaded when it runs (all three are, in Obsidian), in that order, and gives `inline-lang`
C as its `rest`. Each inside is `{ lang, delimiter, rest: <language> }`; Prism's are clones of
`inline-lang`'s inside and of the language, alike to ours, so ours share one `lang` and one
`delimiter` pattern and use C's, C++'s and Fortran's grammars as `rest` (the suite compares those
in their own suites and the tokens here).

- `inline-lang-<lang>` is **not greedy** (only `inline-lang` is) and folds ASCII case
  (`%<-*-C99-*-`, `-*- FORTRAN90 -*-`); only U+0020 spaces may surround the markers.
- `[\s\S]+?%>` needs one character after the header: `%< -*- c -*-%>` is no `inline-lang-c`
  (the greedy `inline-lang` takes it, then, as C).
- `lang` is `(^%< *)-\*-.+?-\*-`: only at the block's start, on the header's line; any word
  between the markers (`-*- pascal -*-` in a plain `%< … %>` block) is a `lang` comment.
- `delimiter` is `^%<.*|%>$` without `m`: the opener takes the rest of its line (`%< x %>` on one
  line is a single delimiter), and since it runs on the fragments after `lang`, `^` also holds at
  the start of the fragment before the `lang` token (`%< ` is a delimiter on its own).

## Prism quirks reproduced

- **Strings** (`"(?:\\.|[^"\\\r\n])*"`) end at `\n` and `\r` only: U+2028 stays inside a string,
  but a backslash before U+2028 or U+2029 escapes nothing (`\\.`), so the string fails there.
- **Comments**: `/*` needs its `*/` (an unclosed one is operators); `//` after `:` or `\` is no
  comment (`://x` is an operator); `#!` needs one more character on its line.
- **Numbers**: the lookbehind `((?:\.\.)?)` takes `..` first, so `..5` is `..` then `5`, and
  `...5` gives `.5`; `\B\.\d+` needs no word character before the dot (`a.5`: `5` only).
  `(?:0b)?` is given back when no digit follows (`0be5` is `0`), `0x` needs a hex digit (`0x`
  alone is `0`), and the exponent and `L` fold ASCII case (`1E-3`, `3l`). `inf` and `nan` need
  `\b` on both sides (`infinity` is no number).
- **`special`** is `\b__[a-z]+__\b` with `i`: a whole word (`___a__`, `__a___`, `__a1__` are
  not).
- **Operators**: any run of the operator characters and whole words of underscores
  (`\b_+\b`: `x _ y` has `_`, `a_` and `_1` don't); the range `×-÷` includes `à`–`ö`.
  `and div mod not or` are operators only as whole words, and are tried only after the run fails
  at that position.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught by the pieces (the last
one only since the review added the three adjacent-marker pieces: before, no piece put two
`-*-` right after `%< `):

| Bug                                                                          | Caught by                                                                  |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `(?:0b)?` kept without a digit after it (backtracking)                       | `number[0]`, random input (all three kinds)                                |
| block comment's lookbehind character allowed before `from` (lookbehind)      | `comment[0]`                                                               |
| a backslash escapes U+2028 in a string (escape / line-terminator rule)       | `string[0]`, random input (all three kinds)                                |
| `inline-lang-<lang>`'s name compared case-sensitively (case folding)         | the three `inline-lang-*` matchers, random input                           |
| only `\n` ends `lang`'s `.+?` (line-terminator rule)                         | the three `lang[0]`, random input with other whitespace, long random input |
| `lang`'s `.+?` allowed to match zero characters (`-*--*-` taken as a `lang`) | `%< -*--*- x %>`, `%< -*--*-%>`, `%<-*--*-x-*-\n%>` (6 tests fail)         |

The lookbehind plant shows only in the matcher test: in a tokenize, a non-greedy pattern runs on
its fragment from 0, so `from` never lies after a usable lookbehind character.

## Growth

`check-language`'s growth search flagged 1 of 603 inputs, at 6 ms for the larger text:
`[1..10%<-*-FORTRAN90-*-\n! comment\n%>` (8.5x; Prism 1.7x). Measured again (ms, best of 3, tsx,
built package), it is linear: 2.8 / 2.7 / 6.2 at 4k / 16k / 64k (Prism 2.5 / 5.6 / 5.8), and
18.9 / 51.5 / 84.2 / 159.6 at 128k / 256k / 512k / 1M.

A second run flagged a different one, `1E-3` (8.8x, 5 ms; Prism 0.2x at 1 ms): linear too, 3.1 /
4.6 / 13.4 / 84.8 at 16k / 64k / 256k / 1M (Prism 3.6 / 2.5 / 20.4 to 256k). Both are timer
noise at a few milliseconds.

The scans are by lookup or short: comments' and inline blocks' openers and closers by
`nextOccurrence` / `nextBlockClose`, line ends by `nextLineEnd`, an unclosed `/*` or `%<` ends
the search at once (a later one would need its closer further on); a string's body is memoized
(`pure-string`), so runs of escaped quotes with no closing quote are scanned once.

Rematch cascades probed by hand (ms, best of 3, at 4k / 16k / 64k characters). Prism is
quadratic on these (a greedy string or inline block swallows a comment or the other's opener,
and what it cut is matched again); ours is linear. The first six are the growth cases in
`test/parity/pure.test.ts`:

| Unit                | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------------------- | ------------------- | -------------------- |
| `"%<`               | 1.0 / 1.9 / 11.6    | 1.6 / 20.7 / 334.3   |
| `%<"`               | 0.3 / 1.4 / 8.0     | 1.4 / 20.9 / 346.8   |
| `"//"; `            | 4.7 / 3.4 / 17.2    | 2.7 / 33.7 / 635.5   |
| `/*"%<`             | 0.3 / 1.0 / 16.0    | 1.8 / 41.7 / 419.9   |
| `%< /* %> `         | 3.3 / 2.8 / 8.9     | 2.9 / 9.3 / 129.4    |
| `// "%<\n`          | 0.9 / 2.2 / 5.4     | 1.1 / 8.4 / 128.3    |
| `#!"%<\n`           | 0.7 / 2.4 / 6.3     | 1.2 / 7.4 / 105.9    |
| `%< #define X \\\n` | 0.7 / 1.0 / 4.5     | 0.3 / 3.4 / 45.0     |

Inherited from C, quadratic in both: C's own char/string rematch cascade (`'"` or `"'`
repeated, docs/languages/c.md) inside a plain `%< … %>` block, which is tokenized as C (the same
in a `-*- c -*-` or `-*- c++ -*-` block). Ours at 4k / 16k / 64k: 96.7 / 1,729 / 31,718 ms
(review, `'"`); Prism 431 / 12,434 ms at 4k / 16k (29x per 4x), 812 / 31,300 ms for `"'`.
Re-measured on a loaded machine (ms, best of 3, at 4k / 16k): `'"` 289 / 3,840 (the C body
alone 112 / 1,644), `"'` 176 / 3,667 (C alone 104 / 1,954); Prism 782 and 743 at 4k. Ours is
quadratic where Prism is worse than quadratic, as in C; it is no growth case here (C's
`CASCADES` covers it). The same units in a Fortran block are linear (4.7 / 11.5 / 55.5 ms).

Others probed (`"\"`, `/* %< */ %>`, `%<"%>"`, `"a%<"%>`, `%< -*- c -*- "%> "`,
`%< -*- c -*- x %>`, `%< -*- c++ -*- x %>%<`, `"%>%<"`, `%<%<%>"`,
`%< -*- c -*- /* %> */ %<`) are linear in both. Ours at 64k / 256k / 1M: `%<"%>"` 40.3 / 117.7
/ 458.9, `"a%<"%>` 19.5 / 84.4 / 385.6, `%<%<%>"` 12.9 / 61.8 / 282.0, `"%>%<"` 15.0 / 91.7 /
323.6, `"//"; ` 15.9 / 64.2 / 280.4, `/*"%<` 3.8 / 24.9 / 111.8.

## Speed

`check-language` (55 files, 85,197 characters): warm 4.3 ms against Prism's 3.1 ms (1.4x),
cold 27 ms against 23 ms (a first run: 6.9 against 4.9 ms warm, 1.41x).

## Real code

No Pure files exist on this machine (`test/corpus/pure.txt` lists none): the corpus is
RosettaCode's 23 solutions, 24 GitHub files and Prism's 8 fixtures. Of the GitHub files, the
`agraef/pure-lang` ones are Pure; the `finos/legend` ones are Legend's (unrelated) Pure language
and `baohaojun/system-config/bin/.pure` is a shell script. Three real files have `%< … %>`
blocks (`gauss_jordan.pure` and two ATS-Postiats examples); the rest of that is covered by the
fuzz pieces.
