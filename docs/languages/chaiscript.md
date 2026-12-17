# chaiscript

`src/languages/chaiscript.ts`: prism-chaiscript.js as Obsidian loads it. It extends clike,
replaces `string`, `class-name`, `keyword`, `number` and `operator`, inserts `parameter-type`
before `operator` and `string-interpolation` before `string`. No other component modifies it, and
it has no hook. The effective grammar (`scripts/dump-grammar.ts chaiscript 3`) is prismjs
1.30.0's file. Prism knows it only as `chaiscript`.

## Reused

- `comment[0]`, `comment[1]`, `boolean[0]`, `function[0]` and `punctuation[0]` are clike's
  patterns (`extend` copies the regexes): `clikeMatchers`.
- `number[0]` is `Prism.languages.cpp.number` (the same object: greedy, `i` flag):
  `cppMatchers.number` with `greedy: true`.
- No other file changed apart from `registry.ts` (generated). clike's string body
  (`quotedEnd`) is not reused: ChaiScript's strings take line breaks and have no `\r\n` rule.

Inside grammars: `string-interpolation` > `interpolation` > `interpolation-expression` is
ChaiScript itself (`expression.inside = chaiscript`, as V and Dart do).

## Prism quirks reproduced

- `string-interpolation` (`(^|[^\\])"(?:[^"$\\]|\\[\s\S]|\$(?!\{)|\$\{…\})*"`, greedy): every
  character has exactly one way to be taken, so a failed step fails the string at that quote and
  the search moves on to the next quote. The body takes line breaks (multi-line strings). A `${`
  must be closed by a brace group at most three levels deep (`${ { {} } }` is fine, one more `{`
  fails the string); inside the braces quotes are plain characters (`"${ "in" }"` is one string).
  `$` not before `{` is a plain character.
- `string` (single quotes, greedy): any escape (`\\[\s\S]`), line breaks included; no
  interpolation.
- Both string lookbehinds need a non-backslash before the quote at `from` or later (or the start
  of the text): `\"…"` starts at the second quote.
- `interpolation` (`((?:^|[^\\])(?:\\{2})*)\$\{…\}`, not greedy): an odd run of backslashes before
  `$` escapes it, an even one doesn't, consistent with the string body's escapes.
- `interpolation-expression` (`(^\$\{)[\s\S]+(?=\}$)`) needs at least one character: `"${}"` has
  an interpolation of two punctuation tokens and no expression.
- `class-name[0]` (`(\bclass\s+)\w+`): no `\b` after `class`, but `\s+` needs a space
  (`classX y` gives nothing). `class-name[1]` (`(\b(?:attr|def)\s+)\w+(?=\s*::)`): spaces may come
  before `::` (`def Rect ::area`); `def Rect:` gives nothing.
- `parameter-type` (`([,(]\s*)\w+(?=\s+\w)`, alias `class-name`): any word after `,` or `(` that is
  followed by space and a word character, not only in a `def` (`f(a b)`, `, x y`).
- `operator` comes before `punctuation` and has `:[:=]?`, so every `:` is an operator (`::` and
  `:=` too); `punctuation`'s `:` never matches. `` `[^`\r\n]{1,4}` `` takes U+2028 and U+2029 (not
  in the class), but not `\r` or `\n`; five characters between backticks give no operator.
