# GN

`src/languages/gn.ts`, from `prism-gn.js` (no other component changes it, no hook; `gni` is an
alias). Token types in Obsidian's order: `comment` (greedy), `string-literal` (greedy, with
`interpolation` and `string` inside), `keyword`, `boolean`, `builtin-function` (alias `keyword`),
`function`, `constant`, `number`, `operator`, `punctuation`. An interpolation's `expression` is
GN again (`expression.inside = gn`, as prism-gn.js sets it).

## Prism quirks reproduced

- **Strings need a lookbehind character that is neither `\` nor `"`** (or the text's start):
  `""""` is one string `""` and then nothing (the third quote follows a quote, the fourth too).
  The lookbehind character has to be at `from` or later, as in every greedy lookbehind.
- **Strings end only at CR and LF**: `[^\r\n"\\]` lets U+2028 and U+2029 into a string, but a
  backslash before them fails it (`\\.`), as does a backslash at the end of the text. There is
  one way through the body (a backslash is only in the second alternative), so a failed string
  has no shorter match.
- **Interpolations need an even run of backslashes before the `$`**: `((?:^|[^\\])(?:\\{2})*)`.
  The run is taken whole; its start (the character before it, or 0 when it reaches the start)
  is where the match starts and must be at `from` or later. The pattern isn't greedy, so `^` is
  the start of each fragment the earlier interpolations leave: after `$a` in `"$a$b"`, `$b` is
  matched through `^`. The three forms are tried in order: `${` up to the first `}` (lazy, any
  character, line breaks included), a name `[a-zA-Z_]\w*`, `0x` and exactly two hex digits
  (`$0x1fff` is `$0x1f`; `$0x1` and `$1` are no interpolation).
- **Inside an interpolation**: `number` (`^\$0x[\s\S]{2}$`) and `variable` (`^\$\w+$`) only match
  the whole token; `interpolation-punctuation` (`^\$\{|\}$`) takes `${` and then the final `}`
  (its second match runs on the fragment after `${`); `expression` takes what is left.
- **`builtin-function` and `function` are case-insensitive** (`i` without `u`: ASCII only) and
  need `\s*(` after them; giving characters back leaves a word character before the lookahead,
  so the name is always a whole word (`toolchain(` is `toolchain`, not `tool`). `keyword`,
  `boolean` and `constant` are case-sensitive.
- **Numbers**: `-?\b\d+\b`: the digits are a whole word (`1a`, `a1` are none); a `-` before them
  is part of the number wherever it is (`x-1` gives `-1`).

## How the matchers are fast

- Strings: the quotes by `nextOccurrence` (greedy: searched again after every match). The body
  is scanned directly for 32 characters, then memoized on the text (`gn-string`; a run of plain
  characters is one step).
- Interpolations: `$`s by `nextOccurrence`; the `}` a `${` needs is looked up once per call and
  reused for later `$`s before it (an unclosed `${` doesn't search again).
- `builtin-function` checks a word's length and the `(` after it before comparing names (it was
  13% of the corpus time comparing all nine names at every word).

## Planted bugs (recipe step 5)

Each was planted alone (from a copy of the file), the suite run, and the file restored:

| Bug                                                                                    | Caught by                                      |
| -------------------------------------------------------------------------------------- | ---------------------------------------------- |
| escape: a backslash before U+2028/U+2029 continues the string (only `\r`, `\n` end it) | `string-literal[0]`, random input              |
| lookbehind: an interpolation whose backslash run starts before `from` accepted         | `string-literal[0] > interpolation[0]`         |
| backtracking: `-?\b\d+\b` takes leading digits of a word (`-1a` as `-1`)               | `number[0]`, random input                      |
| case folding: `function` accepts only lower-case first letters                         | `function[0]`, random input                    |
| case folding: `builtin-function` compared case-sensitively                             | `builtin-function[0]`, random input            |
| line terminator: `#.*` stops only at `\n`                                              | `comment[0]`, random input                     |
| hex digits of `$0xHH` lower-case only                                                  | `interpolation[0]`, random input               |
| memoized string step: backslash before a line terminator continues                     | `string-literal[0]` (after adding long pieces) |
| memoized string step: `\r` not a stop in a plain run                                   | `string-literal[0]` (after adding long pieces) |

The memoized string step first survived both bugs: strings were scanned directly for 256
characters and no fuzz input had a string that long. The direct scan is now 32 characters and the
pieces have long string bodies (with escapes, `\r`, `\n` and U+2028 at their ends).

A case-folding bug written as `c | 0x20` in place of ASCII lower-casing was equivalent (no
non-letter in the builtins' range folds onto a letter that way), so it is not in the table.

## Growth

`scripts/growth.ts` (via check-language): 0 of 573 inputs grow faster than 8x for 4x the text.
By hand, repeating units that mix greedy openers (strings, comments, unclosed strings and
interpolations), built package, best of three (ours / Prism, ms):

| Unit (repeated) | 16k chars  | 64k chars    | 256k chars    |
| --------------- | ---------- | ------------ | ------------- |
| `a"#"b\"`       | 9.8 / 23.5 | 11.5 / 175.9 |               |
| `"#` + LF       |            | 16.6 / 38.5  | 115.2 / 143.1 |
| `#"` + LF       |            | 22.0 / 26.2  | 156.6 / 171.1 |
| `"${`           |            | 30.3 / 83.0  | 204.7 / 224.8 |
| `"$a${`         |            | 28.0 / 65.5  | 121.7 / 232.2 |
| `a("`           |            | 24.8 / 66.5  | 131.8 / 286.8 |
| `"\`            |            | 8.0 / 0.9    | 34.0 / 2.9    |
| `"a\` + LF      |            | 5.4 / 0.9    | 21.3 / 3.3    |

- `a"#"b\"` is quadratic in Prism (each string swallows the comment that starts inside it, and
  the comment, matched again, runs to the end of the line); linear here. In `test/parity/gn.test.ts`
  as a growth case, with `"\`, `"$a${` and `a("`.
- `"\` and `"a\` + LF are linear in both but about 10x slower than Prism: the one long failing
  string body (or 64k short failing ones) goes through `memoized`, which records every step of a
  long scan in a map. Ordinary code has no such strings; left as is.

## Speed

check-language, 305 files (1.3M characters), warm: ours 44.1 ms, Prism 26.7 ms (ratio 1.65);
cold 110 / 77.8 ms. Most of the time is the engine itself (`matchGrammar`, fragment handling)
on a grammar of ten mostly non-greedy patterns, each scanning every fragment.

## For a reviewer

- `stringEnd`'s direct scan (32 characters) is a speed choice; the memoized continuation starts
  where it stopped (the result depends only on the position).
- The corpus has no RosettaCode solutions for GN; it is 150 GitHub files, 145 local ones (mostly
  Flutter engine `BUILD.gn`/`.gni`, plus Dart, Ghostty, Highway, nixpkgs) and Prism's fixtures.
