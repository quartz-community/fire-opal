# jq

`src/languages/jq.ts`, from prism-jq.js (Obsidian's effective grammar is the file's own: no
other component changes it, no hook). Token types in Prism's order: `comment`, `property` (a
string before `:`, greedy), `string` (greedy), both with `interpolation` inside (`\(…)`: its
`content` is jq again, plus `punctuation`), `function`, `variable`, `property-literal` (alias
`property`), `keyword`, `boolean`, `number`, `operator` (the pipe, alias `pipe`; the rest),
`c-style-function` (alias `function`), `punctuation`, `dot` (alias `important`). `property` and
`string` share one `inside` grammar, as in Prism.

## Prism quirks reproduced

- **Comments aren't greedy, strings are**: `"#"` is a string (it swallows the comment that
  started inside it), `# "a"` stays a comment only because no string closes across it.
- **Strings** stop at a line break (`\r`, `\n`, not U+2028), and `\` before `\r` or `\n` is no
  escape (`\\[^\r\n(]`), so the string is unclosed there; `\` before U+2028 is one. A `"` after
  `\` opens no string (`(^|[^\\])"`), and with the search starting at `from` the lookbehind
  character has to be at `from` or later.
- **Interpolations in a string** (`\\\((?:[^()]|\([^()]*\))*\)`) hold one level of parentheses:
  `"\((a))"` is a string, `"\(((a)))"` isn't (the inner `(` finds no `)` before the next
  parenthesis, the body stops at the `\`, and no `"` follows). They hold anything else, quotes and
  line breaks included: `"\("x")"` is one string, and `"\(\n)"` too.
- **The `interpolation` inside a string** needs an even number of backslashes before `\(`, after
  the start of the text or another character (`((?:^|[^\\])(?:\\{2})*)`): `"\\(a)"` has none,
  `"\\\(a)"` has one. It isn't greedy, so it runs on the string's pieces between interpolations
  already found, and the lookbehind character has to be in the piece.
- **`content`** needs at least one character (`[\s\S]+`): `\()` is punctuation only. The content
  is jq again (strings, interpolations, comments inside `\(…)`).
- **`property`** is a string followed by `\s*:` but not `::` (`"k"::` is a string; `"k"\n:` is a
  property, `\s` taking the line break). `property-literal` the same for a whole word starting
  `[a-z_]` (`if:` is a property, the earlier type wins over `keyword`).
- **`function`** is `(\bdef\s+)[a-z_]\w+` with the `i` flag: `DEF ab` counts, and the name needs
  two characters (`def f:` has no function token; `f` is then a property-literal). `[a-z_]` with
  `i` but no `u` takes ASCII letters only.
- **Numbers** (`(?:\b\d+\.|\B\.)?\b\d+(?:[eE][+-]?\d+)?\b`): `1.5` and `.5` (no word character
  before the dot), but `1.` alone is `1` (the prefix gives back), `a.1` is `1`, and `1.2.3` is
  `1.2` and `.3` (`number` isn't greedy: `.3` is a new piece of text, with nothing before its dot). The trailing `\b` makes the exponent give back and fail the whole number: `1e3x`,
  `3e`, `1x` have no number token at all.
- **Operators**: `..` before the rest (`...` is `..` then a dot), `[!=<>]?=` gives back (`=x` is
  `=`, `!` alone is none), `?//` before `?`, `//=`/`//` before `/`, `and`/`not`/`or` as whole words
  only (case-sensitive, like `keyword` and `boolean`).
- **`punctuation`** takes a `.` before `\s*[\[\w$]` (`. a`, `.[`, `.$x`); any other `.` is `dot`
  (alias `important`).

## Planted bugs

Each was planted alone and caught (restored from a copy afterwards):

| Bug                                                                      | Caught by                           |
| ------------------------------------------------------------------------ | ----------------------------------- |
| `number`: no fallback to `\b\d+` after `\b\d+\.` fails (`1.x`)           | `number[0]` matcher, tokens, corpus |
| `string`/`property`: lookbehind allowed before `from` (search at `from`) | `string[0]`, `property[0]` matchers |
| string body: `\` before `\n` taken as an escape                          | tokens (random, long random)        |
| `function`: `def` case-sensitive in its last letter                      | tokens (random, other whitespace)   |
| `interpolation`: backslash parity not checked                            | `interpolation[0]` matcher, tokens  |

Pieces were added after the third and fourth (`"a\\\nb"`, `DEF ab`, `dEF Xy`) so the matcher
comparisons see them too.

## Growth

`scripts/growth.ts jq`: 0 of 998 inputs grow faster than 8x. Probed by hand at 4k, 16k and 64k
(and 256k, 1M for ours): string openers before comments (`"#`, `"#\n`, `"\(#`), unclosed
interpolations (`"\(`, `"\("`, `"\((`, `"\(((`, `\("`), nested and empty groups (`"\(()"#`,
`"\("\(")"`), escaped openers (`"\\\("`), properties (`"a":"`, `"k" "`, `"a" :`), `def `, `1.`.
All are linear here. Three are quadratic in Prism and are `growth()` cases in
`test/parity/jq.test.ts`: an unclosed `\(` stops one string, the next quote opens a string that
closes inside the comment after it, swallowing the comment's start, and Prism matches the comment
again from after that string, once per unit.

| Unit (repeated) | Prism 4k | Prism 16k | ours 4k | ours 16k | ours 64k | ours 1M |
| --------------- | -------- | --------- | ------- | -------- | -------- | ------- |
| `"\("#`         | 14.5 ms  | 177 ms    | 4.3 ms  | 3.9 ms   | 18.7 ms  | 255 ms  |
| `"\(()"#`       | 5.4 ms   | 85.8 ms   | 0.5 ms  | 2.2 ms   | 19.6 ms  | 217 ms  |
| `"\(\n"#`       | 7.7 ms   | 123 ms    | 0.6 ms  | 2.5 ms   | 14.4 ms  | 287 ms  |

(Best of three, one process, this machine under load from other jobs.)

The string body and the interpolation body are memoized on the text (`jq-string`,
`jq-interpolation`): each is a loop with one way through, and the regex has nothing to give back
that a later `"` or `)` could use, so where a body stops doesn't depend on where it started. The
greedy matchers find `"` by lookup (`nextOccurrence`).

## Speed

`check-language`: 298 files, 181,113 characters, warm 16.3 ms against Prism's 13.1 ms (1.24x),
cold 50.2 ms against 38.7 ms.

## For a reviewer

- Real code: about 286 RosettaCode solutions, Prism's 10 fixtures and the only two distinct
  `.jq` files on this machine (nixpkgs' `generate-step-summary.jq`, jq's manual `anchors.jq`).
  `test/corpus/github.json` has no jq files yet.
- `interpolation` scans backwards over the backslashes before each `\(` (not past `from` for the
  lookbehind's character); it only runs inside string tokens, so the texts are short.
- `property` and `string` are separate greedy searches over the same quotes; `property` checks
  the colon after each closed string, so a text with many strings and no property scans them all
  once per search (as Prism's regex does), with the bodies memoized.
