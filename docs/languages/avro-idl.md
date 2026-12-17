# Avro IDL

`src/languages/avro-idl.ts`, from `prism-avro-idl.js` (alias `avdl`; no other component changes
it, no hook). Token types in Obsidian's order: `comment`, `string`, `annotation` (alias
`function`), `function-identifier` (alias `function`), `identifier`, `class-name` (all six
greedy), `keyword`, `function`, `number` (two patterns), `operator`, `punctuation`. No `inside`
grammars.

## Prism quirks reproduced

- **Comments** (`\/\/.*|\/\*[\s\S]*?\*\/`): the first `/` where either holds; a block's `*/` is
  searched from after its `/*` (`/*/` is unclosed). An unclosed `/*` means no `*/` follows any
  later opener either, so only a line comment can still match: the matcher jumps to the next
  `//` instead of trying every later `/*`.
- **Strings** (`(^|[^\\])"(?:[^\r\n"\\]|\\.)*"`): the body refuses only `\r` and `\n`, so U+2028
  and U+2029 can stand in a string, but an escape `\\.` can't take them (`.`). An unclosed string
  (a line break or the end first) is no match at that quote. The lookbehind character must be at
  the search start or later; `^` only when the search starts at 0 (greedy: the whole text).
- **Backticks** (`` `[^\r\n`]+` ``, in `annotation`, `function-identifier` and `identifier`): at
  least one character, no `\r`/`\n` (U+2028 is fine). ` ` `` is nothing; every backtick is tried
  as an opener, closing ones too.
- **Annotations** (`@(?:[$\w.-]|`…`)+`): a run of `[$\w.-]` and backtick names; an unclosed
  backtick ends the run. `@` alone is nothing (then `punctuation` doesn't take it either).
- **Function identifiers** (`` `…`(?=\s*\() ``): any `\s` (U+00A0, U+2028) before the `(`.
- **Class names** (`(\b(?:enum|error|protocol|record|throws)\b\s+)[$\w]+`): the keyword as a
  whole word (`records x` is none; `$record x` is one, `$` being no word character), then at
  least one `\s` and a `[$\w]+` name (`record $a1`). Both runs are taken whole (`\s` and
  `[$\w]` share nothing). The keyword is found by lookup (`nextWord`).
- **Functions** (`\b[a-z_]\w*(?=\s*\()`, i flag, no u flag: ASCII letters only): the whole word,
  found back from each `(` over spaces and the word; a word that starts before the search start
  (fragment start) can't match (no `\b` inside it).
- **Numbers** (`(^|[^\w.])-?(?:…)[dfl]?(?![\w.])`, i flag): `^` is the fragment's start, then any
  character but `\w` and `.` (a `-` too: `--2` is `-2`). Every run is taken whole and every
  optional part taken when it can be: giving any of it back leaves a word character or a `.`
  for the lookahead (a hex `d`/`f` given back to `[dfl]` ends at the same place). So `1.` is a
  number, `1.5.3`, `1f.`, `1x` and `1e` are not; `0x1F`, `0X1f`, `0xAB.c`, `0x.f`, `0x1P-3f`,
  `0x1fl` are; `0x`, `0x.`, `0x1dg`, `00x1` are not (the decimal alternative is tried first and
  fails at the `x`). `-?\b(?:Infinity|NaN)\b` is case-sensitive; its `-` belongs to it when the
  search reaches it.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`, checked with `cmp`); every one was
caught:

| Planted bug                                                     | Failed tests |
| --------------------------------------------------------------- | ------------ |
| decimal fraction needs a digit after `.` (backtracking: `1.`)   | 6            |
| hex fraction needs a digit after `.` (backtracking: `0x1.`)     | 6            |
| string lookbehind character one before `from` (lookbehind edge) | 6            |
| string escape `\\.` takes U+2028/U+2029 (escape rule)           | 5            |
| backtick name stops at U+2028 too (line-terminator rule)        | 7            |
| hex prefix `0x` lower case only (case folding)                  | 5            |
| function name lower case only (case folding)                    | 6            |
| function word may start before the search start (fragment edge) | 1            |
| class keyword without `\b` after it (`records x`)               | 5            |

The fragment-edge plant is caught by one test only (the per-matcher comparison); the token
comparisons don't reach it, as a non-greedy fragment that starts inside a word before `(` is rare.

## Growth

`scripts/check-language.ts` growth search (571 inputs): the first run flagged only
` ``0x1p3" ` (ours 10.9x, 352 ms; Prism 50.7x, 1,651 ms), a member of the cascade below. The
final run flagged
a dozen inputs at 8-13x on 5-9 ms timings (`"\`, `{`, `]`, `)`, `=1.`, `` @`x` ``, …; Prism also
grows 15-23x on `{` and `]`); by hand all are linear, e.g. (ms, 4k / 16k / 64k / 256k):
`"\` 4.1 / 5.3 / 12.6 / 49.5, `=1.` 1.2 / 1.7 / 13.6 / 75.0, `` @`x` `` 0.7 / 1.8 / 6.2 / 43.2;
`]` and `)` 64k / 256k / 1M: 20.7 / 91.1 / 399.4 and 12.2 / 79.4 / 337.4.
The last run (load average ~40) flagged another dozen at 8-13x on 5-6 ms timings (`;`, `.`,
`e/**/`, `_g (`, `@*F (`, ``@`a b`.c""``, `1f."a\"b"`, whole declarations); by hand, 64k to
256k characters, each grows 3x to 8x (e.g. `;` 13.3 / 83.0 ms, `_g (` 12.1 / 63.8 ms), linear. A run after the commit flagged ` ``0x1p3" ` again
(ours 20.8x, 876 ms; Prism 38.3x, 3,065 ms) and three at 5-7 ms (`@`, `-enum Suit`, the
`@namespace(…) protocol Simple {` piece): 64k / 256k, 4.5 / 14.8, 11.9 / 45.4 and 3.2 / 23.4 ms.

**Known quadratic, as in Prism: strings and backtick names overlapping.** In ` ``" ` repeated,
the strings `"``"` are found first; then an identifier `` `"` `` overlaps the next string,
swallows it, and the rematch of `string` re-finds a string that overlaps the next identifier, to
the end of the text: a cascade per identifier. The number of matcher calls is Prism's own (at 1k
/ 4k characters: 28,240 / 446,240 calls here, almost all `string`; Prism's regexes run 56,971 /
894,465 times), and each call is O(1) here (memoized string bodies, quotes, backticks and line
breaks by lookup). Fixing it needs a change to the engine, not to this language.

| Unit (repeated) | Ours 4k / 16k / 64k (ms) | Prism 4k / 16k (ms)                |
| --------------- | ------------------------ | ---------------------------------- |
| ` ``" `         | 146 / 2,464 / 41,688     | 232 / 10,990                       |
| `` `"` ``       | 180 / 2,859 / 43,030     | 218 / 13,600                       |
| `` @"` ``       | 52 / 814 / 16,196        | 85 / 3,751                         |
| ` ``0x1p3" `    | 18 / 292 / 7,209         | 168 / 4,067                        |
| `` 1"` ``       | 39 / 722 / 15,328        | 75 / 3,259                         |
| `` record "` `` | 16 / 95 / 1,440          | 15 / 382                           |
| ``"`/*``        | 23 / 407 / 7,611         | 32 / 396 / 5,935 / 103,672 (1k-8k) |

(``"`/*``: Prism grows ~16x per doubling, roughly quartic.) Matcher calls at 1k / 4k for each:
`` `"` `` 28,228 / 446,228 (Prism 57,125 / 895,119 execs), `` @"` `` 10,253 / 152,091 (19,836 /
301,500), ``"`/*`` 5,920 / 86,170 (11,345 / 170,339), `` record "` `` 1,411 / 17,921 (2,558 /
34,797), `` 1"` `` 9,921 / 150,756 (19,504 / 300,165): always half of Prism's, ~16x per 4x.

Other mixes probed by hand, linear here (ms, 4k / 16k / 64k; Prism 4k / 16k):

| Unit      | Ours             | Prism       |
| --------- | ---------------- | ----------- |
| `` "` ``  | 1.4 / 4.5 / 17.2 | 7.7 / 122.4 |
| `` `"" `` | 0.5 / 2.2 / 10.1 |             |
| `"/*`     | 0.3 / 1.1 / 4.5  | 1.5 / 20.1  |
| `/*"`     | 0.3 / 1.1 / 4.6  | 1.3 / 22.5  |
| `` `/* `` | 0.4 / 1.5 / 7.1  | 1.5 / 23.6  |
| `` /*` `` | 0.4 / 1.5 / 6.5  | 1.4 / 21.1  |
| ``@`x"``  | 0.8 / 2.0 / 8.2  |             |
| ``@`"``   | 1.1 / 3.2 / 13.2 | 0.8 / 7.4   |
| ``@`a`"`` | 0.2 / 0.8 / 2.9  |             |
| `` "@` `` | 0.8 / 3.2 / 15.5 | 0.8 / 8.0   |

Also linear, at most 10 ms at 64k: `` "\n` ``, `` `\n" ``, ``"`x`(``, `` `x`(" ``, ``enum `a`"``,
`` `"record x ``, `"//`, `//"`, `` `// ``, `` //` ``, `/*/`, `"\\`, `` \\"` ``. The first six of the table are `growth` cases in
`test/parity/avro-idl.test.ts`.

## Speed

`scripts/check-language.ts avro-idl` (159 files, 1.31M characters), final run (load average
~40): `{"coldMs":{"ours":325.2,"prism":107.9},"warmMs":{"ours":50.1,"prism":34.1},"warmRatio":1.47}`.
The run before (load average ~8) gave 1.24, the one after the commit 1.47 again
(`"warmMs":{"ours":38.5,"prism":26.2}`).

The first measurement was 1.89: `class-name` and `function` went through the text word by word,
and `-?\b(?:Infinity|NaN)\b` too. Class keywords, `Infinity` and `NaN` are now found by lookup
(`nextWord`), and functions back from each `(`.

## For a reviewer

- No Avro IDL on this machine (no `*.avdl` in `/nix/store`, `/usr/share`, `~`) and none on
  RosettaCode: the corpus is the 150 GitHub files in `test/corpus/github.json` and Prism's 9
  fixtures. `test/corpus/avro-idl.txt` only says so.
- The string/backtick cascade above is the one superlinear family; it is Prism's algorithm, and
  Prism is slower on every member measured.
- Cold times vary with load (67.9 ms against 41.9 ms in the first run, 325.2 against 107.9 in
  the final one); warm is what the gate measures.
