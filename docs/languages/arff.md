# ARFF

`src/languages/arff.ts`, from `prism-arff.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (`%.*`), `string`
(`(["'])(?:\\.|(?!\1)[^\\\r\n])*\1`, greedy), `keyword` (`@(?:attribute|data|end|relation)\b`
with `i`), `number` (`\b\d+(?:\.\d+)?\b`), `punctuation` (`[{},]`). Only `string` is greedy,
so the only rematch is `comment` again after a string swallowed one.

## Prism quirks reproduced

- **Comments run to any line terminator** (`.*`): U+2028 and U+2029 end them, `\v` and `\f`
  don't. A `%` inside a string is no comment only because the string is greedy: `'%'` is a
  string; `'a` (unclosed) `% b` is a comment from the `%`.
- **Strings stop at `\r` and `\n` only**: `[^\\\r\n]` takes U+2028 and U+2029, so `'a b'`
  (with U+2028) is one string. But an escape is `\\.`, and `.` doesn't take a line terminator:
  a backslash before U+2028, U+2029, `\r` or `\n` ends the loop with no closing quote, so
  `'a\ b'` (backslash, U+2028) is no string at that quote. A backslash at the end of the text
  is the same.
- **No backtracking choice matters in strings**: every loop iteration starts with a backslash or
  a character other than the quote, so giving iterations back never reaches a closing quote. The
  first unescaped quote of the same kind closes; the other kind is an ordinary character
  (`"a'b"`).
- **Keywords fold ASCII case only** (`i` without `u`): `@DATA`, `@Relation` are keywords;
  `@attrİbute` (U+0130, whose lower case is `i`) is not. They need a `\b` after them:
  `@attributes`, `@data1`, `@data_` are not keywords; `@data-`, `@dataé` are (é is no `\w`).
  The `@` needs nothing before it (`a@data` has the keyword).
- **Numbers back off to the integer part**: `1.5a` gives `1` (the fraction needs a `\b` after
  it; giving its digits back leaves a digit after them), `1.5.3` gives `1.5` and `3`, `1a` and
  `a1` give nothing (no `\b` between word characters), `-1` gives `1` (the minus sign is plain
  text), `1e5` nothing. A failed start skips the rest of its word.
- **Punctuation** is only `{`, `}` and `,`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                      | Caught by                                                |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| a backslash escapes U+2028/U+2029 in a string (escape rule: `\\.`)                       | `string[0]`, random input (all three kinds)              |
| U+2028 ends a string like `\n` does (line-terminator rule: `[^\\\r\n]`)                  | `string[0]`, random input (all three kinds)              |
| a number whose fraction has no `\b` after it fails instead of backing off to the integer | `number[0]`, random input (all three kinds), real files  |
| keywords fold case with `toLowerCase` (U+0130 matches `i`: case-folding rule)            | `keyword[0]`, random input (all three kinds)             |
| no `\b` after a keyword                                                                  | `keyword[0]`, random input (all three kinds)             |
| a comment stops only at `\n` (line-terminator rule)                                      | `comment[0]`, random input (all three kinds), real files |

The case-folding bug survived at first (no piece had a non-ASCII letter whose lower case is an
ASCII one); the pieces `İ`, `@attrİbute`, `@relatİon`, `@ATTRİBUTE`, `@Key` (Kelvin sign) were
added for it.

## Growth

Prism is quadratic on one line of escaped quotes without a closing one: each quote's string
runs over every later `\"` to the end and fails, and the search moves to the next quote. Ours
memoizes the string loop per quote kind (`arff-string-dq`, `arff-string-sq`: where the loop
ends doesn't depend on where it started) and is linear. These are in `test/parity/arff.test.ts`
(`growth`). Repeat units probed by hand (ms, best of 3, tsx, built package; ours at 4k / 16k /
64k characters, Prism at 4k / 16k):

| Unit         | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------------ | ------------------- | -------------- |
| `\"`         | 2.47 / 4.12 / 15.39 | 10.15 / 181.83 |
| `'\"`        | 1.43 / 2.69 / 10.33 | 5.16 / 63.45   |
| `"a\`        | 0.89 / 2.79 / 12.13 | 7.73 / 118.80  |
| `"` + LF     | 0.11 / 0.44 / 1.67  | 0.02 / 0.07    |
| `"%`         | 0.10 / 0.35 / 0.16  | 0.01 / 0.02    |
| `"'%` + LF   | 3.50 / 2.33 / 11.15 | 0.31 / 1.17    |
| `%'"` LF `'` | 0.47 / 1.72 / 11.23 | 0.26 / 1.40    |
| `'\""`       | 0.29 / 1.43 / 8.95  | 0.23 / 0.95    |
| `@data`      | 0.82 / 1.20 / 2.59  | 0.11 / 0.42    |
| `1.1.1.`     | 0.37 / 0.94 / 2.48  | 0.11 / 0.42    |

The mixed units (a string opener followed by a comment opener, an unclosed string of one kind
followed by the other kind) cascade in neither. `check-language`'s growth search: 0 of 524
inputs grow faster than 8x. One run under a load average of ~30 flagged 8 inputs (`"`, `,'%''%'`,
`'a"b'`, …, 8.9x to 37.7x at 5 to 21 ms); measured again at 4k to 1M characters, each grows
4x to 6x per 4x (`"`: 28 ms at 64k, 167 ms at 256k, 520 ms at 1M), and `"` repeated is as fast
as Prism (256k: ours 55 ms, Prism 59 ms). Timer noise at a few milliseconds, not growth.

## Speed

`check-language` (119 real files, 3.9M characters, same process, alternating):
ours 188.6 ms warm, Prism 208.6 ms (ratio 0.9); cold 277 ms against 246.3 ms.

## For a reviewer

- Real code: no RosettaCode language for ARFF; the corpus is the 100 GitHub files in
  `test/corpus/github.json`, 15 distinct scipy test files from `/nix/store` (`test/corpus/arff.txt`)
  and Prism's fixtures. The many `.arff.gz` files under `/nix/store` (scikit-learn's OpenML test
  data) aren't listed: the corpus reads plain files.
- The number matcher reads the character before `from` for its `\b`, as the regex does; the
  string matcher (greedy) searches the whole text with `nextOccurrence` for both quote kinds.
