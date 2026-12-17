# WGSL

`src/languages/wgsl.ts`, from `prism-wgsl.js` (no other component changes it, no hook; the
effective grammar from `scripts/dump-grammar.ts wgsl 3` is the file's). Token types in
Obsidian's order: `comment` (greedy), `builtin-attribute` (with an `inside` grammar:
`attribute`, `punctuation`, `built-in-values`), `attributes`, `functions`, `keyword`, `builtin`,
`function-calls`, `class-name`, `bool-literal`, `hex-int-literal`, `hex-float-literal`, four
`decimal-float-literal` patterns, `int-literal`, seven `operator` patterns, `punctuation`.

Only `comment` is greedy, so there are no rematch cascades: every other matcher runs once on each
fragment between the tokens found so far (the engine calls it with `from` 0), and scans it
forward.

## Prism quirks reproduced

- **`comment`**: `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)`: an unclosed block comment runs to the end of
  the text (`$` without the m flag); `/*/` is an unclosed block (the `*` belongs to the opener);
  `//*` is a line comment. `.` stops at all four line terminators (U+2028, U+2029 too).
- **`builtin-attribute`** (`(@)builtin\(.*?\)`): the lazy `.*?` stops at the first `)` on the same
  line, so `@builtin(a(b)` is the token `builtin(a(b)`, and an `@builtin(` with no `)` before the
  line's end is nothing (then `attributes` doesn't know `builtin` either: `@` is punctuation,
  `builtin` a function call). Inside, `^builtin` is the `attr-name`, `(),` punctuation and the
  twelve builtin values `attr-value` (whole words only).
- **`attributes`** has the `i` flag and no `\b`: the first alternative that is a prefix wins
  (`@identity` gives `id`, `@sizeof` gives `size`, `@ID`, `@Location` match; `@workgroup` alone
  matches nothing). Folding is ASCII only (`i` without `u`): `@ſize` is no attribute (U+017F
  folds to `S` only with `u`).
- **`functions`** (`\b(fn\s+)[_a-zA-Z]\w*(?=[(<])`): `\s+` is any JavaScript whitespace (`fn` +
  U+00A0 + `g(`), and the whole name must be followed by `(` or `<` (`fn a b(` has none).
