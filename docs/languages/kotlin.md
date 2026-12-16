# kotlin

`src/languages/kotlin.ts` is prism-kotlin.js as Obsidian loads it. It extends clike, deletes
clike's `class-name` and `string`, inserts `string-literal` and `char` (before `string`),
`annotation` (before `keyword`) and `label` (before `function`). No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts kotlin 3`) is the same as
prismjs 1.30.0's file. Prism knows it as `kotlin`, `kt` and `kts`.

## Reused from clike

`comment[0]`, `comment[1]`, `boolean[0]` and `punctuation[0]` are clike's patterns (`extend`
copies them, and the regexes are the same), so `kotlin.ts` uses `clikeMatchers` for them. Kotlin's
inside grammars (the two string literals and `interpolationInside`) are its own, so there is no
shared grammar object to check. No other file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`string-literal` is not greedy.** Both patterns run on the text between tokens, after the
  comments. A `//` or `/*` inside a string is still a comment, and it cuts the string:
  `"a // b"` gives the comment `// b"`, and the `"a ` before it is no string (it has no closing
  quote in its fragment).
- `string-literal[0]` (`"""…"""`, lazy) closes at the first `"""` its units reach. A `$` is a unit
  alone unless a `{` follows it. Then `\{[^{}]*\}` has to close at the next brace: `"""${{}"""` is
  no string, and the search moves on to the next `"""`. `""""` is no string. An unclosed `"""`
  leaves `""` (an empty single-line string) to `string-literal[1]`.
- `string-literal[1]`: a backslash takes any character but a line terminator (`.`), so a
  backslash before U+2028 fails the string, and so does a bare CR or LF. A bare U+2028 is fine.
  `"${"x"}"` is one string: the braces may hold quotes and line breaks.
