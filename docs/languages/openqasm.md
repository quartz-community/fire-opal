# OpenQASM

`src/languages/openqasm.ts`, from `prism-openqasm.js` (alias `qasm`; no other component changes
it, no hook). Token types in Obsidian's order: `comment`, `string` (the only greedy one),
`keyword`, `class-name`, `function`, `constant`, `number`, `operator`, `punctuation`. The word
lists with an extra alternative (`#pragma\b`, `π|𝜏|ℇ`) are one matcher each (`wordsOr`): the
extra alternative can only match at a character that isn't `\w`, a word only at a word's start,
so the two never compete at one position.

## Prism quirks reproduced

- **Strings end at `\r`, `\n` and `\t`** (`[^"\r\n\t]*`), not at U+2028 or U+2029. A quote with
  one of them before the next quote of its kind opens nothing, and that next quote may open a
  string of its own. No escapes: a backslash is an ordinary character.
- **Comments**: a `/*` without `*/` is no comment (the text after it is tokenized on); `//` runs
  to any line terminator (`\n`, `\r`, U+2028, U+2029).
- **Keywords are case-sensitive** (`CX`, `OPENQASM`, `U` upper case; `cx`, `u` are plain).
  `def` comes before `defcal` and `in` before `include`/`inv`: the shorter one fails its `\b`, so
  the longer one wins. `#pragma` needs a non-word character after it (`#pragmas` is plain).
- **`function`** needs `\s*\(` after the name; `\s` includes U+00A0 and line breaks
  (`exp\n(` is a function).
- **`constant`**: `𝜏` is U+1D70F written as its two code units (no `u` flag); a lone high
  surrogate U+D835 is nothing.
- **`number`** (`i` flag, lookbehind `(^|[^.\w$])`): `1.` takes its dot, `.5` needs a digit, the
  exponent is taken only with digits (`2e+` is `2` then `e`, `+`), `1.2.3` is `1.2` then `.`,
  `3` stays plain (after a `.`), `$1`, `a1` and `a.5` have no number. The unit is the first of
  `dt|ns|us|µs|ms|s` that matches, case-insensitively. **`µ` under `i` without `u`** folds by
  upper case, so it matches U+00B5, U+039C (`Μ`) and U+03BC (`μ`): `5μs` and `5Μs` are numbers
  with a unit. No other character folds onto the unit letters (`ſ` upper-cases to `S`, but
  non-`u` folding never maps a non-ASCII character onto ASCII).
- **Operators**: `-->` is `--` then `>`; `>>=` and `<<=` before `>=`/`<=`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                  | Caught by                                                       |
| -------------------------------------------------------------------- | --------------------------------------------------------------- |
| exponent `e` taken without digits (backtracking)                     | `number[0]`, random input (all three kinds), the `qasm` alias   |
| number's lookbehind character allowed one before `from` (lookbehind) | `number[0]`                                                     |
| `\t` doesn't end a string (line-terminator / escape rule)            | `string[0]`, random input (all three kinds), the `qasm` alias   |
| `µ` folds only to itself, not U+039C / U+03BC (case folding)         | `number[0]`, random input (all three kinds), the `qasm` alias   |
| a line comment ends only at `\n` (line-terminator rule)              | `comment[0]`, random input (all three kinds), alias, real files |
| after `µ` / U+03BC / U+039C only a lower-case `s` (no `S`; review)   | random input (pieces `5µS`, `5μS`, `5ΜS`, `µ`, `μ`, `Μ`)        |

The lookbehind plant shows only in the matcher test: in a tokenize, a non-greedy pattern runs on
its fragment from 0, so `from` never lies after a usable lookbehind character.

## Growth

`check-language`'s growth search: 0 of 611 inputs grow faster than 8x. One review run flagged
`angle[20] theta = 2*π;\n` (11.5x at 6 ms); CPU time at 16k / 64k / 256k / 1M characters is
linear (2.5 / 12.2 / 96.6 / 422.1 ms), so that was timer and load noise at small sizes. No memo
was needed: a string's closing quote and its stops (`\r`, `\n`, `\t`) are found by `nextOccurrence`, a block
comment's close by `nextBlockClose`, a line comment's end by `nextLineEnd`; the word matchers and
`number` scan each character of a fragment at most once per call, and every call either matches
or ends the fragment.

Rematch cascades probed by hand (ms, best of 3, tsx, ours / Prism, at 4k / 16k / 64k
characters). Prism is quadratic on these (a string swallows a comment that starts inside it and
the comment is matched again on the rest; an unclosed `/*` is scanned to the end of the text
from each one); ours is linear. They are the growth cases in `test/parity/openqasm.test.ts`:

| Unit       | 4k        | 16k        | 64k          |
| ---------- | --------- | ---------- | ------------ |
| `"//"`     | 0.7 / 1.7 | 4.3 / 20.4 | 20.7 / 237.5 |
| `"//"; `   | 2.9 / 3.7 | 6.0 / 18.1 | 21.4 / 219.7 |
| `"/*"`     | 1.2 / 2.7 | 2.9 / 25.4 | 15.5 / 455.5 |
| `'/*"`     | 2.1 / 2.3 | 4.4 / 37.1 | 13.3 / 462.2 |
| `"/*'`     | 0.4 / 2.4 | 3.5 / 34.5 | 20.2 / 390.2 |
| `/*"`      | 1.1 / 2.9 | 5.6 / 27.5 | 21.9 / 537.5 |
| `'//'"/*"` | 0.6 / 1.2 | 3.4 / 15.9 | 18.0 / 359.4 |
| `1 /* `    | 1.6 / 5.4 | 4.0 / 12.4 | 27.3 / 274.4 |

Other units probed, linear in both: `"/*"*/`, `"a\t`, `"//'`, `"'//`, `'"//\n`, `//"\n"`,
`"\t'//`, `"/*"\n`, `"//"\n`, `/*'*/'`, `"/*"//`, `sin `, `#pragm `, `a.5 `. On texts with
few or no tokens (`"a\t`, `sin `, `#pragm `: 64k, ours 12 to 19 ms, Prism about 1 ms) Prism's
single failing native regex run per pattern is much faster than our per-character loops; both
are linear.

## Speed

`check-language` (148 files, 2,723,593 characters). First run: cold ours 589.5 ms / Prism
503.7 ms, warm 485.8 / 396.9 ms (ratio 1.22). Final run: cold 453.8 / 378.1 ms, warm 345.3 /
284.6 ms (ratio 1.21).

## For a reviewer

- RosettaCode has no OpenQASM, and this machine has no `.qasm` / `.oqasm` / `.qasm3` files
  (searched the whole file system), so `test/corpus/openqasm.txt` lists nothing. The corpus is
  GitHub's 139 files (`test/corpus/github.json`) and Prism's fixtures (148 files in all).
- `µ`'s case folding (U+039C, U+03BC) contradicts the common note "`i` without `u` folds ASCII
  only": non-`u` folding upper-cases each character and only refuses a non-ASCII character whose
  upper case is ASCII. Checked by brute force over the BMP for every unit letter.
