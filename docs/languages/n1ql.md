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
  The matcher scans the next 32 characters for its opener and for the `*/` before it looks them
  up in the text's tables (see Growth); pieces of 28 to 32 characters put openers and closers on
  both sides of that edge.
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

| Bug                                                                                   | Caught by                                                                |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Without an exponent, `1.5e` gives `1` (backtracking into the second alternative)      | `number[0]`, random input (all three kinds), real files                  |
| `\B\.` holds after a word character (boundary edge)                                   | `number[0]`, random input (all three kinds)                              |
| The exponent's `e` matches only lower case (case folding)                             | `number[0]`, random input (all three kinds), real files                  |
| A line comment ends only at `\n` (line terminators)                                   | `comment[0]`, random input (all three kinds)                             |
| A backslash doesn't escape a `\n` in a quoted body (escape rule; planted in `sql.ts`) | `string[0]`, `identifier[0]`, random input (all three kinds)             |
| Keywords match from `from` inside a word (`\b` at the search start)                   | `keyword[0]`, `boolean[0]`                                               |
| `nearby` (the comment's short scan) skips the last pair before its edge               | `comment[0]`, random input                                               |
| `nearby` says "none" when the text ends within two characters past its edge           | random input (both kinds)                                                |
| `nearby` never falls back to the tables                                               | `comment[0]`, random input (all three kinds), real files                 |
| Keywords of the longest length (12, `MATERIALIZED`) are dropped                       | `keyword[0]`, `boolean[0]`, random input, real files                     |
| A keyword typo (`GOLANG` → `GOLANGS`; `VIEW` → `VIEWS`)                               | the word lists; for `GOLANG` also `keyword[0]`, random input, real files |

A review planted nine more (a keyword typo, the longest keyword dropped, ASCII-only `\s` before
`(`, `function` ignoring `\b` at `from`, a failed string retrying only its own quote, `/*/`
closing on its own `*`, `\B\.\d+\b` without its `\b`, `_` as a non-word character after an
exponent, the operator matcher skipping a character after a word): all caught. The dropped longest
keyword was caught only through `boolean[0]` (the matcher is shared) and the real files, the typo
only through the real files (140 of the 180 keywords were in no piece): the pieces now hold the longest keyword, one letter longer, and
`GOLANG`/`GOLANGS`, and `n1ql.test.ts` compares `KEYWORDS` and the word operators with Prism's
regexes word for word, so a typo in any keyword fails there.

The escape plant was at first caught only by the token tests; pieces with a backslash before
`\n`, `\r\n` and U+2028 now make the matcher tests catch it too. The `\b`-at-`from` plant shows
only in the matcher tests: in a tokenize, a non-greedy pattern runs on its fragment from 0 or
from the end of its last match, which never lies inside a word that could start a keyword.

## Growth

The first growth search (563 inputs) reported one input, a rematch cascade that Prism has too:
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

**Comment closers against quotes** (found by a review; the first search's pieces made no such
unit): a unit with `*/` (or `/*/`) and a quote or backtick, such as `/*/'`, `*/'/`, `/*'/*`,
`'/*/`, `/*/*"a`, `/*"/*`, ``/*`/*``, `*/"/`, `'*/*/`, `/'/*`. The comments alternate with
one-character gaps that hold the quotes; a string from one gap closes inside the next comment and
cuts it, the comment matched again on the cut-off rest ends inside the comment after it, and so on
to the end of the text: every string starts a cascade over the whole rest (`/*/'` at 8k: 667
string matches, 334,001 comment matches). The tokens are Prism's (the cascade's result), so it
stays quadratic, like JSON's `/*/*"a` (AGENTS.md). It was 1.4 to 2x slower than Prism (64k of
`/*/'`: ours 6.3 s, Prism 4.5 s): each of the cascade's comment matches looked `/*`, `--` and
`*/` up in the text's tables (three binary searches). The comment matcher now scans the next 32
characters first (`nearby`) and looks up only when the answer lies further; in a cascade it is
always near. Built package, ms at 4k → 16k → 64k:

| Unit     | Ours before | Ours now        | Prism (same run) |
| -------- | ----------- | --------------- | ---------------- |
| `/*/'`   | 33 → 573    | 11 → 224 → 5460 | 13 → 241 → 7048  |
| `*/'/`   | 34 → 579    | 20 → 308 → 5759 | 21 → 364 → 7245  |
| `/*'/*`  | 22 → 376    | 14 → 217 → 3831 | 14 → 246 → 4697  |
| `'/*/`   | 36 → 590    | 18 → 312 → 5554 | 21 → 373 → 7259  |
| `/*/*"a` | 16 → 279    | 11 → 178 → 2950 | 11 → 176 → 3319  |

(In the "before" run Prism took 19 → 302 ms for `/*/'`: the machine was busier in the second.)
These units are pieces now (`/*/'`, `*/'/`, `/*/*"a`, `'/*/`), so the final growth search
reports it: `scripts/growth.ts n1ql` (final run) lists 42 of 983 inputs. 40 hold a comment
closer and a quote (`/*/'`, `;'/*/`, `/*/*"a`, `'/*/WHERE`, …): ours 8.4x to 24.9x for 4x the
text, Prism 10.8x to 24.4x, at most 263 ms at 16k (Prism 259 ms on the same unit). The other two
are quote mixes like those in the table above (`` '''` ``: ours 13.1x, 642 ms, Prism 34.9x,
3,875 ms; `` `x``" ``: ours 20.4x, 295 ms, Prism 40.7x, 3,663 ms). That is the REVIEW of
`check-language` (which shows the last 12 lines). None is in `n1ql.test.ts`, whose growth cases
must be linear.

The review's `check-language` run also reported `1.`, `-f\n(>` and `a.b(_f(`: noise, linear in
both (16k → 64k, ms ours / Prism: `1.` 12 → 9 / 12 → 9, `-f\n(>` 4 → 16 / 3 → 20, `a.b(_f(` 3 →
14 / 3 → 17); the final run doesn't report them.

Linear here and quadratic in Prism (in `test/parity/n1ql.test.ts`): unclosed quotes before
backslashes (`'\`, `"\`, `` `\ ``, ms at 4k → 16k: ours 1.4 → 5.7, Prism 31 → 491 for `'\`),
through `quotedEnd`'s memo. Comment openers mixed with quotes and no closer (`'--`, `'/*`,
`` `-- ``, `/*'`, `'/*'--`) are linear in both.

## Speed

`check-language` (final run): 99 real files, 84,021 characters: warm ours 4.1 ms, Prism 3.1 ms
(1.31x); cold 27.4 ms against 19.2 ms. `compare-speed.ts` three times each, with and without the
comment matcher's 32-character scan: 1.32x, 1.16x, 1.33x against 1.20x, 1.18x, 1.14x (noise on a
busy machine; the comment matcher runs a handful of times per file). An earlier run, before the
review: warm 7.5 against 5.8 ms (1.28x).

## For a reviewer

- No N1QL files exist on this machine, so `test/corpus/n1ql.txt` lists SQL files (RosettaCode's
  SQL solutions from the main checkout's `.corpus/`, and SQL from `/nix/store`). RosettaCode
  has no N1QL; the real N1QL is GitHub's 14 files and Prism's fixtures.
