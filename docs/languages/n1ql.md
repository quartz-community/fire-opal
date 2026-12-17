# N1QL

`src/languages/n1ql.ts`, from `prism-n1ql.js` (Couchbase's SQL; no other component changes it,
no hook). Token types in Obsidian's order: `comment`, `string`, `identifier` (the three greedy
ones), `parameter`, `keyword`, `function`, `boolean`, `number`, `operator`, `punctuation`. No
inside grammars, no aliases, no lookbehinds.

The quoted bodies (`string`, `identifier`) are SQL's: `quotedEnd` from `sql.ts` (imported as is,
no change to that file), the same scan with its memo.

## Prism quirks reproduced

- **Character classes are JavaScript's** (no `u` flag): `\w` and `\b` are ASCII, `\s` is
  ECMAScript's. The `i` flag folds ASCII letters only, so `ſ` or the Kelvin sign never make a
  keyword. Every keyword, boolean and word operator is made of `\w` characters and framed by
  `\b`, so a match is always a whole run of word characters: the matchers look the run up
  (lower-cased) instead of trying the alternatives in order (`AS` before `ASC`, `IN` before
  `INNER` decide nothing).
- **`comment`** (`\/\*[\s\S]*?(?:$|\*\/)|--.*`, greedy, no `m`): an unclosed `/*` runs to the end
  of the text (`$` is the text's end), `/*/` isn't closed by its own `*`. `---` and `x--` start
  line comments; `.` stops at `\n`, `\r`, U+2028 and U+2029.
- **`string`** (`(["'])(?:\\[\s\S]|(?!\1)[^\\]|\1\1)*\1`) and **`identifier`**
  (`` `(?:\\[\s\S]|[^\\`]|``)*` ``): a backslash takes any one character (a line break too), a
doubled quote is part of the body; at the end of the text without a closing quote the regex
gives back the last doubled quote and closes on its first half (`'x''`is the string`'x'`). A
quote that can't open a string is skipped and the next one (of either kind) is tried. No
lookbehind, unlike SQL: `@'x'`and`\'x'` are strings.
- **`function`** (`\b[a-z_]\w*(?=\s*\()`, `i`): a whole word (backtracking `\w*` leaves a `\w`
  before the lookahead), not starting with a digit; any `\s` (U+00A0, line breaks) before `(`.
  Keywords run first, so `SELECT(` is a keyword, while `count (` is a function.
- **`number`**: the exponent form `(?:\b\d+\.|\B\.)\d+e[+\-]?\d+\b` needs digits after the
  point; when it fails, `\b\d+(?:\.\d*)?` takes `1.5` of `1.5e3x` and `1.` of `1.e5`. `\B\.`
  means no word character before the point (`x.5` has no number `.5`, but `5` is one: the `.`
  makes a boundary).
- **`operator`**: `!` and `|` alone are no operators (`!=`, `||` are); `<>`, `<=`, `>=`, `==`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                   | Caught by                                                    |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Without an exponent, `1.5e` gives `1` (backtracking into the second alternative)      | `number[0]`, random input (all three kinds), real files      |
| `\B\.` holds after a word character (boundary edge)                                   | `number[0]`, random input (all three kinds)                  |
| The exponent's `e` matches only lower case (case folding)                             | `number[0]`, random input (all three kinds), real files      |
| A line comment ends only at `\n` (line terminators)                                   | `comment[0]`, random input (all three kinds)                 |
| A backslash doesn't escape a `\n` in a quoted body (escape rule; planted in `sql.ts`) | `string[0]`, `identifier[0]`, random input (all three kinds) |
| Keywords match from `from` inside a word (`\b` at the search start)                   | `keyword[0]`, `boolean[0]`                                   |

The escape plant was at first caught only by the token tests; pieces with a backslash before
`\n`, `\r\n` and U+2028 now make the matcher tests catch it too. The `\b`-at-`from` plant shows
only in the matcher tests: in a tokenize, a non-greedy pattern runs on its fragment from 0 or
from the end of its last match, which never lies inside a word that could start a keyword.

## Growth

The first growth search (563 inputs) reported one input, a rematch cascade that Prism has too
(the final run, 570 inputs from the final pieces, reports none):
`` END'x''` `` repeated (ours 21.2x for 4x the text, 239 ms at 16k; Prism 20.5x, 550 ms). Probed
by hand, every unit that mixes the three greedy openers (`'`, `"`, `` ` ``) so that each kind's
match overlaps the other kinds' tokens is quadratic in both, and worse in Prism (ms at 4k → 16k):

| Unit           | Ours              | Prism              |
| -------------- | ----------------- | ------------------ |
| `` '"` ``      | 63 → 1029 (16.3x) | 131 → 7117 (54.5x) |
| `` `'" ``      | 76 → 1233 (16.1x) | 177 → 7555 (42.8x) |
| `` 'x''` ``    | 37 → 572 (15.7x)  | 40 → 2385 (59.1x)  |
| `` "x""` ``    | 26 → 679 (26.0x)  | 64 → 2858 (45.0x)  |
| `` `a``' ``    | 18 → 317 (18.0x)  | 53 → 2274 (42.8x)  |
| `` END'x''` `` | 21 → 284 (13.8x)  | 29 → 940 (32.2x)   |

Each string swallows identifiers (and the reverse) and the earlier greedy types are matched again
on the rest of the text: the cascade itself is quadratic (the same kind as SQL's
`` `a``b`>=''' ``, recorded in AGENTS.md). A profile at 16k shows the time in the engine's
`matchGrammar` and the garbage collector, plus the matchers' constant-time lookups
(`nextOccurrence`) repeated once per rematch, not in any scan that could be memoized.

Linear here and quadratic in Prism (in `test/parity/n1ql.test.ts`): unclosed quotes before
backslashes (`'\`, `"\`, `` `\ ``, ms at 4k → 16k: ours 1.4 → 5.7, Prism 31 → 491 for `'\`),
through `quotedEnd`'s memo. Comment openers mixed with quotes (`'--`, `'/*`, `` `-- ``,
`/*'`, `'/*'--`) are linear in both.

## Speed

`check-language` (final run): 99 real files, 84,021 characters: warm ours 7.5 ms, Prism 5.8 ms
(1.28x); cold 107 ms against 70.6 ms (an earlier, less loaded run: 4.4 against 3.6 ms, 1.23x).

## For a reviewer

- No N1QL files exist on this machine, so `test/corpus/n1ql.txt` lists SQL files (RosettaCode's
  SQL solutions from the main checkout's `.corpus/`, and SQL from `/nix/store`). RosettaCode
  has no N1QL; the real N1QL is GitHub's 14 files and Prism's fixtures.
