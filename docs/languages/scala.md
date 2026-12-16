# Scala

`src/languages/scala.ts`: prism-scala.js as Obsidian loads it. It extends Java
(`Prism.languages.extend('java', …)`, after javadoc has added `doc-comment` to Java), inserts
`string-interpolation` before `triple-quoted-string`, and deletes `class-name`, `function` and
`constant`. Names: `scala`. `dump-grammar.ts scala 3` gives the effective grammar:
`doc-comment`, `comment` ×2, `string-interpolation`, `triple-quoted-string`, `char`, `string`,
`annotation`, `generics`, `import` ×2, `namespace`, `keyword`, `boolean`, `number`, `operator`,
`punctuation`, `builtin`, `symbol`.

- **Reused from Java** (Prism's regex is the same, and where there is an `inside`, Prism's copy
  is alike to Java's: the suite checks it, "inside, Prism has java's …"): both comments (clike's
  matchers), `char`, `annotation`, `generics`, both `import`s, `namespace`, `operator` (Java's
  matchers and pattern objects), `boolean` and `punctuation` (clike's), `doc-comment`
  (JavaScript's `docComment`).
- **Scala's own**: `string-interpolation` (and everything inside it), `triple-quoted-string`
  (`"""[\s\S]*?"""`, no line break needed, unlike Java's text block), `string` (both quote
  kinds, no lookbehind), `keyword`, `number`, `builtin`, `symbol`.
- **javadoc is a copy with Scala inside.** `extend` clones Java deeply, javadoc included, and the
  clone maps every reference to Java onto the clone (which `insertBefore` then replaces by the
  final Scala). So in a Scala doc comment, `{@code …}` and `<code>`/`<pre>`/`<tt>` sections are
  tokenized as **Scala**, not Java (alias still `language-java`: `{@code val x}` has the keyword
  `val`). `scala.ts` builds that copy (`scaladoc`) from Java's exported `javadoc` grammar: the
  same pattern objects, with new `code-section` insides that point at Scala. No change to `java.ts` was needed.
- The interpolation's `expression` is Scala itself (recursive, as in Prism).
- No hooks.

## Prism quirks reproduced

- **Interpolated strings** (`\b[a-z]\w*(?:"""…"""|"…")`, `i`, greedy): the prefix is a whole
  word that starts with an ASCII letter (either case, `i` without `u`: no other letters) right
  before the quote (`1s"x"`, `_s"x"`, `é"x"` are no interpolation; `a1"x"` and `Abc"x"` are).
  The triple-quoted body is tried first; when it doesn't close, the single-line one is tried
  at the same quote, so `s"""x` is `s""` (an empty interpolated string). Neither body knows
  escapes: `\` is an ordinary character (`s"a\"b"` ends at the second quote). `$` takes any
  character after it but `{`, a quote or a line break included (`s"$"` is not closed by its
  second quote; `s"$\n…"` spans the line break), and `${…}` takes one level of nested braces
  (`${a{b}c}` yes, `${a{b{c}}}` no: the string fails there). The single-line body fails at CR
  and LF but takes U+2028/U+2029. The triple body ends at the first `"""` its units reach
  (`s"""$""""` closes at the second run: `$"` is a unit).
- **Inside interpolations**: `id` (`^\w+`, greedy) only at the token's start; `escape`
  (`\\\$"|\$[$"]`) before `interpolation`, so `$$` and `$"` are symbols, and `\$"` starts at
  the backslash; `interpolation`'s `punctuation` is `^\$\{?|\}$` (no `m`): `$`/`${` at the
  start and a `}` that ends the token.
- **Strings** (`("|')(?:\\.|(?!\1)[^\\\r\n])*\1`, greedy, no lookbehind: an escaped quote can
  start a string): a backslash before a line terminator (U+2028 too: `.`) or the end leaves the
  string unclosed (no match at that quote); U+2028 alone is fine in the body.
- **Keywords**: `<-` and `=>` are keywords, tried at each position before the words (`<=>`
  gives `=>`); the words are case-sensitive (`forSome` yes, `forsome` no).
- **Numbers** (`i`, ASCII only): `0x(?:[\da-f]*\.)?[\da-f]+` with no `\b` at its end (`0x1G`
  gives `0x1`), its fraction only with a hex digit after the dot (`0x1.` gives `0x1`, `0x.8`
  is one number, `0x.` falls back to the decimal `0`); the decimal alternative keeps a trailing
  dot (`1.`, `1.e5`), its exponent has no sign (`1e+5` gives `1`), `.5` needs no word character
  before the dot (`x.5` gives `.` and `5`), but the `\B` sees a fragment's start as the text's
  start: `1.5.3` gives `1.5` and `.3`.
- **Symbols** (`'[^\d\s\\]\w*`, after `string` and `char`): any character that isn't a digit,
  whitespace or a backslash after the quote, then `\w*` (`'é` is a symbol). It comes after
  `punctuation`, which has taken `(`, `)` and the like by then (`'(` is `'` and a `(`).

## Planted bugs (recipe step 5)

Each planted alone, the suite run, the file restored from a copy:

| Bug                                                                      | Caught by                                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| backtracking: no single-line fallback after an unclosed triple (`s"""x`) | `string-interpolation[0]`, all three token comparisons                        |
| lookbehind edge: `\$"` allowed to start before `from`                    | `string-interpolation[0] > escape[0]`                                         |
| escape rule: `\` + U+2028 accepted as an escape in strings               | survived at first; caught after adding `"a\␤b"`-style pieces (`string[0]`, …) |
| case folding: interpolation prefix lowercase only (no `i`)               | `string-interpolation[0]`, token comparisons                                  |
| line terminators: single-line interpolation failing at U+2028            | `string-interpolation[0]`, token comparisons                                  |
| nesting: `${…}` taking a second level of braces                          | `string-interpolation[0]`, `> interpolation[0]`, token comparisons            |
| boundary: `.5` without the `\B` check                                    | `number[0]`, token comparisons                                                |
| case folding: `0X` not accepted                                          | `number[0]`, token comparisons                                                |
| memo names: single- and double-quoted strings sharing one memo           | long random input (both suites)                                               |
| memo names: single-line and triple interpolated bodies sharing one memo  | random and long random input                                                  |

## Growth

`scripts/growth.ts scala 8 400` and hand-made cascade units (openers of different greedy types
mixed: `"""` then `'`, string openers then comment openers, unclosed constructs), at 4k and
16k characters:

- **Linear for us, quadratic in Prism** (tested in `scala.test.ts` with `growth()`): an escaped
  quote can start a string (no lookbehind), so Prism's string regex tries each quote of a long
  line and each runs to the line's end. `\"` repeated (16k): ours 5.3 ms (1.2x for 4x),
  Prism 152 ms (15.4x); `\'`: 4.9 ms vs 155 ms (15.8x); `a\"`: 3.9 ms vs 114 ms (15.3x). The
  string bodies (one memo per quote kind), the interpolated bodies (one memo each for the
  single-line and triple body) and `${…}` (per position) are memoized.
- **Quadratic in both: Prism's own rematch cascades.** Greedy strings, chars and interpolated
  strings that start inside each other's tokens swallow them, and each swallow re-runs the
  earlier patterns over what changed. The engine runs Prism's algorithm step for step, so the
  number of matcher calls grows 16x for 4x the text (`'\'` repeated: 443k calls at 4k, 7.1M at
  16k, each a few characters), not the scans. Ours is quadratic, Prism worse than quadratic
  (16k characters, ours vs Prism, growth for 4x):

  | Unit (repeated) | Ours           | Prism          |
  | --------------- | -------------- | -------------- |
  | `'\'`           | 2.47 s (16.7x) | 67.4 s (47.8x) |
  | `"'`            | 1.49 s (17.2x) | 54.1 s (50.9x) |
  | `'"`            | 1.44 s (16.9x) | 52.1 s (47.1x) |
  | `s"$"`          | 3.01 s (22.6x) | 24.6 s (35.3x) |
  | `s"\$"`         | 2.06 s (13.4x) | 17.5 s (35.8x) |
  | `s""""x""""`    | 2.39 s (18.8x) | 16.3 s (36.8x) |
  | `x""""`         | 1.99 s (20.8x) | 14.9 s (36.7x) |
  | `s"'`           | 1.53 s (21.9x) | 13.9 s (36.9x) |
  | `"""'`          | 0.54 s (14.9x) | 10.5 s (42.8x) |
  | `'it"s'`        | 1.10 s (19.1x) | 10.6 s (36.9x) |

  Every input the growth search reports (`check-language.ts`, REVIEW) is one of these: a mix of
  quotes of both kinds, `$"`, or runs of `"""` and `""""`, with Prism at 31-55x. They are tested
  for Prism's tokens at 300 repetitions (`CASCADES` in `scala.test.ts`), not for time.

## Speed

`check-language.ts`: `{"language":"scala","files":1,"chars":169,"coldMs":{"ours":1.7,"prism":2.8},"warmMs":{"ours":0.1,"prism":0.1},"warmRatio":1.79}`.
One 169-character file says little; on a hand-written 150-line Scala program (Scala 2 and 3
syntax, interpolations, doc comments) repeated to 61k characters: ours 7.95 ms, Prism 6.24 ms
warm (1.27x), tokens identical.

## For a reviewer

- **Corpus: one real file.** This machine has no Scala beyond nvim-treesitter-context's
  `test/lang/test.scala` (two identical copies in the store; no source jars in metals' deps, no
  `.sbt`/`.sc` files, no Scala code blocks in documentation). `test/corpus/scala.txt` lists that
  file; the corpus gate is REVIEW for that reason. Parity rests on the fuzz pieces (every
  pattern at least 1,000 matches) and the long-input tests. Add real files where they exist.
- The javadoc copy (`scaladoc`) depends on the structure of Java's `javadoc["code-section"]`
  (two patterns, `code` inside the first, `line` > `code` inside the second): a change there
  needs the same change here.