- `//` after `:` is no comment (clike's `[^\\:]`).

## Planted bugs

Each bug was planted alone in a copy of `chaiscript.ts` (or `cpp.ts` for the reused number), the
suite (`test/parity/chaiscript.test.ts`) run, and the file restored from the copy (`cp`):

| Bug                                                                       | Caught by                                                                                                            |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| operator: a backtick operator takes 5 characters (backtracking)           | `operator[0]`, random tokens (all three kinds)                                                                       |
| strings: the lookbehind character may lie before `from` (lookbehind edge) | `string-interpolation[0]`, `string[0]`, random tokens                                                                |
| interpolation: one backslash before `$` counts as even (escape rule)      | `interpolation[0]`, random tokens (all three kinds)                                                                  |
| operator: `\r` allowed between backticks (line terminators)               | first only the whitespace/long random inputs; after adding `` `a\rb` ``, `` `\r` ``, `` `\r\n` ``: `operator[0]` too |
| brace group: four levels allowed                                          | `string-interpolation[0]`, `interpolation[0]`, random tokens                                                         |
| single-quoted string: a backslash escapes nothing (escape rule)           | `string[0]`, random tokens (all three kinds)                                                                         |
| class-name[1]: one `:` is enough after the name                           | `class-name[1]`, random tokens (all three kinds)                                                                     |
| cpp number: only lower-case `0x`/`0b` (case folding, `cpp.ts`)            | survived at first; after adding `0X1f`, `0B11`, `0XA.8P3`, …: `number[0]`, random tokens                             |

A first "escape rule" plant (a backslash at the very end of the text steps past the end) was
equivalent: the next step fails the string as well.

## Growth

The final `check-language.ts` run flags 4 of 611 inputs, all four Prism's number/string
cascades below (Prism 48x to 58x, ours 16x to 17x). Earlier runs (other random pairs) also
flagged a dozen inputs
at 8x to 20x; all are many-token inputs where Prism shows the same ratio. Measured again at 16k,
64k, 256k and 1M characters they are linear for both (e.g. `""1.5`: ours 15 / 24 / 266 ms, Prism
32 / 118 / 547 ms; `f(x)`: ours 8 / 48 / 255 ms, Prism 6 / 40 / 193 ms); the ratios come from the
garbage collector and timer resolution at a few milliseconds. Repeated backslash-quote units
(`"\`, `'\`, `\"`) are linear but 5x to 10x slower than Prism's native regex scans (1M
characters: ours 100 to 200 ms, Prism 12 to 38 ms), every non-greedy pattern scanning the one
large fragment once.

Probes by hand (units mixing openers of different greedy kinds, unclosed constructs, brace
groups, 4k to 64k characters):

Prism is quadratic and ours is linear for these (16k, then 64k characters); they are
`growth("chaiscript", …)` cases:

| Unit         | Ours          | Prism           |
| ------------ | ------------- | --------------- |
| `"/*`        | 2.7 / 17.1 ms | 53.8 / 627.9 ms |
| `'/*`        | 2.3 / 12.9 ms | 47.3 / 695.6 ms |
| `"//"` + LF  | 5.0 / 14.6 ms | 22.3 / 257.3 ms |
| `'//'` + LF  | 2.5 / 10.5 ms | 27.0 / 403.2 ms |
| `'"`         | 2.5 / 13.1 ms | 28.4 / 407.7 ms |
| `'"/*`       | 2.9 / 3.8 ms  | 28.2 / 394.6 ms |
| `"${'/*`     | 1.4 / 6.0 ms  | 106.6 / 1674 ms |
| `"${ "/*" }` | 3.7 / 23.1 ms | 29.3 / 413.0 ms |

Prism's own rematch cascades (clike's family, as in V and C): a block comment that ends inside
the next unit's string or comment. Quadratic in both (4k, then 16k characters); the tests check
that the tokens are Prism's, no timing:

| Unit         | Ours          | Prism        |
| ------------ | ------------- | ------------ |
| `'/*/'`      | 19 / 385 ms   | 23 / 326 ms  |
| `"/*/"`      | 42 / 358 ms   | 19 / 343 ms  |
| `*/*"`       | 55 / 667 ms   | 28 / 489 ms  |
| `*/*'`       | 30 / 922 ms   | 28 / 644 ms  |
| `"//*/` + LF | 94 / 1242 ms  | 81 / 1402 ms |
| `'//*/` + LF | 143 / 1563 ms | 98 / 1172 ms |

A second family, found by the growth search: C++'s `number` (greedy, `'` as a digit separator)
or a single-quoted string runs into the next unit's string, swallows it, and the rematch finds the
next string overlapping the one after it, to the end of the text; every number starts such a
cascade again. Prism grows worse than quadratically here (about 7x per doubling), ours
quadratically (4x per doubling: the engine replays each cascade step at constant cost). 2k / 4k /
8k / 16k characters; tokens checked against Prism's, no timing test:

| Unit           | Ours                       | Prism                          |
| -------------- | -------------------------- | ------------------------------ |
| `1E5'`         | 12.9 / 55.7 / 205 / 845 ms | 45.8 / 325 / 3,060 / 22,774 ms |
| `\|\|1'000fun` | 8.7 / 34.0 / 133 / 326 ms  | 22.7 / 137 / 708 / 4,904 ms    |
| `#:=1'000`     | 8.5 / 26.9 / 109 / 480 ms  | 20.4 / 134 / 975 / 7,537 ms    |
| `catch'\""`    | 4.0 / 5.5 / 22.8 / 92 ms   | 4.8 / 27.5 / 184 / 1,377 ms    |

Making these linear would need a stage that reproduces the cascade's result without replaying
it (as for JSON's `/*/*"a`); not done here.

Brace groups are scanned once per `${` (memoized by start, `chaiscript-brace`), string bodies
once per position (`chaiscript-dq`, `chaiscript-sq`); quotes are found by lookup
(`nextOccurrence`). Unclosed brace groups (`"${x`, `"${ {`, `"${{{{`, `${"`) are linear.

## Speed

`check-language.ts`: `{"language":"chaiscript","files":39,"chars":8103,"coldMs":{"ours":8.5,"prism":4.8},"warmMs":{"ours":1.1,"prism":1},"warmRatio":1.18}`

The corpus is small (39 files, 8,103 characters: the GitHub files and Prism's fixtures), so a
warm pass takes 1 to 2 ms and `compare-speed.ts`'s ratio swings between runs (1.5 to 5.2 seen).
With 200 alternating passes instead of 6, the best warm pass is ours 1.06 ms, Prism 0.80 ms
(1.32x).

## For a reviewer

- There are no ChaiScript files on this machine and no RosettaCode category: the real code is the
  31 GitHub files and Prism's 8 fixtures (small files). The random fuzzing carries most of it.
