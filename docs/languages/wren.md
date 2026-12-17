# Wren

`src/languages/wren.ts`, from `prism-wren.js` as Obsidian loads it. No other component changes it
and it has no hook. The effective grammar (`scripts/dump-grammar.ts wren 3`) is prismjs 1.30.0's
file. Token types in Obsidian's order: `comment` (block, then line; both greedy),
`triple-quoted-string` (greedy, alias `string`), `string-literal` (greedy, with `interpolation`
and `string` inside), `hashbang` (greedy, alias `comment`), `attribute` (alias `keyword`),
`class-name` (two patterns), `constant`, `null` (alias `keyword`), `keyword`, `boolean`, `number`
(`i`), `function` (`i`), `operator`, `punctuation`. An interpolation's `expression` is Wren
itself (`inside: Prism.languages.wren`, the same object): our grammar is inside itself too, so the
suite stops there (it is the language being tested). The only shared file that changed is
`registry.ts`, which is generated.

## Prism quirks reproduced

- **Block comments** nest three levels deep and no deeper: `/* /* /* x */ */ */` is one comment,
  `/* /* /* /* x */ */ */ */` fails at its first `/*` (the fourth level can't be matched) and the
  comment starts at the second `/*` instead. Each level's loop has one way through (`[^*/]`, `*`
  not before `/`, `/` not before `*`, a nested comment at `/*`), and no position it passes starts
  a `*/`, so a level closes at its first `*/` or nowhere: the regex never backtracks usefully.
  `/*/` doesn't close (the `/` after `/*` is the body's), `/**/` and `/***/` do. Memoized per
  level (`wren-block-1/2/3`).
- **Line comments** (`(^|[^\\:])\/\/.*`, greedy): not after `\` or `:` (`a://b` has none), but
  after `/`: `///` and `\///` are comments from their second `//`. `.*` stops at U+2028/U+2029
  too.
