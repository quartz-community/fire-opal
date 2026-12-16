# F#

`src/languages/fsharp.ts`: prism-fsharp.js (clike extended, then `preprocessor`,
`computation-expression`, `annotation` and `char` inserted) with prism-xml-doc.js, which inserts
`doc-comment` (`///` lines, markup's `tag` inside) before `comment`. Obsidian's effective grammar
(`npx tsx scripts/dump-grammar.ts fsharp 3`) has 15 token types (21 patterns, 8 inner ones).
`comment[1]` (the line comment), `boolean`, `function` and `punctuation` are clike's matchers
(Prism's regexes are the same); `doc-comment > tag` is markup's pattern object (the suite checks
that Prism's copy is markup's); `annotation > annotation-content` is F# itself, as in Prism.
`boolean` can never match in a whole tokenize (`keyword` has `false` and `true` first), but its
matcher is still compared with its regex.

## Prism's behaviour reproduced

- **Block comments must close**: `(^|[^\\])\(\*(?!\))[\s\S]*?\*\)` has no `|$`, so an unclosed
  `(*` is no comment (unlike clike's `/*`), `(*)` is the operator section and not a comment
  opener, `(**)` is a comment, and `\(*` isn't one. The lookbehind character is part of the
  greedy search, so it has to be at or after the search start.
- **Annotations stay on one line**: `\[<.+?>\]` ends at the first `>]` after at least one
  character, with no line break in between (`[<>]>]` is one annotation, `[<\n>]` none). Inside,
  `^\[<` and `>\]$` are anchored to the fragment: `[<[<a>]` gets two `[<` punctuation tokens
  (the second is at the start of what is left), and `class-name` is the whole rest when it is one
  word (`^\w+$`), else a capitalised name before `(` at the start or after `;`.
- **Chars**: after a backslash, `.` is tried first and the long escapes (`\ddd`, `\xHH`,
  `\uHHHH`, `\UHHHHHHHH`) only when no quote follows the first character; a backslash followed by a
  line break is no char, but a bare line break between quotes is (`[^\\']` takes it). A `B` right
  after the closing quote (byte char) is part of the token; the same for strings.
- **Verbatim strings give back a pair**: `@"(?:""|[^"])*"` has no lookahead after its closing
  quote, so when the `""` pairs run to the end of the text the loop gives back the last pair and
  the string ends at its first quote: `@"a""` is the string `@"a"`. That end is the text's last
  quote, looked up once per text.
- **Triple-quoted strings** fall back to the plain string when they don't close: `"""a` is the
  string `""` followed by `a`.
- **`class-name`**: three prefixes (a keyword `exception|inherit|interface|new|of|type` and
  whitespace, `\w\s*:\s*`, or a whitespace then `:>`/`:?>`), then names (`[.\w]+\b`) chained by
  `->` or `*`, and `(?!\s*[:.])`. The backtracking is reproduced in `classNameEnd`: the chain is
  taken greedily; then from its last name back, a name whose run ends after a word character
  succeeds where what follows succeeds or the lookahead holds; otherwise the run is given back to
  the last `.` followed by a word character (there `\b` holds and the lookahead sees a word
  character), and failing that, the name fails. So `x: a.b.` has the class name `a.` (the run
  gives back to after its last inner `.`), and `x: a.` has none. The `\w` of the colon prefix is any
  word character, not a word start (`ab: T`).
- **Keywords with `!`**: `let!`, `use!`, `return!`, `yield!` take the `!` only when no word
  character follows it (`!\B`); `let!x` is `let` then `!`.
- **Numbers**: `0x`/`0b` are lowercase only, suffixes case-sensitive (`LF|lf|un`, `uy|y`,
  `[IlLsy]|UL|u[lsy]?`). The decimal pattern has the `i` flag (`1F`, `1M`, `1E5`) and gives
  back its fraction's digits to none, where `\b` holds between the `.` and a digit: `1.5x` is
  `1.`, `1..2` is `1`.
- **Preprocessor lines** start at any line start (`^` with `m`: after `\n`, `\r`, U+2028 or
  U+2029) after spaces and tabs only; the `directive` inside needs a word right after `#`.
- **`computation-expression`**: a whole word starting with a letter or `_` before `\s*{` (any
  case, `i` flag): `async {`, `Async {`, and across a line break.

## Planted bugs

One at a time, from a saved copy, restored with `cp` (`cmp` checked):

| Planted                                                                   | Caught by                                                         |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Decimal: no give-back to `1.` after a failed fraction (backtracking)      | `number[2]`, the three random token comparisons                   |
| Block comment lookbehind character may be before `from` (lookbehind edge) | `comment[0]`, the three random token comparisons                  |
| Char: `\` followed by a line terminator accepted by `.` (escape rule)     | `char[0]`, the three random token comparisons                     |
| Decimal suffix `[fm]` case-sensitive (case folding)                       | `number[2]`, the three random token comparisons, the SDK examples |
| Verbatim string: no `""` give-back at the end of the text (backtracking)  | `string[0]`, the three random token comparisons                   |
| `class-name`: no give-back to after an inner `.` (backtracking)           | `class-name[0]`, the three random token comparisons               |
| Preprocessor: only `\n` and `\r` start a line (line terminators)          | `preprocessor[0]`                                                 |
| `let!` followed by a word character keeps its `!` (`\B`)                  | `keyword[0]`, the three random token comparisons                  |
| Annotation across a line break (`.` and line terminators)                 | `annotation[0]`, the three random token comparisons               |
| `class-name` lookahead ignores `.` (`(?!\s*[:.])`)                        | `class-name[0]`, the three random token comparisons               |

The preprocessor one is caught by the matcher test only (the token comparisons with other
whitespace didn't happen to produce a `#` after a U+2028 or U+2029 that reaches the preprocessor
pattern); the matcher comparison is enough to catch it.

## Growth

`scripts/growth.ts fsharp 8 400` (725 inputs): none grows faster than 8x. Rematch cascades were
also probed by hand (mixes of `"`, `"""`, `@"`, `'`, `(*`, `//`, `///`, `[<`, at 4k, 16k and 64k
characters, tokens compared at 1, 2, 3, 5, 40 and 200 repeats).

### Linear here, quadratic in Prism

Each is a `growth("fsharp", …)` case in `test/parity/fsharp.test.ts` (from 16k characters, under
10x for 4x the text), and a `CASCADES` unit (tokens checked at 1, 2, 5 and 120 repeats). Best of
3 at 16k characters, built package, a busy machine (Prism's ratio is 4k to 16k):

| Repeated   | Ours (16k) | Prism (16k)    | What keeps ours linear                                            |
| ---------- | ---------- | -------------- | ----------------------------------------------------------------- |
| `[<a"//`   | 1.7 ms     | 3,852 ms (55x) | no `>]` after a `[<`: no annotation anywhere after it, one lookup |
| `"\`       | 3.7 ms     | 70 ms (16x)    | string bodies memoized                                            |
| `"//`      | 3.0 ms     | 45 ms (12x)    | string bodies memoized, line ends by lookup                       |
| `@"(*"*)`  | 4.1 ms     | 35 ms (14x)    | verbatim bodies memoized, `*)` by lookup                          |
| `@"//`     | 1.7 ms     | 31 ms (13x)    | verbatim bodies memoized                                          |
| `"(*"*)`   | 2.8 ms     | 28 ms (13x)    | string bodies memoized                                            |
| `(*"`      | 1.7 ms     | 22 ms (13x)    | no `*)` after a `(*`: no comment after it, one lookup             |
| `"(*`      | 5.3 ms     | 20 ms (8x)     | as above                                                          |
| `[<(*`     | 1.5 ms     | 20 ms (9x)     | as above                                                          |
| `[<"//">]` | 3.8 ms     | 21 ms (10x)    | `>]` and line ends by lookup                                      |
| `[<"`      | 1.4 ms     | 19 ms (14x)    | as above                                                          |
| `'[<`      | 1.7 ms     | 19 ms (15x)    | quotes by lookup, each char decided in O(1)                       |

At 1M characters these stay linear (ours 130 ms to 340 ms; 4x the text in 3.6x to 5.4x the
time).

### Known quadratic inputs: Prism's rematch cascades

`'"` and `"'` repeated: a char `'"'` and a string `"'"` overlap in turn (each string swallows the
start of the next char, and the rematch then finds a char that swallows the start of the next
string), to the end of the text, once per unit. The engine runs Prism's algorithm step for step,
so this stays quadratic, as in Rust (`docs/languages/rust.md`, the same two units). Tokens are
identical (checked in `CASCADES`). Best of 3, a busy machine:

| Input repeated | 4k chars: ours / Prism | 16k chars: ours / Prism | 64k: ours |
| -------------- | ---------------------- | ----------------------- | --------- |
| `'"`           | 95 / 670 ms            | 1,605 / 36,949 ms       | 25.8 s    |
| `"'`           | 85 / 632 ms            | 1,445 / 34,511 ms       | 24.2 s    |

Ours is 16x for 4x the text (quadratic), Prism 55x; ours is 20x to 24x faster. A fix would need
a single-pass stage that reproduces the cascade's result. No growth test (ours isn't linear) and
no timing test.

## Speed

`check-language`'s speed gate runs on the one F# file of the corpus (2k characters):
`warmRatio` 1.21 in the final run (ours 0.4 ms, Prism 0.3 ms warm; 0.94 in an earlier run: timings of a fraction of a millisecond). On the SDK's examples joined into one text
(144k characters, `scripts/compare-speed.ts fsharp <file>`): warm 10.3 ms against Prism's
14.1 ms (0.73x), after the string body scan was made to skip to the next quote or backslash in
one step (before: 1.43x, the scan's per-character closure calls were a third of the time). On
300 of the examples as separate texts: 1.15x.

## For the reviewer

- **Corpus**: this machine has one F# file with distinct contents
  (`rainbow-delimiters-nvim`'s `regular.fs`, listed in `test/corpus/fsharp.txt`); the corpus gate
  is REVIEW for that reason. To make up for it, `fsharp.test.ts` compares the 1,081 F# examples
  (`<code lang="fsharp">`) in the .NET SDK's `FSharp.Core.xml` (found under `/nix/store/*dotnet-sdk-*`
  or `/usr/{share,lib}/dotnet/sdk`; skipped where there is none), each on its own and all joined.
  They are real code from FSharp.Core's documentation (comments, strings, generics, computation
  expressions, `|>` pipelines), short (about 130 characters on average).
- `class-name` is the subtle pattern: see `classNameEnd` and the pieces `f: a -> b.`,
  `x: a.b.`, `a: b: c`, `type a.b `.
