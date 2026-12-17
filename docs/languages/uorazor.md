# uorazor

`src/languages/uorazor.ts`: prism-uorazor.js (UO Razor Script) as Obsidian loads it. No other
component changes it and it requires none; the effective grammar (`scripts/dump-grammar.ts
uorazor 3`) is prismjs 1.30.0's file. Prism knows it as `uorazor` only. No hooks. The only inside
grammar is `string`'s own (`punctuation`), not another language's.

The grammar is Twig's tail (`tag-name`, `delimiter`, `string`, `number`, `operator`,
`punctuation` are the same regexes as prism-twig.js's) behind two greedy comment patterns and
four word lists. Unlike Twig, `string` is **greedy** here, and uorazor has no markup-templating
hooks, so `tag-name` and `delimiter` only see fragments (the text between tokens). The matchers
are copied from `twig.ts`, not imported, so that no other language's file changes (they are
module-private there); the string matcher differs (greedy: it jumps from quote to quote by
lookup).

## Prism quirks reproduced

- `comment-hash` (`#.*`) and `comment-slash` (`\/\/.*`) are greedy and come first: a `#` or `//`
  anywhere, also inside what looks like a string, starts a comment to the end of the line (`.`
  stops at LF, CR, U+2028, U+2029). A string that opens before it then swallows it (rematch, see
  Growth): `'#'` is a string, `# 'a'` a comment.