- **`function-calls`** (`\b[_a-z]\w*(?=\()`, i flag): a whole word that starts with a letter or
  `_` right before `(` (no space: `foo (` isn't one). `class-name` needs a whole word of ASCII
  letters and digits starting upper case: `A_b` and `Foo_` are not class names.
- **Numbers**: `hex-int-literal` needs a `\b` after the optional `i`/`u` and no `.`, `p`, `P` after
  it (`0x1.` and `0x1p3` fall to `hex-float-literal`). `hex-float-literal` has nothing required at
  its end, so `0x`, `0xg` (`0x`, then `g`), `0x1p+` (`0x1`) match. The decimal float patterns have
  no `\b` at their start: `a.5` gives `.5`, and `a1.5` gives `1.5` from inside the word; the
  exponent's sign is taken only if digits follow (`1e+x` has no exponent). `\b\d+[fh]\b` and
  `\b\d+[iu]?\b` only match whole words (`1fx` and `1ux` are nothing).
- **Operators**: seven patterns tried in order, each over every fragment. Alternation backtracks
  after a failed lookahead: `|=` is not `|` (`(?!=)`), and `||` is tried next. `(^|[^=])>=`
  matches `>=` at a fragment's start (an empty group, nothing cut) and otherwise needs a non-`=`
  before (`>>=` is `>>=` from `operator[2]`, but on its own `operator[4]` finds the `>=` in it).
  `-=` is the compound assignment (pattern 2) before `-(?!>)`; `->` is the last pattern, so in
  `a->b` the `-` is not an operator on its own and `->` is.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                             | Caught by                                           |
| ------------------------------------------------------------------------------- | --------------------------------------------------- |
| `operator[0]`: no fallback from `\|(?!\|)` to `\|\|` (alternation backtracking) | `operator[0]`, random input (all three), real files |
| `operator[4]`: no `^>=` at a fragment's start (lookbehind edge)                 | `operator[4]`, random input (all three)             |
| `builtin-attribute`: only `\n` ends `.*?` (line-terminator rule)                | `builtin-attribute[0]`, random input (all three)    |
| `attributes`: case-sensitive (case folding)                                     | `attributes[0]`, random input (all three)           |
| `function-calls`: lower-case first letter only (`i` flag)                       | `function-calls[0]`, random input, real files       |
| `hex-int-literal`: no `(?![.])` after the number (lookahead)                    | `hex-int-literal[0]`, random input, real files      |
| `functions`: `\s+` as ASCII space, tab, line feed only (whitespace class)       | `functions[0]`, random input (all three)            |

WGSL has no strings, so there is no escape rule to break; the whitespace class took its place.

## Growth

`check-language`'s first growth search flagged one input: `0xAp1f` repeated (one long word),
16.1x per 4x (104 ms at 16k, Prism 3.0x). Cause: the scanners of whole words found each word's
end before trying it, and after each `hex-float-literal` match the next fragment starts inside the
same word, so every match rescanned the rest of the word. Fixed by finding the end only after a
failed try. By hand (ms, best of 3, built package):

| Unit repeated | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------------- | ------------------- | -------------------- |
| `0xAp1f`      | 1.1 / 1.2 / 2.9     | 0.5 / 1.7 / 1.7      |
| `@builtin(`   | 0.7 / 1.3 / 5.1     | 0.6 / 6.7 / 99.0     |

`@builtin(` repeated on one line is quadratic in Prism (each `@builtin(` tries `.*?\)` to the
line's end); ours finds the next `)` and the next line end by lookup in the text index, so it is
linear. Both are growth cases in `wgsl.test.ts`.

Probed by hand at 4k / 16k / 64k, all linear for both: `/*//`, `/*`, `//*/` + line feed,
`@builtin(` + line feed, `@builtin(a)/*`, `/*"@builtin(`, `@builtin(/*)`, `fn fn(`, `0x1.8p3`,
`1.5.5`, `1e1e1`, `fn a`, `Ab_`, `a(`, `1f1u`, `...`, `=====`, `>=>=`, `0x`. With one greedy
pattern there are no rematch cascades between patterns. A few one-word inputs (`fn a`, `Ab_`,
`1f1u`, `0x` repeated: one word of 64k characters, almost no tokens) are 5x to 10x slower than
Prism, linearly: several JavaScript scans of the word against native regex failures.

## Speed

From `check-language` (120 corpus files, 2,382,088 characters), the final run:
`warmMs {"ours":231.8,"prism":163.2}`, ratio 1.42; cold 269.6 ms against 195.6 ms.

A first version (each word scanner and operator pattern calling a per-position function) was at
the 2x limit (warm 288.9 ms against Prism's 145.7 ms, ratio 1.98); first-character tables for the
word scanners and the operator patterns brought the corpus from 328 to 212 ms per pass.

## For a reviewer

- `comment` (the only greedy pattern) finds `//`, `/*`, `*/` by lookup (`nextOccurrence`,
  `nextBlockClose`) and line ends with `nextLineEnd`; `builtin-attribute` finds `)` and the line
  end the same way.
- The decimal float patterns without `\b` (`\d*\.\d+…`, `\d+\.\d*…`) jump to the first `.` that
  qualifies and walk back over digits to the match start, never before `from`.
- Corpus: no RosettaCode task has WGSL; 107 GitHub files (`test/corpus/github.json`), Prism's
  fixtures and 3 local files (`test/corpus/wgsl.txt`: nvim-treesitter's indent tests and
  rainbow-delimiters' sample; these are the only distinct `.wgsl` files on this machine), 120 in
  all, below the 50-300 target only in the local share.
