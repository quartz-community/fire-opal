# Parser

`src/languages/parser.ts`, from `prism-parser.js` (Parser3; `require: markup`; no other component
changes it). Prism builds it with `Prism.languages.extend('markup', …)`: a deep copy of markup as
it is when Parser loads (with `style`, `script` and the `style`/`on…` special attributes), then
`keyword`, `variable`, `function`, `escape` and `punctuation` after markup's types. It inserts
`parser-comment` and `expression` before `keyword`, and inserts `expression`, `keyword`,
`variable`, `function`, `escape` and `parser-punctuation` (alias `punctuation`) before the
punctuation of the copy's tag attribute values (`insertBefore(…, parser.tag.inside['attr-value'])`:
the copy's object, markup's own is unchanged). No hooks.

Token types in Obsidian's order: `comment`, `prolog`, `doctype`, `style`, `script`, `cdata`,
`tag`, `entity` (markup's), `parser-comment` (alias `comment`), `expression`, `keyword`,
`variable`, `function`, `escape` (alias `builtin`), `punctuation`. Greedy: markup's first six,
`tag`, and `expression`. Inside an expression: `string`, `keyword`, `variable`, `function`,
`boolean`, `number`, `escape`, `operator`, `punctuation` (the same `keyword`, `variable`,
`function`, `escape` and `punctuation` objects as at the top, as in Prism).

Markup's grammar objects are reused where Prism's copy is the same (`comment`, `prolog`, `style`,
`script`, `cdata`, `entity`, and inside the tag `tag`, `special-attr`, `punctuation`,
`attr-name`, and the attribute value's `punctuation` and `entity`; the suite checks each against
markup's). Our own: `doctype` (its internal subset is Parser, not markup: the copy refers to the
copy) and the tag's `attr-value` grammar. `markup.ts` is not changed.

## Prism quirks reproduced

- **Lookbehind `(^|[^^])`** on `keyword`, `variable`, `function`, `expression` and the
  expression's `string`: any character but `^` before the core (line breaks too), or the start of
  the text (of the fragment, for the patterns that aren't greedy). The character has to be in the
  searched part: for the greedy `expression`, a `(` right at the start of a fragment after a token
  is not one (`<a>(1)` is the tag, then punctuation `(`, text `1`, punctuation `)`).
- **`\B` before `$`, `@`, `^`** (`variable`, `function`): the character before has to be no word
  character as well (`a$b`, `x@y`, `a^f` give nothing); `^$x` is the escape `^$`, then `x`.
- **Members** `(?:(?:\.|::?)\w+)*(?:\.|::?)?`: `::` is tried before `:`, and a `::` not followed
  by a word character gives back to `:`, which is then followed by `:`: the repetition stops and
  the optional separator takes `::` (`$a:::b` is `$a::` then `:b`, as text). `$` with no name
  only before `.` or `{` (`$.a`, `${`); `@`/`^` need a name (`^ x`, `^1x`: `^1x` is a function,
  `1` is `\w`).
- **Keywords**: case-sensitive, `\b` after (`^iff`, `^if_`, `@USEx` are functions);
  `GET(?:_DEFAULT)?` takes `_DEFAULT` first, then `GET` alone needs `\b` (`@GET_x` is a function
  with the keyword `GET_` inside it: the function's inner `(^@)(?:GET_|SET_)`).
- **Expressions**: `\(` with parentheses nested at most three levels deep in all
  (`((((a))))`: the outer two levels can't match, the inner `((a))` and so on do). The
  alternatives exclude each other and an iteration given back leaves a `(` or a non-parenthesis
  where the `\)` has to be, so the regex's only outcome at a start is the scan with a depth
  counter: too deep or unclosed fails that start. Expressions span lines and hold anything
  (markup too: in `(<a>)` the greedy expression swallows the tag found before it, and `<`, `>`
  are operators inside).
- **Strings** (inside expressions): `^` escapes any character, the quote and line breaks too;
  the first unescaped quote closes; a `^` as the last character, or no close, is no string (an
  iteration given back leaves a `^` or a non-quote where the quote has to be).
- **Numbers** `\b(?:0x[a-f\d]+|\d+(?:\.\d*)?(?:e[+-]?\d+)?)\b` with `i`: `0X`/`E` too (ASCII
  only). Backtracking: `1.` before a letter is a number (`\b` between `.` and `a`), `1.` before a
  space or the end gives back to `1`; `1.5ex` is `1.` (the exponent fails, `\b` between `5` and
  `e` fails, so `\d*` gives back to nothing, where `\b` holds before `5`); `1.e5` is one number;
  `1e+5x` none (`\b` fails after every choice); `0x1g` none (the decimal path fails at `x` too).
- **Operators**: a single `=` is none (only `==`); `!||` is one; `-f` and `-d` lower case only;
  the word operators need `\b` on both sides (`defx`, `xeq` none).
- **`parser-comment`** `(\s)#.*`: needs a whitespace character before the `#` (any `\s`: U+00A0,
  U+2028 too) inside the fragment, so a `#` at the very start of the text (or of a fragment) is
  no comment, and runs to the next line terminator (`\n`, `\r`, U+2028, U+2029).
- **Escapes** `\^(?:[$^;@()\[\]{}"':]|#[a-f\d]*)` with `i`: `^#` with any number of hex digits
  (none too), either case.
- **Attribute values** hold expressions, keywords, variables, functions and escapes before
  markup's value punctuation (`<div class="^if($a){b}">`).

## Planted bugs (recipe step 5)

Each planted alone in a copy of `parser.ts` (restored with `cp`), suite run each time (matcher
tests and tokens; the growth tests left out):

| Bug                                                                                       | Caught by                                                                               |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| number: `\.` alone (empty `\d*`) not tried after the longest fraction (backtracking)      | `expression > number[0]`, random input (all three)                                      |
| lookbehind: a character before `from` accepted (`q - 1 >= from - 1` and starts at `from`) | `expression[0]`, `keyword[0]`, `expression > string[0]`, `… > keyword[0]`, random input |
| lookbehind: `^` accepted before `$`, `@`, `^` (only `\B` checked)                         | `variable[0]`, `function[0]` (top, attribute values, expressions), random input         |
| string: `^` before a line break not an escape (escape rule)                               | `expression > string[0]`, random input (all three)                                      |
| number: `0X` not folded (case folding)                                                    | `expression > number[0]`, random input (all three), real files                          |
| comment: `.*` stopped at `\n` only (line terminators)                                     | `parser-comment[0]`, random input (all three)                                           |
| members: `:` tried before `::` (alternation order)                                        | `variable[0]`, `function[0]` (top, attribute values, expressions)                       |

A reviewer's two memo plants survived the first suite and are caught now (pieces added: long
quoted runs of each quote, unclosed or closed, and runs of 90 `(y)` groups next to `((x))`, so
that random texts reach 256 characters and scans pass 64 steps, where `memoized()` looks up and
records positions):

| Bug                                                                             | Caught by                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------- |
| string memo shared by both quotes (`"string-dq"`/`"string-sq"` both `"string"`) | random input (all three), long random input |
| level 2's memo shared with level 1 (`"expression-2"` named `"expression-1"`)    | random input (all three), long random input |

Without them, an unclosed `"` recorded -1 at positions a later `'…'` string read
(`("aaa…'bbb…'ccc…)` lost its string), and level 2, failing on a `((x))` too deep for it,
recorded -1 where level 1 succeeds (`((` + `(y)`×90 + `((x)))` lost its outer expression).

A first lookbehind plant (`q - 1 >= from - 1` alone) survived: it was unreachable, since the
searches already start at `from + 1` (equivalent), so the plant above changes both.

## Growth

`scripts/growth.ts parser` (758 inputs) reported one input above 8x: `(xeq)-` at 8.1x with 13 ms,
Prism 0.8x; measured again it is linear (64k: 32 ms, 256k: 115 ms, 1M: 429 ms; Prism 33 ms at
64k): timer noise at a few milliseconds.

A later run, on a loaded machine, flagged 12 inputs at 8-15x with 7-11 ms (Prism alike); at
64k / 256k / 1M all are linear (`^a::` 37 / 132 / 661 ms, `^a.b.` 60 / 218 / 1,012 ms, `(1.a)`
207 / 341 / 1,114 ms): timer noise.

Rematch cascades probed by hand (expressions against markup's greedy types, unclosed constructs
of each kind), 4k / 16k / 64k characters, ours (built package) and Prism, ms:

| Unit repeated                                                   | Ours           | Prism             |
| --------------------------------------------------------------- | -------------- | ----------------- |
| `(a<style>)`                                                    | 2.4 / 10 / 51  | 225 / 17,243 / –  |
| `<a b="(`                                                       | 2.6 / 11 / 50  | 5.1 / 74 / 1,163  |
| `<a (`                                                          | 3.4 / 12 / 81  | 21 / 362 / –      |
| `(<a `                                                          | 8.7 / 24 / 96  | 25 / 305 / –      |
| `(<!DOCTYPE `                                                   | 4.0 / 13 / 62  | 8.5 / 174 / –     |
| `(<x y="(")`                                                    | 3.9 / 11 / 57  | 8.9 / 102 / 1,434 |
| `(<a>)`                                                         | 1.5 / 13 / 44  | 4.0 / 32 / 357    |
| `(<a b='c'>)`                                                   | 8.4 / 9.0 / 47 | 9.5 / 23 / 221    |
| `(`                                                             | 2.2 / 9.6 / 45 | 0.4 / 1.7 / 19    |
| `(((`                                                           | 1.8 / 9.4 / 38 | 0.3 / 1.5 / 10    |
| `("`                                                            | 1.0 / 5.1 / 20 | 0.2 / 1.0 / 7.8   |
| `(<!--`, `<!--(`, `^if(`, `$a.`, `('"`, `("(`, `(a(b)`, ` #(\n` | linear         | linear            |
| `<!DOCTYPE x [(`                                                | linear         | 5.8 / 116 / –     |

A reviewer's search (3,174 pairs and triples of openers at 4k and 16k) found nothing
superlinear in ours; `--><!--` (7 / 22 / 89 ms at 64k / 256k / 1M), mixed-quote and greedy-type
cascades (`("'`, `(<a b='(`, `(<?`, `(<script>`, `"(<a `, `(<a b="(">)`, `^(<a>`, `( #<a>`,
`(`+`((a))`×n, deep `(`×n `)`×n) are linear. Prism is also quadratic on `<!DOCTYPE x [(`
(last row) and `"(<a `.

Prism is quadratic (or worse) on the first eight: an expression that can't close (or a tag
without `>`) is searched again from every `(` or `<`, and an expression swallowing tags
(greedy against greedy) cascades. Ours is linear on all of them up to 1M characters (`(a<style>)`
at 64k / 256k / 1M: 51 / 195 / 862 ms; the others alike): the expression's levels are memoized
(where a level ends from a position doesn't depend on where it started), parentheses are found
with `nextOccurrence`, and strings inside expressions are memoized per quote. Those inputs are
in `test/parity/parser.test.ts` (`growth`). Ours is 2-5x slower than Prism on unclosed `(` runs
(Prism's regex fails each start in one step; ours looks up both parentheses), still linear.

## Speed

`scripts/check-language.ts parser` (corpus: Prism's 10 fixtures, 955 characters), final run:
`{"coldMs":{"ours":29.1,"prism":8.5},"warmMs":{"ours":0.9,"prism":1.2},"warmRatio":0.75}`. An
earlier run gave 2.81 (1 ms against 0.4 ms): at about a millisecond in all the ratio is noise and
fixed costs. On a realistic Parser3 file (classes,
methods, `^if`/`^switch`, SQL, HTML tables with Parser in attributes; 1.6k and 48k characters,
`scripts/compare-speed.ts parser <files>`): warm 6.6 ms against Prism's 5.7 ms (1.15x). Markup
alone on the same files is 2.25x (3.7 ms against 1.6 ms).

## For a reviewer

- **Corpus**: no Parser3 code on RosettaCode, none in `test/corpus/github.json`, none on this
  machine (no `.p` files in `/nix/store`, `/usr/share`, `~`): the real-file comparison is Prism's
  10 fixtures only (`test/corpus/parser.txt` says so). The hand-written realistic files of
  "Speed" (1.6k and 48k characters, not in the repository: not real code) give Prism's tokens
  too. Long texts, where the memos take effect, come from the long pieces and the suite's "long
  random input" (both memo plants fail there). The random inputs (pieces with whole Parser3 lines, markup's pieces) carry the
  parity tests. `.p` files of Parser3 projects on GitHub would be the source to add.
- The speed gate's ratio swings between 0.75 and 2.8 on 955 characters of fixtures; the
  realistic file (1.15x) is the better measure.