- **Strings** (`(^|[^\\"])"…"`, greedy): a quote right after another quote can't open a string,
  so `"a""b"` is the string `"a"` followed by the text `"b"` (the quote after `b` opens a
  string that never closes). Strings span lines. `\` escapes any
  character (`\%(` is no interpolation); `%` not before `(` is text; `%(` must be a balanced
  interpolation (parentheses three deep at most, the third level closing at its first `)`
  whatever `(` comes before it), or the string fails there: `"%((("` is no string. One way
  through again, so the first `"` the loop stops at closes it. Memoized (`wren-string`,
  `wren-paren-1/2`; the third level is a lookup of the next `)`).
- **Interpolations** inside a string (`((?:^|[^\\])(?:\\{2})*)%\(…\)`, not greedy): a `%(` after
  an even number of backslashes; the lookbehind starts at the character before the backslashes,
  which has to be in the fragment. `expression` (`^(%\()[\s\S]+(?=\)$)`) needs at least one
  character between `%(` and `)`: `%()` is only `interpolation-punctuation` twice.
- **`hashbang`** (`^#!\/.+`, greedy) only at the very start of the text (an interpolation's
  expression is a text of its own, so `"%(#!/x)"` has one). `.+` needs a character after `#!/`:
  `#!/` alone is text `#` and operators `!` and `/` (no attribute: no `\w` follows).
- **`attribute`** (`#!?[ \t\u3000]*\w+`): only space, tab and U+3000 between `#` (or `#!`) and
  the name; U+00A0 ends it.
- **`class-name`**: after `class` and whitespace (`\bclass\s+`: `classy Foo` has no definition,
  `\s` includes U+00A0, U+2028 …), any `\w+`; otherwise a capital followed by `[a-z\d_]` to the
  end of the word (`AbC` is none; it isn't a constant either). `constant`: capital, then
  `[A-Z\d_]` to the end of the word.
- **`number`** (`\b(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b`, `i`): the second alternative
  backs off to the first end followed by a non-word character: `1.5e5x` is `1` (the `.` is a
  boundary), `1e` and `1e+` are no number at all at their start (`1e` is one word: no `\b` after
  `1`), `0x1g` is none, `0X1F` is one. Without `u`, `i` folds only ASCII (`0\u212a1`: no).
- **`function`** (`\b[a-z_]\w*(?=\s*[({])`, `i`): the whole word, then any `\s` (U+00A0, line
  breaks) before `(` or `{`; a word starting with a digit is none.
- **`operator`**: a single `.` is punctuation; `..` and `...` are operators, `....` is `...` and
  `.`.

## Planted bugs (recipe step 5)

Each planted on its own in a saved copy of the module, restored with `cp`. All were caught:

| Bug                                                                             | Caught by                                               |
| ------------------------------------------------------------------------------- | ------------------------------------------------------- |
| number: no back-off to the integer when the fraction is followed by a word      | `number[0]`, random input (all), long random input      |
| string: the lookbehind accepts a `"` before the opening quote (lookbehind edge) | `string-literal[0]`, random input (all)                 |
| interpolation: any backslash before `%(` blocks it (escape rule: parity)        | `interpolation[0]`, random input (all)                  |
| hashbang: ends at `\n` only (line terminators)                                  | `hashbang[0]`, random input with other whitespace, long |
| number: `0x` lower case only (case folding)                                     | `number[0]`, random input (all)                         |
| block comment: four levels of nesting                                           | `comment[0]`, random input (all)                        |
| line comment: the lookbehind may start before `from`                            | `comment[1]`, random input (all)                        |
| one memo for both parenthesis levels                                            | long random input (both long tests)                     |
| one memo for all block-comment levels                                           | long random input (both long tests)                     |

## Growth

The growth search (`scripts/growth.ts wren`, 559 inputs) found one input above 8x on a quiet
run: `">=*/*`, Prism's own rematch cascade (below). A second run under heavy load (load average 32) listed a dozen more at 6 to 8 ms for 16k characters (`;`, `(`, `f (`, `%()`,
`"\\%(\u30000x1g"`, `((%(x + 1)` …), several with Prism above 8x too. Measured again at 16k, 64k
and 256k characters (best of five) they grow 3x to 9x per 4x, as Prism's do: token-dense inputs
(a token every one to three characters) where the garbage collector sets the pace, not a
superlinear scan (at 256k characters Prism alike: `*)` ours 108 ms, Prism 114 ms; `else%(` ours
71 ms, Prism 71 ms; SQL's and Kotlin's `*)` the same). Each check-language run lists another
dozen such inputs under load. The last run (565 inputs, after pieces were added) listed the three
triple-quote cascades below and `"\\%(x)"` (8.7x at 13 ms; measured again 3.5 ms at 16k, 21.5
ms at 64k, Prism 3.1 ms at 16k: no superlinear scan). By hand (repeating units that mix a string opener with
comment openers, unclosed interpolations, triple quotes), Prism is quadratic on many inputs where
ours is linear; these are `growth()` cases in `test/parity/wren.test.ts`. Best of three, ms:

| Unit repeated | Prism 16k | Prism 64k | ours 16k | ours 64k | ours 256k |
| ------------- | --------- | --------- | -------- | -------- | --------- |
| `"%(`         | 64        | 902       | 6.7      | 13       | 59        |
| `"%((`        | 45        | 705       | 1.6      | 7.0      | 55        |
| `"%(((`       | 34        | 536       | 1.5      | 7.9      | 77        |
| `"%(((((`     | 27        | 434       | 1.9      | 13       | 54        |
| `%("`         | 93        | 1142      | 3.9      | 17       | 57        |
| `"%(()`       | 57        | 848       | 7.1      | 38       | 165       |
| `"\\%(`       | 36        | 556       | 1.5      | 5.9      | 33        |
| `"""//`       | 14        | 190       | 5.7      | 7.4      | 33        |
| `":/*"*/`     | 20        | 320       | 2.8      | 18       | 82        |
| `/*/**/`      | 12        | 196       | 2.3      | 9.7      | 69        |
| `/*/*/**/*/`  | 7.9       | 116       | 1.8      | 8.3      | 32        |

Quadratic in Prism and in ours: rematch cascades. A string swallows the start of a block comment
that closes in the next unit; the rest of the swallowed comment is text again, the rematch finds
a comment there that reaches into the next unit, which a string swallows in turn, and so on to
the end of the text. The engine runs Prism's algorithm step for step, so these stay quadratic;
the test file checks that their tokens are Prism's (no timing test). Kotlin's cascades show the
same ratio of ours to Prism (about 1.3x).

| Unit repeated | Prism 4k | Prism 16k | Prism 64k | ours 4k | ours 16k | ours 64k |
| ------------- | -------- | --------- | --------- | ------- | -------- | -------- |
| `"*/*`        | 12       | 214       | 4224      | 16      | 296      | 6015     |
| `">=*/*`      | 10       | 97        | 1339      | 10      | 135      | 2275     |
| `"""*/*"`     | 6.2      | 92        | —         | 8.1     | 113      | —        |

A second kind, found by the growth search once pieces with `"""` were common: a string that
ends inside a triple-quoted string breaks it (the rest of the swallowed token is text again), the
triple quotes pair up anew from there to the end of the text, the next string breaks the next
one, and so on. Prism is worse than quadratic here (each rematch's regex scans); ours is
quadratic (the number of rematches; a profile at 32k: most time in the engine's `matchGrammar`,
the matchers answer by lookup). Tokens checked in the test file, no timing test.

| Unit repeated           | Prism 4k | Prism 16k | ours 4k | ours 16k | ours 64k |
| ----------------------- | -------- | --------- | ------- | -------- | -------- |
| `"\"""\\"f(`            | 69       | 3008      | 25      | 204      | 3510     |
| `%()"%(((a)b)c)"""`     | 29       | 1058      | 7.7     | 89       | 1238     |
| `"%(f(g(h(i))))"%%("""` | 6.0      | 283       | 3.5     | 23       | 331      |

A profile of `"*/*` at 32k characters: most of the time is the garbage collector and the
engine's `matchGrammar` (the cascade's node list), not the matchers.

## Speed

`scripts/check-language.ts wren` (292 files, 449,137 characters), two runs: cold ours 115 ms,
Prism 83 ms, warm ours 54 ms, Prism 32 ms (ratio 1.67); cold ours 143 ms, Prism 108 ms, warm
ours 61 ms, Prism 48 ms (ratio 1.28). Within 2x.

## For a reviewer

- No Wren files on this machine; the corpus is RosettaCode's (300 of 1,955) and Prism's fixtures.
  `test/corpus/github.json` lists no Wren repositories (`fetch-corpus` fetched 0 GitHub files).
- The grammar is inside itself (`expression`): the suite's matcher walk stops there, and the
  expression's tokens are compared only through the language-level comparisons (pieces such as
  `"%("s")"` and `"%("%(1)")"` reach nested strings and interpolations).