- `string` (`("|')(?:\\.|(?!\1)[^\\\r\n])*\1`, greedy): a backslash takes any character but a line
  terminator (`.`), so `'\` + U+2028 fails while a bare U+2028 inside the string is fine; a CR or
  LF ends it unclosed. The first quote the body reaches closes it. A quote that doesn't close is
  passed over and the next one (of either kind) is tried. Inside, `^['"]|['"]$`.
- `source-layers` has the `i` flag (without `u`): only ASCII letters fold, so `SELF`, `Red` match
  but `ſelf` (U+017F, which upper-cases to `S`) and `nec` + U+212A (Kelvin sign, which lower-cases
  to `k`) do not. Alternatives in order, each needing `\b` after it: `friendly` is found after
  `friend` fails; `friends` is nothing.
- `source-commands`, `function`, `keyword`, `boolean` are case-sensitive (`Cast` is plain text).
  Since `source-layers` and `source-commands` come before `keyword`, `function` etc., a word on
  two lists takes the first list's type.
- `tag-name` (`(^\{%-?\s*)\w+`, lookbehind, alias `keyword`) and `delimiter`
  (`^\{[{%]-?|-?[%}]\}$`, alias `punctuation`): no `m` flag, not greedy, so `^`/`$` are the edges
  of the fragment being matched: the start of the code, or right after a comment or string token
  (`"x"{% a` gives the tag name `a`). From 0 only for `^`; the end alternative starts at the `-`
  before `%}`/`}}` if there is one.
- `number`: the hex alternative has no `\b` after it (`0xfg` is `0xf`); `0x` without a hex digit
  is `0`; `1.`, `1.e5`, `.5` (no word character before the dot); `1e`/`1e+` back off to `1`.
  Inside a word nothing matches.
- `operator[0]` (`(\s)(?:and|…|starts with)(?=\s)`, lookbehind): any `\s` before and after (also
  U+00A0, U+2028); the spaces inside `ends with`, `same as`, `starts with` are one ASCII space.
  `and`, `not`, `or` are keywords first, so only `in`, `is`, `matches`, `b-and`, … reach it.

## Planted bugs

Each was planted alone (from a saved copy of the module, restored by `cp`) and caught by
`test/parity/uorazor.test.ts`:

| Planted bug                                                                      | Caught by                                    |
| -------------------------------------------------------------------------------- | -------------------------------------------- |
| exponent `1e+` keeps the `e+` instead of backing off to `1` (backtracking)       | `number[0]`, random, whitespace, long random |
| word operator's lookbehind space may start one before `from` (lookbehind edge)   | `operator[0]`                                |
| a backslash before U+2028 accepted in a string (only LF ends `\\.`: escape rule) | `string[0]`, random, whitespace, long random |
| case folding with `toLowerCase` (Kelvin sign folds onto `k`: case-folding rule)  | `source-layers[0]`, random inputs            |
| a bare U+2028 ends a string (it doesn't: only CR and LF: line-terminator rule)   | `string[0]`, random, whitespace, long random |
| no `\b` after a case-insensitive word (`friends` would be `friend`)              | `source-layers[0]`, random, real files       |

The case-folding bug needed the pieces `necK` / `NECK` (added).

## Growth

`check-language`'s growth search flags a different handful of inputs on each run, all at 5-10 ms
(where timer and GC noise decide the ratio) and all with Prism at a similar ratio. First run: `" is
script"` 8.1x, `"endfor\n"` 9.1x, `","` 9.3x; second run: `" same as {%if%}a"` 8.9x, `"{% é
%}maxweightFriendLy"` 11.0x, `"\\'# 'a"` 8.1x, `" matches "` 9.9x, `" inpoisoned\""` 9.5x. Measured
on the build at 16k / 64k / 256k / 1M characters, every one of them is linear (ms):

| Unit repeated                | 16k | 64k  | 256k | 1M  |
| ---------------------------- | --- | ---- | ---- | --- |
| `","`                        | 1.4 | 12.7 | 56   | 258 |
| `" is script"`               | 4.9 | 4.6  | 24   | 144 |
| `"endfor\n"`                 | 0.9 | 3.1  | 17   | 89  |
| `" same as {%if%}a"`         | 6.2 | 14.9 | 56   | 301 |
| `"{% é %}maxweightFriendLy"` | 1.6 | 5.2  | 26   | 119 |
| `"\\'# 'a"`                  | 6.0 | 30.2 | 141  | 580 |
| `" matches "`                | 1.7 | 6.0  | 31   | 133 |
| `" inpoisoned\""`            | 1.1 | 5.2  | 26   | 112 |

Rematch cascades probed by hand (a string opener with a comment opener inside, quotes of both
kinds, unclosed strings). Prism is quadratic on them, ours linear (16k → 64k characters, ms):

| Unit repeated | Ours     | Prism       |
| ------------- | -------- | ----------- |
| `'#'`         | 57 → 191 | 231 → 1,418 |
| `"//"`        | 19 → 72  | 105 → 1,096 |
| `"#"'`        | 16 → 84  | 57 → 834    |
| `"'#'"`       | 11 → 61  | 40 → 579    |
| `'"#"'`       | 10 → 64  | 38 → 544    |
| `'#' `        | 18 → 61  | 52 → 699    |
| `"\`          | 18 → 54  | 266 → 3,575 |
| `# '` LF `'`  | 9 → 33   | 11 → 138    |

All of them are `growth()` cases in `test/parity/uorazor.test.ts`. No input was found where ours
is superlinear.

`"` + LF repeated (unclosed strings, one per line) is linear but slow in absolute terms (ours 7 ms
at 16k characters, Prism 0.3 ms): each quote is tried and fails at the line break.

## Speed

From `check-language` (7 files, 1,726 characters: Prism's fixtures only), two runs:
`{"coldMs":{"ours":4.4,"prism":14},"warmMs":{"ours":1,"prism":0.8},"warmRatio":1.31}` and
`{"coldMs":{"ours":22.1,"prism":5.7},"warmMs":{"ours":0.6,"prism":0.8},"warmRatio":0.69}`. The
corpus is tiny, so these are close to noise; warm is within 2x of Prism.

## For a reviewer

- **Corpus is thin**: UO Razor scripts aren't on RosettaCode, in `test/corpus/github.json`, or on
  this machine; the corpus is Prism's 7 fixtures (gate: REVIEW). Random pieces (whole script lines
  among them) carry the parity weight.
- The Twig matchers are duplicated rather than shared, to keep this a one-module change.
