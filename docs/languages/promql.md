# PromQL

`src/languages/promql.ts`, from `prism-promql.js` as Obsidian loads it: no other component
changes it, no hook, no other language inside it. The effective grammar
(`scripts/dump-grammar.ts promql 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment` (lookbehind, `m`), `vector-match` (lookbehind; inside `label-key` alias `attr-name`,
`punctuation`), `context-labels` (inside `label-key` alias `attr-name`, `label-value` greedy
alias `attr-value`, `punctuation`), `context-range` (two patterns, both with an inside
`range-duration` alias `number`; the second with a lookbehind), `keyword` (`i`), `function`
(`i`), `number` (`i`), `operator` (`i`), `punctuation`. Only `label-value` is greedy, and only
inside `context-labels`. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`(^[ \t]*)#.*`, `m`): only a `#` with nothing but spaces and tabs before it on
  its line (`a # b` has no comment: `#` isn't punctuation either, it stays text). `^` holds after
  any line terminator (U+2028 and U+2029 too); U+00A0 and `\v` before the `#` don't count as
  spaces. The lookbehind has to start at `from` or later (the `^` of the line, not just the `#`).
- **`vector-match`** (`((?:on|ignoring|group_right|group_left|by|without)\s*)\([^)]*\)`): no `\b`
  and no `i`, so `won(a)` and `xby (a)` are vector matches, `BY (a)` is not. The token is the
  parenthesised list up to the first `)` (line breaks included), and comes before
  `context-labels`: `by (a{b="c"})` makes `(a{b="c"})` a list. The `(` decides: the keyword is
  what ends where the spaces before it start (the six end differently, so at most one).
- **Its `label-key`** (`\b[^,]+\b`): from a `\b` to the last `\b` before the next `,`, so it takes
  spaces and other characters (`a b`, `a.b`, `-c` is `c`); `(` and `)` at the ends fall outside
  the `\b`s.
- **`context-labels`** (`\{[^{}]*\}`): no nested braces; `{{a='}'}` is the token `{a='}` (the
  quote doesn't protect a `}`), which leaves `'}` to the outer patterns.
- **Its `label-key`** (`\b[a-z_]\w*(?=\s*(?:=|![=~]))`): no `i` flag here, so lowercase or `_`
  first (`{A=1}` has no label key), whole words only. `!` alone isn't an operator here
  (`{a ! = 'v'}`: no key).
- **`label-value`** (``(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1``, greedy): all three quotes, a
  backslash escapes anything (line breaks too), a backslash as the last character fails the
  string. Deterministic: the first unescaped quote of the same kind closes. A quote kind whose
  string doesn't close is given up for the rest of the search (each later quote of that kind
  was escaped on the way, so its string runs the same path).
- **`context-range`** (`\[[\w\s:]+\]`): `[1.5m]` and `[$__rate_interval]` are no ranges (the `.`
  and `$`). **`range-duration`** (`\b(?:\d+(?:[smhdwy]|ms))+\b`, `i`): the regex takes units as
  long as it can and then needs a `\b`, so `5m5` and `1mss` are none; `m` before `s` is tried
  alone first but can only succeed as `ms` (`1ms` is one unit, `1mS`, `1MS` too).
- **`offset`** (`(\boffset\s+)\w+`): case-sensitive (`Offset 5m` isn't), one space or more, then
  any word (`offset x` makes `x` a `context-range` with no inner token; `offset -5m` none).
- **`keyword`** (`\b(?:…)\b`, `i`): whole words, so the alternatives' order doesn't matter
  (`count_values`); ASCII folding only (no `u` flag). Keywords come before `function`: `sum(` is a
  keyword.
- **`number`**: `[-+]?` takes the sign before anything (`x-1` is `x`, `-1`); `\b\d+` only at a
  word start (`a1` and `1_000` have none), the fraction is given back whole when what
  follows it fails the `\b` (`1.5x` is `1`, `1.5ex` is `1`), an exponent needs its digits
  (`1e+` none: `\b` before `e` fails), `\B\.\d+` only after a non-word (`a.5` is `5`, `-.5` is
  `-.5`), `0x` hex, `nan` and `inf` in any case as whole words.
- **`operator`**: a lone `=` or `!` is nothing; `<=` before `<`; `and`, `or`, `unless` whole words
  in any case.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`):

| Bug                                                                    | Caught by                                                              |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `number` without giving the fraction back (`1.5x`) (backtracking)      | `number[0]`, random input (all three), real files                      |
| `comment`'s spaces walked back before `from` (lookbehind edge)         | `comment[0]`                                                           |
| `vector-match`'s keyword allowed to start before `from` (lookbehind)   | `vector-match[0]`                                                      |
| a backslash doesn't escape a line break in `label-value` (escape rule) | `label-value[0]`, random input                                         |
| `ms` only with a lowercase `s` (case folding)                          | both `range-duration[0]`, random input (all three)                     |
| comment line starts only after `\n` (line terminators)                 | `comment[0]`, random input with other whitespace, long random input    |
| `label-key` in labels takes an uppercase first letter (no `i` there)   | `label-key[0]`, random input (all three), real files                   |
| `keyword` without its leading `\b`                                     | `keyword[0]`                                                           |
| one memo for `"` and `'` strings                                       | random input (all three; after adding label values of 256+ characters) |
| `vector-match` searching `)` again after each `(` (`indexOf`, no stop) | the `on(` and `ignoring (` growth cases                                |

One plant survived and is equivalent: walking `vector-match`'s spaces back before `from` (the
keyword then has to start before `from` too, which the start check rejects).

