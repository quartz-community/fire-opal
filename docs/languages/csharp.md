# C#

`src/languages/csharp.ts`: prism-csharp.js (clike extended) with prism-xml-doc.js, which inserts
`doc-comment` (`///` lines, markup's `tag` inside) before `comment`. Obsidian's effective grammar
(`npx tsx scripts/dump-grammar.ts csharp 3`) has 22 token types; `comment`, `boolean` and
`function` are clike's matchers, `doc-comment > tag` is markup's pattern object (the suite checks
that Prism's copy is markup's).

## How the templates are reproduced

prism-csharp.js builds its type patterns from string templates. Each is a function here:

| Template          | Regex                                                       | Here                                      |
| ----------------- | ----------------------------------------------------------- | ----------------------------------------- |
| `name`            | `@?\b[A-Za-z_]\w*\b`                                        | `nameEnd`: one way to match               |
| `generic`         | `<(?:[^<>;=+\-*/%&\|^]\|<<self>>)*>`, `nested(…, 2)`        | `genericEnd`: 4 levels, the 4th no `<`    |
| `nestedRound`     | `\((?:[^()]\|<<self>>)*\)`, `nested(…, 2)`                  | `roundEnd`: 4 levels                      |
| `identifier`      | `(?!nonTypeKeywords)genericName(?:\s*\.\s*genericName)*`    | `identifierEnds` / `identifierFirst`      |
| `array`, `tuple`  | `\[\s*(?:,\s*)*\]`, `\(E+(?:,E+)+\)`                        | `arrayEnd`, `tupleEnd`: one way           |
| `typeExpression…` | `(?:tuple\|identifier)(?:\s*(?:\?\s*)?array)*(?:\s*\?)?`    | `typeExpression`, `arrayTail`             |
| `roundExpression` | `[^"'/()]\|comments-strings\|\(<<self>>*\)`, `nested(…, 2)` | `roundElementEnd`: 3 levels, the 4th `()` |

`nested(pattern, 2)` substitutes the pattern into itself twice and the innermost `<<self>>` with
`[^\s\S]`: generics and `nestedRound` nest four levels deep (the fourth holds no bracket), while
`roundExpression` (whose `<<self>>` is an element, not the bracket) allows three levels of
parentheses with content and a fourth that can only be `()`. Both are in the pieces
(`A<B<C<D<E>>>>`, `[Foo(((((a)))))]`, `[Foo((((()))))]`, `$"{((((()))))}"`).

The templates that can end in more than one place report their ends in the order the regex's
backtracking tries them, and a pattern takes the first its lookahead accepts:

- An identifier takes its segments greedily, then gives back, from the last segment to the
  first, the segment's generics (when it has them) and then the segment. Only the last segment
  can have arrays and `?` after it (the others are followed by `.` or `<`).
- Arrays are given back one by one; after each count of arrays, a `?` that follows is tried
  first.
- The type lists (`type-list`, attribute lists) are a DFS over element ends (`listEnd`),
  iterative, each position tried once (its outcome doesn't depend on how it was reached).

The keyword lists are `KEYWORD_KINDS`, prism-csharp.js's strings word for word; a test rebuilds
Prism's keyword regex from them and compares the source. `from`, `init` and `with` keep their
lookaheads (`from(?=\s*(?:\w|$))`: `$` is the end of the fragment).

## Prism's behaviour reproduced

- **`$@"…""`**: the verbatim interpolated string has no `(?!")` after its closing quote, so when
  its body can't be closed (end of text, an interpolation that doesn't close, a `\` at the end)
  the regex gives back the last `""` pair and ends at its first quote: `$@"a""b` is the string
  `$@"a"`. The plain verbatim string (`@"…"(?!")`) can't do that: a quote followed by a quote
  can't end it.
- **Attribute lookbehind** `(?:^|[^\s\w>)?])\s*\[`: `a [Foo]`, `)[Foo]`, `?[Foo]` and `>[Foo]`
  aren't attributes; `;[Foo]`, `[[Foo]]` and `[Foo]` at the start of the text are. The attribute
  is greedy, so its lookbehind character must be at or after the search start.
- **`\b` before a variable's type** (`class-name[7]`): a tuple or `@name` only gets one after a
  word character (`a@Foo b;` has the class name `@Foo`), a name only at a word start.
- **Line comments in attribute arguments and verbatim interpolations** need a `\r` or `\n` after
  them (`\/\/[^\r\n]*[\r\n]`): U+2028 doesn't end them, and at the end of the text they fail
  (`[Foo(a // c)]` has no attribute). In regular interpolations `//` is two slashes.
- **Format strings** (`{a:N2}`) stop at `}`, `\r` or `\n`; an interpolation with a format string
  that reaches a line break has none (`{a:x\n}` isn't an interpolation).
- **Interpolations after `{` runs**: `{{` pairs are escapes, so an interpolation starts at the
  last `{` of a run of odd length; the run has to start at the text's start or after a
  character that isn't `{` (at or after the search start).
- **`record-arguments`** (greedy, `^`-anchored in the type list) only exists at the start of a
  type-list token, and not for `new(`.
- **`named-parameter`** takes `a` in `(a::b`: its lookahead is only `\s*:`.
- **`type-expression`** (`typeof(…)`, `default(…)`, `sizeof(…)`) stops at two spaces in a row
  and needs `\s*\)` after its body; `typeof()` gives an empty match, as in Prism.

## Planted bugs

One at a time, from a saved copy, restored with `cp` (`cmp` checked):

| Planted                                                               | Caught by                                                                                   |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Attribute lookbehind accepts `?` (lookbehind edge)                    | `attribute[0]`, all four token comparisons                                                  |
| Verbatim string: `\` no longer takes the next character (escape rule) | `string[0]`, all four token comparisons                                                     |
| Regular string: `\` followed by U+2028 accepted (line terminators)    | `string[1]`, other-whitespace and long random inputs                                        |
| Number suffix case-sensitive (`1L`, `1UL`: case folding)              | `number[0]`, all four token comparisons                                                     |
| `$@"…""`: no `""` give-back (backtracking)                            | `interpolation-string[0]`, all four token comparisons                                       |
| Arrays: no `?` tried before giving an array back (backtracking)       | `constructor-invocation`, `type-list` (and its `class-name`), `class-name[6]`, `[7]`, files |
| An identifier's segment without its generics never tried              | not caught: equivalent                                                                      |
| `is not X`: no retry after `is`                                       | not caught: equivalent                                                                      |

The two survivors are equivalent to Prism's: a segment's end without its generics is followed by
`\s*<`, which no lookahead or list in the grammar accepts (each needs `\s+name`, `\s*[,;{(=…]` or
the end); after `is`, the retry starts at `not`, a contextual keyword, which an identifier can't
start with.

## Growth

`scripts/growth.ts csharp 8 1500` (2,008 inputs): none grows faster than 8x. Prism is quadratic
on the inputs below, ours linear (each is a `growth()` case in `test/parity/csharp.test.ts`).
Timings at 16k characters (4x the text: the ratio), on a busy machine:

| Repeated          | Prism             | Ours       | Why Prism grows                                                     | What keeps ours linear                             |
| ----------------- | ----------------- | ---------- | ------------------------------------------------------------------- | -------------------------------------------------- |
| `$"{"/*`          | 64x, 47 s         | 4x, 6 ms   | interpolation bodies rescanned from each `$"`, then rematches       | round and interpolation bodies memoized            |
| `$"{`             | 13x, 118 ms       | 3x, 8 ms   | each `$"` scans its unclosed interpolation to the end               | interpolation bodies memoized (per kind)           |
| `$"{where T : a`  | 14x, 150 ms (64k) | 2x, 9 ms   | each format string scans to the end for `}`                         | format strings end by lookup (`nextOccurrence`)    |
| `[Foo(a // c)]`   | 14x, 14 ms        | 1.4x, 1 ms | each attribute's line comment scans to the end for a line break     | the line break by lookup                           |
| `a.`, `a . `      | 16x, 816 ms       | 3x, 5 ms   | `return-type` and `class-name[7]` parse the chain from each segment | each segment's result memoized (`identifierFirst`) |
| `a<b>.`, `a.int.` | 16x, 229/398 ms   | 3x, 4 ms   | the same                                                            | the same                                           |
| `"/*`, `"//`      | 14x, 77 ms        | 1x, 3 ms   | strings swallow comments: Prism's rematch cascade                   | memoized string bodies, comment ends by lookup     |
| `[A]"/*`          | 12x, 36 ms        | 2x, 3 ms   | the same, with attributes                                           | the same                                           |

`identifierFirst` memoizes, per lookahead (`csharp-return`, `csharp-declared`, `csharp-member`),
the first accepted end of the chain from each segment on: the ends from a segment are the later
segments' ends and then its own, whatever segment the identifier started at; only the keyword
check (`(?!nonTypeKeywords)`) depends on the start, and it is done before the memo. The long
random inputs include chains whose later segments are keywords (`a.class.`, `a.int.`,
`this.`), which an identifier can go on with but not start with.

Two scans first found by the growth search were ours alone and are fixed: `eachWord` looked up
every word of its list with `indexOf` after each match (a word that never occurs was searched for
to the end each time: `class Foo<T>` repeated was 130 ms at 64k against Prism's 5 ms), now by
`nextOccurrence`; `named-parameter` scans characters again (two `indexOf`s had the same problem).

Hand probes of repeated mixes of greedy openers (strings, verbatim and interpolated strings,
chars, comments, doc comments, attributes; 66 units such as `"'`, `$"'`, `'"/*`, `///"/*`,
`$@"a""`, `[A('`) found nothing superlinear in ours; `CASCADES` in the test file checks Prism's
tokens on 24 of them.

## Speed

`check-language`: `{"language":"csharp","files":33,"chars":234802,"warmMs":{"ours":26,"prism":16.2},"warmRatio":1.6}`
(1.5 to 1.7 across runs). Most of the time goes to the engine itself and to `return-type` and
`class-name[7]`, which try a type expression at every word, as Prism's regexes do. Rare keywords
(`namespace`, `using`, `typeof`, `class`, `is`, …) are found by jumping (`eachWord`,
`eachPrefix`); single-segment names skip the memo.

## For a reviewer

- The corpus is 33 files, every distinct C# file on this machine (zlib's DotZLib, mono's
  source libraries, gettext, nixpkgs' dotnet tests, node-gyp, rainbow-delimiters' samples).
- `listEnd` and `identifierFirst` are where the regexes' backtracking is reproduced rather than
  shown to be unneeded; the planted array-`?` bug shows the suite reaches them.
- The doc comment's `tag` is markup's pattern object, so its parity is markup's suite.