- `interpolation` (`i` flag without `u`): `$` and an ASCII letter or `_` (`$A`, `$_x1`), or
  `${…}` with no brace inside. `$1` and `$é` are not interpolations. In a single-line string the
  `$` needs an even run of backslashes before it (`"\\$a"` interpolates, `"\$a"` doesn't). The
  run is counted to the start of the token's text.
- `interpolation-punctuation` is `^\$\{?|\}$` with no `m` flag. It runs on the interpolation's
  text and then on each fragment left over, so `${$a}` gives three punctuation tokens: `${`, the
  `$` that starts the fragment `$a}`, and `}`. The expression is `a`.
- `char`: exactly one unit. After a backslash, `.` is tried first (`'\u'` is a char), then `u`
  and up to four hex digits, all of them (`'ሴ5'` is no char).
- `annotation` (`\B@(?:\w+:)?(?:[A-Z]\w*|\[[^\]]+\])`): the `\w+:` prefix is tried first. If
  the name after it fails, the name right after the `@` is tried: `@Foo:bar` is `@Foo`,
  `@get:rule` is nothing (`get` is then a keyword, which comes before `label`). `[A-Z]` has no `i` flag. `@[]` is no
  annotation. `x@A` has a word character before the `@`, so it is a label (`x@`), not an
  annotation.
- `keyword` has the lookbehind `(^|[^.])`, so a keyword right after a `.` (`a.get`, `..is`) is
  not one. Because the pattern is not greedy, the lookbehind character has to be in the same
  fragment: a keyword right after a string or comment token is only a keyword at the fragment's
  start (`^`).
- `label` (`\b\w+@|@\w+\b`): `loop@` and `@loop`; `a@b` is `a@` then the `b` is left.
- `function[0]` takes a backticked name (`` `a b`( ``; `[^\r\n`]+`allows U+2028) or a whole word
before`\s*\(`. `function[1]`(lookbehind`\.`) takes a name after a `.`before`\s*\{`
(`.let {`, `` .`f g`{ ``). It has no `\b`, so `.1{` is a function too. Both are greedy, so a
backticked name swallows the comment openers inside it (`` `/*`( ``).
- `number`: every alternative ends with a word character, so the closing `\b` needs a non-word
  character after it. The only way back is dropping the fraction, which leaves the `.`: `1.5x` and
  `1.5_` give `1`. `1e5x`, `1Lx`, `0xFF_` and `0b12` give nothing (`0b12` is not even `0`, since
  `\b` is missing after it). `1l` is not a number (only `[fFL]`). There is no leading-dot form:
  `.5` is punctuation and `5`.
- `operator`: `?:`, `::`, `!!`, `!==`, `->`, `..` and the words `and inv or shl shr ushr xor`.
  A lone `&` or `|` is nothing, and a lone `.` is punctuation. `!!=` is `!!` then `=`. `:::` is
  `::` then `:`.

## Planted bugs

Each bug was planted alone in a copy of `kotlin.ts`, then the suite (`test/parity/kotlin.test.ts`)
was run and the file restored from the copy (`cp`):

| Bug                                                                                | Caught by                                             |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------- |
| number: no fallback to the number without its fraction (`1.5x`; backtracking)      | `number[0]`, random tokens (all kinds)                |
| keyword: the lookbehind character may lie before `from` (lookbehind edge)          | `keyword[0]`                                          |
| single-line string: a backslash before U+2028 escapes it (escape, line terminator) | `string-literal[1]`, random tokens (all kinds)        |
| interpolation: `[a-z_]` without `i` folding (case folding)                         | both `interpolation[0]`, random tokens, real files    |
| single-line interpolation: an odd run of backslashes before `$` (escape rule)      | `string-literal[1] > interpolation[0]`, random tokens |
| char: a CR as the unit (line terminator)                                           | `char[0]`, random tokens (all kinds)                  |
| annotation: no fallback to the name without the `\w+:` prefix (backtracking)       | `annotation[0]`, random tokens (all kinds)            |
| label: `\b` before the word not checked when the word reaches `from` (lookbehind)  | `label[0]`                                            |

All were caught on the first run, so no pieces had to be added. The two lookbehind-edge bugs are
caught only by the matcher tests: the engine's non-greedy patterns always start at 0 in their
fragment, so tokens can't show them.

An independent review planted nine more, all caught by the suite as it was: `${` without its `}`
taken as a lone `$`; `\u` with five hex digits; `interpolation-punctuation` missing a `}` at
`from` (`${}`); U+2028/U+2029 ending a backticked name; a `^` start accepted for a single-line
interpolation when `from > 0`, and `\B` of `annotation` ignoring the character before `from`
(both caught only by the matcher tests); a function lookahead with ASCII whitespace only; `1e+`
keeping the exponent with no digits; and `function[1]` refusing a word that starts with a digit.

With the string scans memoized on the whole text (Growth), two more: `inFragment` taking an end
exactly at the fragment's end as a failure (`<` for `<=`: caught by both string patterns' matcher
tests and the random tokens), and taking an end after the fragment as the fragment's (caught by
the random tokens, short and long, and the real files). With the memo on the fragment again, the
growth cases `"""}${` and `}${"""` fail (about 20x for 4x the text).

## Growth

`check-language.ts`'s growth search flagged none of its 772 inputs. A search by hand over all pairs
of 22 atoms, and over triples ending in an opener (4,770 units, ours only, 4k to 16k characters),
flagged three. Probes by hand (units that mix openers of different greedy kinds) found more. All
of them belong to two families, and all are quadratic in Prism too. Times from 4k to 16k
characters, ours then Prism, with tokens equal at 1, 2, 7 and 300 repetitions:

| Family                                                                    | Unit repeated  | Ours          | Prism         |
| ------------------------------------------------------------------------- | -------------- | ------------- | ------------- |
| line comment swallows a block comment (clike's)                           | `*/` LF `//`   | 17.9x, 390 ms | 16.8x, 298 ms |
|                                                                           | `//*/` LF      | 18.8x, 403 ms | 17.4x, 324 ms |
|                                                                           | LF `//*/`      | 18.8x, 393 ms | 17.0x, 328 ms |
| backticked function name swallows a block comment ending in the next unit | `` `/*/`( ``   | 17.1x, 468 ms | 16.2x, 443 ms |
|                                                                           | `` `//*/ `` LF | 17.4x, 279 ms | 17.0x, 225 ms |
|                                                                           | `` `//*/`( ``  | 18.5x, 197 ms | 16.7x, 147 ms |
|                                                                           | ``.`/*/`{``    | 16.8x, 346 ms | 16.3x, 385 ms |
|                                                                           | `` `/*/(`( ``  | 16.9x, 345 ms | 16.4x, 330 ms |

These are Prism's own rematch cascades, the same ones `docs/languages/clike.md` and
`docs/languages/go.md` record. In Kotlin the greedy pattern that starts before the block comment is
`function`'s backticked name (Go has a raw string there, clike a string). Kotlin's `char` is a
single unit, so clike's `'/*/'` family doesn't exist here (`'/*/'` is linear: 2.8x). The engine
follows Prism's algorithm step by step, so it is as quadratic as Prism, at 0.9x to 1.3x Prism's
time at 16k characters. At 32k (built package): `` `/*/`( `` 2,073 ms against Prism's 1,795 ms
(1.15x), `*/` LF `//` 1,734 ms against 1,300 ms (1.33x). A review on a busier machine measured
1.9x to 2.1x at 32k (3,529 against 1,772 ms, 2,981 against 1,434 ms); neither overflowed the
stack. A fix would need a single-pass stage that reproduces the cascades' result. `CASCADES` in
`test/parity/kotlin.test.ts` checks the tokens at 1, 2, 5 and 300 repetitions, with no timing
test.

Prism is quadratic and ours is linear for these (4k to 16k characters, ours then Prism). They are
`growth("kotlin", …)` cases (from 16k characters, under 8x for 4x the text):

- `` `/*`( ``: 1.7x / 14.2x (Prism 53 ms at 16k)
- `` `//`( ``: 2.3x / 13.7x (44 ms)
- ``.`/*`{``: 2.9x / 14.9x (106 ms)
- ``/*`(*/`(``: 4.1x / 11.5x (17 ms)
- `` `(/*`(*/ ``: 3.9x / 11.4x (17 ms)
- `"'`: 2.5x / 13.0x (29 ms)
- `@[`: 2.5x / 15.5x (66 ms)
- `"""}${` and `}${"""`: 4.0x / 15.8x (Prism 63 ms at 16k, 253 ms at 32k; ours 36 and 71 ms). The
  same family: `"""a}${` (Prism 210 ms at 32k, ours 60 ms) and `"""}}${` (226 ms, ours 35 ms).
  `string-literal[1]` matches the empty `""` of each `"""` (the multi-line string fails at the
  unclosed `${` at the end), and each match leaves a new fragment. From that fragment's first `"`
  the single-line scan runs through every closed `${…}` to the last `${` and fails. Both string
  scans were memoized on the fragment, a new memo for every fragment, so each scan was O(n) again
  (a review found it with a search over pairs and triples of 20 greedy-opener atoms; ours took
  557 ms at 16k and 2,566 ms at 32k, quadratic like Prism but 8x to 10x slower). Both are now
  memoized on the text the fragment is part of (`located`, as C's `__attribute__` scan): the scan
  there takes the fragment's steps while they stay inside it, so an end inside the fragment is the
  fragment's, and an end after it or a failure is a failure (`inFragment`).

The comment scans are lookups (`nextBlockClose`, `nextLineEnd`, clike's). Both string bodies are
memoized on the whole text (`kotlin-multiline`, `kotlin-singleline`). The brace search of `${…}` and the `]` of
`@[…]` are `nextOccurrence` lookups. A char reads at most eight characters, and a backticked name
scans only to the next backtick or line break, so neither needs a memo.

## Speed

From `scripts/check-language.ts kotlin`, on 85 corpus files (389 k characters):
`{"coldMs":{"ours":30.5,"prism":22},"warmMs":{"ours":11.7,"prism":9.3},"warmRatio":1.26}`.

## For a reviewer

- The corpus is small: 85 distinct `.kt`/`.kts` files under 60 KB were all this machine has. Most
  (75) are Flutter 3.44.4's Android tooling and templates (`/nix/store/…-flutter-3.44.4-unwrapped`),
  plus Gradle build scripts (sentry, commit-and-tag-version mocks), nvim-treesitter and
  rainbow-delimiters test samples, an imgui Android example, mozjs lint checks and a
  phpstorm-stubs `.space.kts`. Duplicates by content were removed.
- The interpolation's `expression` is Kotlin itself (`expression.inside = kotlin`, set after the
  grammar exists). The suite stops at it, as at any language.
- `keyword` checks its lookbehind by hand, not with `afterStartOr`: the lookbehind character is the
  one right before a word start, so the matcher walks words and looks one character back.
