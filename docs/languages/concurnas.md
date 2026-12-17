# concurnas

`src/languages/concurnas.ts`: prism-concurnas.js as Obsidian loads it (alias `conc`). It is built
on no other language, no other component modifies it, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts concurnas 3`) is prismjs 1.30.0's file: `comment`, `regex-literal`,
`string-literal` (both inserted before `langext`), `langext`, `function`, `keyword`, `boolean`,
`number`, `punctuation`, `operator`, `annotation` (alias `builtin`).

Inside grammars: `regex-literal` and `string-literal` each have an `interpolation` whose inside is
Concurnas itself (`insertBefore` rewrites the reference to the new grammar object), then `regex` /
`string` (`[\s\S]+`). `langext` has `class-name`, `string` and `punctuation`. No other file changed
apart from `registry.ts` (generated); nothing is reused from other languages.

## Prism quirks reproduced

- `comment` (greedy, `(^|[^\\])`): `$` has no `m` flag, so an unclosed `/*` runs to the end of the
  text; `/*/` is not closed by its own `*`. `\//` and `\/*` start no comment at the backslash's
  slash (`\///` does, one character later).
- Strings and regex literals (`(?:\\.|(?!\1)[^\\\r\n])*\1`): single-line. A backslash escapes any
  character but a line terminator (`.`), so `"a\` + U+2028 fails, while a plain U+2028 or U+2029 in
  the body is fine (the class excludes only `\r` and `\n`). Every step is forced, so a failed step
  fails the string at that quote.
- `string-literal` starts with `\B` (no word character before the quote) or `\bs`: `s"x"` is one
  token with its `s`, `S"x"`, `as"x"` and `x"y"` have no string at that quote. `regex-literal`
  needs `\br`: `R"a"`, `xr"a"` and `rr"a"` are neither regex literals nor strings (the quote
  follows a word character).
- `interpolation` (`((?:^|[^\\])(?:\\{2})*)\{(?:[^{}]|\{(?:[^{}]|\{[^}]*\})*\})+\}`, not greedy):
  an even run of backslashes before `{` (odd escapes it); at least one character inside (`"{}"`
  has none); two levels of `{…}` are balanced, the third takes everything up to the next `}`
  (`{` included), so `{{a{b{c}d}e}f}` closes early. The expression is tokenized as Concurnas,
  including the braces (punctuation).
- `langext` (`\b\w+\s*\|\|[\s\S]+?\|\|`, greedy): a whole word, any whitespace (line breaks too),
  `||`, at least one character, then the next `||` (`a||||` is not one: `a|||||` is). Inside,
  `class-name` is the word, `string` everything between the first and the last `||`.
- `function` (`((?:^|\s)def[ \t]+)…(?=\s*\()`): `def` after whitespace or at a fragment's start,
  then only spaces or tabs (not a line break) before the name; spaces of any kind before `(`.
- `number` (`i` flag): `0b…` and `0x…` need a `\b` at their end, found by giving characters back
  (`0x1+2` is one number: `+` and `-` are in the hex run's class; `0x1+` gives back the `+`). When
  they fail, the decimal alternative still takes the `0` (`0b12` → `0`, `0xg` → `0`). The decimal
  alternative has no closing `\b`: `1.5ex` gives `1.5` (an exponent needs a digit), `1_.2_e3_`
  is one number; `1d`, `10L`, `2.5F` take their suffix in either case.
- `operator`: alternatives in the regex's order (`<==` before `<-` before `<>` before `<=`), a lone
  `&` and a lone `.` are no operators (`.` is punctuation anyway, which comes first, so `.?` never
  reaches `operator` either). Word operators need `\b` on both sides and take one `=` after
  (`isnot=`).
- `annotation`: every part optional, so `@` alone is a token; `@[]` and `@[` are just `@`.
- `boolean` never produces a token: `keyword` has `false` and `true` first.

## Planted bugs

Each bug was planted alone in a copy of `concurnas.ts`, the suite (`test/parity/concurnas.test.ts`)
run, and the file restored from the copy (`cp`):

| Bug                                                                       | Caught by                                                                    |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| number: the hex run gives nothing back to find its `\b` (backtracking)    | `number[0]`, random tokens (all kinds)                                       |
| comment: the lookbehind character may lie before `from` (lookbehind edge) | `comment[0]`, random tokens (all kinds)                                      |
| strings: a backslash escapes a line terminator (escape rule)              | `regex-literal[0]`, `string-literal[0]`, random tokens                       |
| number: only an upper-case `L` after a binary number (case folding)       | `number[0]`, random tokens (all kinds)                                       |
| interpolation: an odd run of backslashes doesn't escape `{` (escape rule) | both `interpolation[0]`s, random tokens                                      |
| string-literal: `S` accepted like `s` before the quote (case)             | survived at first; after adding `S"x"`, `S'x'`, `S`: `string-literal[0]` too |
| langext: a word cut by `from` counts as a word start (`\b` edge)          | `langext[0]` (the engine never calls it mid-word)                            |
| interpolation: the third level stops at a `{` (backtracking)              | both `interpolation[0]`s, random tokens                                      |
| function: any whitespace after `def` (line terminators)                   | `function[0]`, random tokens (all kinds)                                     |

The first run of the suite also failed coverage on `langext[0] > string[0]` (178 of 1,000
hits): the pattern needs the whole text to be a langext body. Weighted pieces (`||b||`,
` || y ||`, …) fixed it.

## Growth

Linear where Prism is quadratic (cases in `test/parity/concurnas.test.ts`; ms at 4k → 16k
characters, from one run):

| Unit      | Ours       | Prism        |
| --------- | ---------- | ------------ |
| `"/*`     | 1.3 → 9.6  | 10.8 → 75.4  |
| `'/*`     | 1.3 → 5.3  | 9.3 → 130.2  |
| `r"/*`    | 1.2 → 10.3 | 18.3 → 93.8  |
| `"//"\n`  | 15 → 16    | 23.6 → 84.5  |
| `"\`      | 4.2 → 4.2  | 21.0 → 187.5 |
| `a\|\|/*` | 0.5 → 2.7  | 2.2 → 34.1   |
| `'"/*`    | 0.8 → 3.8  | 4.0 → 57.0   |
| `@["/*`   | 0.5 → 3.2  | 1.7 → 24.1   |

What keeps them linear: every greedy matcher finds its characters by lookup (`nextOccurrence`),
the string body scan is memoized per quote kind (`concurnas-dq`, `concurnas-sq`, shared by
regex and string literals: the same scan), the brace scan is memoized by position and level
(`concurnas-brace`), the third brace level and `annotation`'s `[…]` find their `}` / `]` by
lookup (an unclosed `@[` would otherwise scan to the end at every `@`; in practice `[` is
punctuation first), and `langext` stops at the first `||` without a close (no later one has one).

**Prism's rematch cascades** (recorded, not fixed): a greedy token ends inside the next unit's
greedy token, swallows it, and the rematch runs the earlier patterns over the rest of the text,
once per unit. The engine runs Prism's algorithm step for step, so ours is superlinear too, but
grows less than Prism (about 4x per doubling against Prism's 6x to 7x). The profile at 16k is the
engine (`matchGrammar` 32%, garbage collection 25%), not the matchers. Tests check Prism's tokens
on them (`CASCADES` in the test file), with no timing.

| Unit           | Cascade                                                  | Ours 2k / 4k / 8k / 16k ms | Prism 2k / 4k / 8k / 16k ms |
| -------------- | -------------------------------------------------------- | -------------------------- | --------------------------- |
| `r"'`          | `'r"'` string swallows the next `r"'r"` regex literal    | 14 / 56 / 230 / 1277       | 30 / 167 / 1122 / 7075      |
| `r"\"`         | `"r"` string (after `\`) swallows the next regex literal | 21 / 93 / 387 / 2815       | 50 / 296 / 1760 / 12295     |
| `a\|\|'`       | `a\|\|'a\|\|` langext swallows the `'a\|\|'` string      | 7 / 28 / 116 / 542         | 23 / 139 / 972 / 7301       |
| `a \|\|"`      | the same with a space and `"`                            | 5 / 19 / 79 / 330          | 16 / 98 / 636 / 5009        |
| `"\\\|\|b\|\|` | langext and strings                                      | 7 / 29 / 122 / 533         | 27 / 171 / 1176 / 7694      |
| `S'x'@r"\"`    | the growth search's mix of the regex-literal cascade     | 7 / 17 / 70 / 289          | 9 / 54 / 326 / 2541         |

The last three are what `scripts/growth.ts` reports (check-language: 3 of 787 inputs, ours 17x
to 27x, Prism 42x to 54x); the first three were found by hand probes. Other hand probes (string
openers followed by comment openers, unclosed constructs of each kind, `"{` / `"{{` / `"{ {`
interpolations, `@[`, `def f`, numbers) are linear for both or linear for us where Prism isn't
(the table above). `"'`, `'"`, `"{x}'"` and `def f` were also measured at 16k / 64k / 256k:
linear for both (e.g. `"'`: ours 14 / 25 / 95 ms, Prism 22 / 24 / 145 ms).

## Speed

`check-language.ts`: 94 files, 527k characters, warm ours 25.8 ms, Prism 20.2 ms (ratio 1.28); cold 79.8 ms against 37.5 ms.

## Corpus

No `.conc` files on this machine (searched `/nix/store`, `/usr/share`, `~`), and RosettaCode has
no Concurnas; the corpus is the 85 GitHub files of `test/corpus/github.json` (mostly the
Concurnas repository's own runtime and tests, plus a few hello-world files and some unrelated
`.conc` files, e.g. spack configurations and tEFMA concentration tables) and Prism's 9 fixtures.

## For a reviewer

- `stringLiteral` maps each quote to its single possible start (`q`, or `q - 1` for `\bs`); the
  two cases exclude each other, so the leftmost order holds.
- `braceEnd` encodes (position, level) as one number for `memoized` (2 × position + level − 1).
- `langext` returns null at the first `||` whose close is missing: correct because a later `||`
  needs a close even further on.
