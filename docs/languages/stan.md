# Stan

`src/languages/stan.ts`, from `prism-stan.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `string` (the only greedy one), `directive` (alias
`property`), `function-arg` (alias `function`), `constraint` (with `expression`, `property`,
`operator`, `punctuation` inside; `expression` is Stan again), `keyword` (three patterns: the
program blocks with alias `program-block`, the keywords, the higher-order functions),
`function`, `number`, `boolean`, `operator`, `punctuation`.

## Prism quirks reproduced

- **`#` opens a line comment unless `include` follows it** (`#(?!include)`): `#includes` and
  `#include_x` are neither comment nor directive (`\b` fails after `#include`), so they become
  `#` then ordinary tokens.
- **`directive`** is per line (`m`): only spaces and tabs may come before `#include` (not U+00A0
  or `\v`), and a fragment's start counts as a line start (`"x"#include y` has a directive
  after the string).
- **Strings take printable ASCII only** (`[\x20\x21\x23-\x5B\x5D-\x7E]`): a backslash, a tab,
  a line break or any non-ASCII character in between means no string at that quote. There are no
  escapes: `"x\"` is no string, and its last quote can open the next one.
- **`data` is a program block only before `{`** (`\bdata(?=\s*\{)`, spaces including line breaks
  allowed), otherwise a plain keyword; the other block names need no `{`.
- **`function-arg`**: a higher-order function's name (whole word: `ode_rk45_tol`, not `ode_rk`),
  spaces, `(`, spaces, then an ASCII letter starting the argument (`reduce_sum(_f` has none).
- **`constraint`**: `int|matrix|real|row_vector|vector` (whole words, as `\s*<` must follow),
  then `<` to the first `<` or `>`; a `<` first means no constraint at that word. Inside,
  `expression` runs from after `=` (and spaces) lazily to the first point where `\s*>` ends the
  token's text or `,\s*\w+\s*=` follows; its loop moves one non-space or one whole run of
  spaces at a time, so the end is checked only after a non-space or at the end of a space run.
  `<lower= >` and `<lower=>` have no expression (the `\S` would be the closing `>`, and nothing
  is left for the lookahead). `punctuation` is `^<|>$|,` without `m`: only the token text's first
  `<` and last `>`.
- **`number`** (`i` flag, ASCII folding: `E`/`e`, `i`/`I`): when the fraction's tail fails
  `(?!\w)`, the regex gives the `.` back and the integer part stands alone (`1.5e` and `1.x` give
  `1`; `1.` before a space is `1.`). An exponent or an `i` given back leaves a word character
  next, so they never help. `.5` needs no word character before the `.` (`\B`).
- **`function`** and the constraint's `property` are `\b[a-z]\w*` with `i`: the word's first
  character must be an ASCII letter (`_g(` and `1f(` have no function).

The word patterns before a character (`function-arg`, `constraint`, `function`, `property`) jump
to the `(`, `<` or `=` and read back over spaces and the word: each word belongs to one such
character, so the matches come in the regex's order. The word has to start at `from` or later.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught by the first run:

| Bug                                                                 | Caught by                                                            |
| ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `number` keeps `1.5` before `e` instead of giving the `.` back      | `number[0]`, random input (all three kinds)                          |
| a backslash allowed inside a string (escape rule)                   | `string[0]`, random input (all three kinds)                          |
| exponent `E` lower case only (case folding)                         | `number[0]`, random input (all three kinds), real files              |
| any whitespace (not only space and tab) before `#include`           | `directive[0]`, random input (all three kinds), real files           |
| `expression`'s `>$` holds at any `>` (lookahead edge)               | `constraint[0] > expression[0]`                                      |
| a `#` comment ends only at `\n` (line-terminator rule)              | `comment[0]`, random input (all three kinds)                         |
| a word before `(`/`<`/`=` starting before `from` (lookbehind start) | `function-arg[0]`, `constraint[0]`, its `property[0]`, `function[0]` |
| `1.` taken only with fraction digits after it                       | `number[0]`, random input (all three kinds), real files              |

A review planted six more; two first survived and now have pieces:

| Bug                                                               | Caught by                                                       |
| ----------------------------------------------------------------- | --------------------------------------------------------------- |
| a string body also takes DEL (`c <= 0x7f`)                        | `string[0]`, random input (all three kinds), via `"a\x7fb"`     |
| `E`/`i` folded with `toLowerCase` (U+0130 `İ` folds onto `i`)     | `number[0]`, random input (all three kinds), via `2İ`, `1.5e3İ` |
| `function-arg` skips only ASCII spaces after `(`                  | caught before                                                   |
| `\w+` in the expression's `,\s*\w+\s*=` takes non-ASCII           | caught before                                                   |
| directive's `^` only after `\n`                                   | caught before                                                   |
| a block comment's close searched from `q+1` (`/*/` closes itself) | caught before                                                   |

The lookbehind-start plant shows only in the matcher tests: in a tokenize, a non-greedy
pattern runs on its fragment from 0.

## Growth

`check-language`'s growth search: 0 of 635 inputs grow faster than 8x. Rematch cascades probed
by hand (each unit repeated to 4k and 16k characters, ms, Prism / ours; `\t` is a tab):

| Unit      | 4k        | 16k        |
| --------- | --------- | ---------- |
| `"/*`     | 4.2 / 3.2 | 30.3 / 2.6 |
| `"/*"`    | 1.4 / 0.5 | 23.8 / 1.3 |
| `"#"`     | 1.9 / 1.1 | 31.2 / 3.6 |
| `/*"`     | 1.6 / 0.8 | 27.5 / 2.8 |
| `"\"//`   | 2.2 / 2.6 | 22.7 / 3.1 |
| `"//"/*`  | 2.3 / 1.0 | 30.7 / 3.1 |
| `a="/*`   | 1.1 / 0.5 | 15.9 / 2.4 |
| `"//"; `  | 3.6 / 4.7 | 14.2 / 3.3 |
| `"\"#`    | 1.5 / 2.8 | 18.1 / 9.7 |
| `"\t"#`   | 1.4 / 1.1 | 19.0 / 4.4 |
| `"é"//`   | 1.1 / 0.9 | 14.8 / 3.6 |
| `x="//"<` | 0.9 / 0.8 | 11.4 / 3.4 |
| `"#"/*`   | 2.1 / 1.2 | 28.0 / 5.0 |

Prism is quadratic on these (a string swallows a comment that starts inside it, and the comment
is matched again); ours is linear: comment starts, `*/` and line ends by lookup
(`nextOccurrence`, `nextLineEnd`), and a string's body memoized (`stan-string`). They are in
`test/parity/stan.test.ts` as growth cases. Constraints, `#include` and the word patterns
(`int<`, `int<a=b,c=`, `reduce_sum(`, `f(`, `"#include\n`, …) are linear in both.

## Speed

`check-language`: warm 38.7 ms against Prism's 30.1 ms on the 121 corpus files (462k
characters), ratio 1.28 (cold 138 / 84 ms). Most of our time is the engine and `words()`.

## For a reviewer

- The corpus is GitHub's 111 files plus Prism's 10 fixtures: RosettaCode has no Stan category
  and this machine has no `.stan` files. Real code with constraints (`<lower=…, upper=…>`) is
  well represented; `#include`, `ode_*`/`map_rect` calls and imaginary literals are rarer and
  rely on the fuzz pieces.
