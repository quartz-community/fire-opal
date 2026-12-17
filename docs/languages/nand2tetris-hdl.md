# Nand2Tetris HDL

`src/languages/nand2tetris-hdl.ts`, from `prism-nand2tetris-hdl.js` (no other component changes
it, no hook). Token types in Obsidian's order: `comment` (`\/\/.*|\/\*[\s\S]*?(?:\*\/|$)`),
`keyword` (`\b(?:BUILTIN|CHIP|CLOCKED|IN|OUT|PARTS)\b`), `boolean` (`\b(?:false|true)\b`),
`function` (`\b[A-Za-z][A-Za-z0-9]*(?=\()`), `number` (`\b\d+\b`), `operator` (`=|\.\.`),
`punctuation` (`[{}[\];(),:]`). No pattern is greedy, has a lookbehind, flags or an `inside`
grammar, so there are no rematches: each pattern runs on the fragments the earlier ones left.

## Prism quirks reproduced

- **Block comments end at the fragment's end without `*/`**: `$` has no `m` flag, so an
  unclosed `/*` runs to the end of the text (comments come first, so the fragment is the
  text after the previous comment). `/*/` doesn't close itself: the lazy body starts after
  the `*`, so the next `*/` closes it.
- **`//` runs to a line terminator** (LF, CR, U+2028, U+2029).
- **Keywords and booleans are case-sensitive whole words**: `In`, `in`, `INPUT`, `_IN`, `IN1`,
  `TRUE`, `False` are no keywords/booleans (`in` is a common pin name in real chips).
- **`function`** is a word run (no `\w` before it) starting with an ASCII letter whose letters
  and digits are directly followed by `(`: `a_b(`, `1a(`, `a (` are no functions (backtracking
  gives back a letter or digit, never a `(`); `éa(` is one (`é` is no `\w`, so `\b` holds before
  `a`). Keywords and booleans come first, so `IN(` and `true(` keep those types.
- **`number`** is a whole word run of digits: `1a`, `a1`, `_1` have none; `é1` does.
- **`operator`**: `=` or `..` at each start, so `...` is `..` and text `.`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                         | Caught by                                                |
| --------------------------------------------------------------------------- | -------------------------------------------------------- |
| `function`'s run takes `_` too (`a_(` a function: backtracking rule)        | `function[0]`, random input (all three kinds)            |
| `function`'s `\b` refused after a non-ASCII character (`éa(`: \b edge)      | `function[0]`, random input (all three kinds)            |
| `/*` closed by `*/` starting at its own `*` (`/*/`: the comment-close rule) | `comment[0]`, random input (all three kinds)             |
| `//` ends only at LF (CR, U+2028 kept in the comment: line-terminator)      | `comment[0]`, random input (all three kinds), real files |
| keywords compared case-insensitively (case-folding rule)                    | `keyword[0]`, random input (all three kinds), real files |

The grammar has no escapes; the `/*/` rule takes that place.

## Growth

`check-language`'s growth search, final run: 0 of 485 inputs grow faster than 8x for 4x the text. An earlier run flagged `"    Mux16(a=a, b=b, sel=sel[0], out=o);\nTRUE"` repeated (ours 25.6x at 6 ms, Prism 2.2x at
1 ms): timer noise at a few milliseconds. Measured by hand (built package, best of 3, ours /
Prism ms at 16k → 64k → 256k characters): 2.8 / 3.7 → 5.7 / 3.3 → 37.5 / 37.9, the same curve
as Prism's (the 64k → 256k step is token allocation, Prism's too).

Probed by hand as well, all linear and on Prism's curve: `/*` (256k: 12.0 / 16.3), `/*/` (12.5
/ 12.5), `/* */` (10.4 / 11.6), `//\n/*` (10.3 / 8.8), `/*\n//`, `/`, `//`, `a(` (52.9 / 64.4),
`_a(` (28.2 / 34.0), `a_(` (28.9 / 22.8), `1a` (6.8 / 1.6), `IN`, `INx`, `..`, `.` (31.4 /
30.1). As no pattern is greedy there are no rematch cascades; every matcher is one pass that stops
at its first match, and the block comment's close is found by lookup (`nextBlockClose`). Inputs
with no match at all (`1a`, `/` repeated) are a few times slower than Prism's native regex scan in
absolute terms, but linear. No growth cases were needed in the test file.

## Speed

`check-language` (final run): 107 files, 75,527 characters; warm: ours 2.4 ms, Prism 2.1 ms (ratio 1.1); cold: ours 11.9 ms, Prism 9.9 ms. (An earlier run, on a busier machine: warm 4.2 / 3.7 ms, ratio 1.15.)

## Corpus

No RosettaCode language and no `.hdl` files on this machine (`test/corpus/nand2tetris-hdl.txt`
lists none), so the real code is the 100 GitHub files (several nand2tetris course solutions:
gates, ALU, RAM, CPU, Computer) and Prism's fixtures. The files are small and alike (the
course's chip skeletons), but reach every token type.