The memo plant first survived: `label-value` runs inside a `context-labels` token, and memoized
scans only run on texts of 256 characters or more, so the pieces now include label matchers of
that length, with an unclosed quote of one kind over a closing string of another.

## Growth

`scripts/growth.ts promql 8 400`: 0 of 612 inputs grow faster than 8x. By hand (best of three,
built package, ms):

| Input                      | Ours 16k / 64k / 256k | Prism 16k / 64k |
| -------------------------- | --------------------- | --------------- |
| `by(` repeated (no `)`)    | 2.5 / 9.6 / 44.7      | 58 / 919        |
| `on(` repeated             | 1.5 / 4.5 / 45.2      | 50 / 820        |
| `(on` repeated             | 0.9 / 4.1 / 34.3      | 49 / 786        |
| `ignoring (` repeated      | 1.3 / 1.9 / 11.9      | 15 / 217        |
| `{` + `"\` repeated + `}`  | 1.5 / 3.0 / 18.1      | 242 / 3500      |
| `{` + `'\` repeated + `}`  | 0.5 / 2.4 / 11.1      | 164 / 2544      |
| `{` + `"'\` repeated + `}` | 6.1 / 12.7 / 59.1     | 65 / 969        |

Prism is quadratic on both: its `vector-match` regex scans `[^)]*` to the end from every keyword
before a `(` (ours stops at the first `(` without a `)` after it, found by lookup), and
`label-value` scans every escaped quote's string to the end (ours: memoized per quote kind, and
a kind that fails is given up). The first four are in `test/parity/promql.test.ts` as growth
cases; the label values can't be (they need one `{…}` around the whole repeated text). Also
probed, all linear in both: `{"'}`, `{a="`, `{a='"b=`, ``{`"'a!~``, `"{`, `{'}"`, `a#`,
`\n #`, `[a `, `[5m`, `offset `, `1.1`, `-`, `{a`, `1m1`, `by (` + `a ` / `, ` repeated. No
rematch cascade: the only greedy pattern is inside `context-labels`, and its only earlier
pattern is `label-key`, which a string can swallow but whose rematch is local.

## Speed

`scripts/check-language.ts promql`: 61 files, 182,736 characters, warm ours 6.4 ms, Prism 5.0 ms
(ratio 1.27); cold 45.5 ms against 21.7 ms.

## For a reviewer

- The corpus is GitHub's 54 files (`test/corpus/github.json`) and Prism's 7 fixtures:
  RosettaCode has no PromQL and no PromQL files were found on this machine
  (`test/corpus/promql.txt` lists none).
- `label-value`'s memo runs only for a `{…}` of 256 characters or more (a token's inside text is
  its own text for the index); shorter label lists scan plainly, which is linear per string.
