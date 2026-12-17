# WebAssembly (text format)

`src/languages/wasm.ts`, from `prism-wasm.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (`\(;[\s\S]*?;\)`, then the greedy `;;.*`), `string`
(greedy `"(?:\\[\s\S]|[^"\\])*"`), three `keyword` patterns (`\b(?:align|offset)=` with an
`operator` `=` inside; typed instructions such as `i32.add` and `memory.grow` with a
`punctuation` `.` inside; plain keywords), `variable`, `number` and `punctuation` (`[()]`). No
pattern has flags or a lookbehind group; the edges are `\b`s.

## Prism quirks reproduced

- **`(;)` is no comment**: the lazy body is followed by `;)`, which can't reuse the opener's `;`.
  `(;;)` is one. A `(;` without a `;)` after it is no comment, and then neither is a later one.
- **Line comments end at any line terminator** (`.`): `\n`, `\r`, U+2028, U+2029.
- **Strings span lines, and a backslash escapes anything** (a line break included). A string
  without a closing quote is no match at all: every later quote lies inside it as an escaped `\"`,
  so a string from there runs into the same end (the matcher returns no match without trying
  them; Prism's regex tries each, which is quadratic, see below).
- **A typed instruction gives its name back** when no `\b` follows it: `i32.add_x` is the keyword
  `i32` (the dot is a non-word character), `i32x` nothing. `memory.growx` is not the typed
  keyword, and `memory` is then a plain keyword. At most one of the expanded instruction names
  can match with a `\b` after it, so their order doesn't matter.
- **`align=`/`offset=` need a `\b` before them** (`xalign=` isn't one), and run before the plain
  keywords, so `offset=` is the first pattern's token and `offset` alone the third's.
- **Numbers backtrack to the integer**: `1.5x` gives `1` (the fraction is given back, and the
  dot is a `\b`), `1.5e3x` also `1`, `1e5x` nothing; the regex's order is fraction and exponent,
  fraction, exponent, integer alone, the first with a `\b` after it. A sign is taken whenever a
  number follows it, whatever precedes it (`a-1` gives `-1`).
- **Hex fractions and NaN payloads stop at `E`/`F`** after their first digit: Prism's class
  there is `[\da-fA-D]`. `0x1.AE` is `0x1` (the fraction `.A` is followed by `E`, no `\b`), and
  `nan:0x1E` is `nan`. The first fraction digit may be `E`/`F` (`0x1.E` is one number).
- **Variables** take `$` and any run of `[\w!#$%&'*+\-./:<=>?@\\^`|~]`(ASCII only;`$$`is
one variable,`$é`and`$` alone none).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                         | Caught by                                                |
| --------------------------------------------------------------------------- | -------------------------------------------------------- |
| backtracking: a failed fraction doesn't fall back to the integer (`1.5x`)   | `number[0]`, random input (all three kinds), real files  |
| `\b` edge: `align=`/`offset=` without the `\b` before them                  | `keyword[0]`, random input (all three kinds)             |
| escape rule: a backslash before a line feed doesn't escape it               | random input (all three kinds)                           |
| line terminators: `;;` comments end only at `\n` (not `\r`, U+2028, U+2029) | `comment[1]`, random input (all three kinds), real files |
| class: hex fraction digits after the first accept `E`/`F`                   | `number[0]`, random input (all three kinds), real files  |
| edge: `(;)` taken as a comment (close searched from the opener's `;`)       | `comment[0]`, random input (all three kinds)             |

There is no case folding (no `i` flag): the typed and plain keywords, `inf`, `nan` and `0x` are
lower case only, which the pieces exercise (`0X1`).

## Growth

`check-language`'s growth search: 0 of 621 inputs grow faster than 8x. Repeat units mixing the
two greedy openers (`"`, `;;`), the block comment's opener and escapes, probed by hand (ms, best
of 3, the built package; Prism at 4k and 16k characters):

| Unit     | Prism 4k / 16k | Ours 16k / 64k / 256k           |
| -------- | -------------- | ------------------------------- |
| `\"`     | – / 231.7      | 3.9 / 7.8 / 19.1                |
| `(;"`    | 3.3 / 39.6     | 2.1 / 7.4 / 35.9                |
| `"(;`    | 5.5 / 41.6     | 1.4 / 7.8 / 56.4                |
| `(;;;"`  | 1.4 / 25.6     | 1.7 / 0.5 / 2.0                 |
| `$x(;`   | 2.1 / 28.4     | 13.8 / 17.6 / 76.8              |
| `(;\n`   | – / 42.6       | 0.9 / 5.6 / 44.4                |
| `";;\n`  | 0.5 / 3.7      | 3.3 / 36.2 / 184.6              |
| `";;"\n` | 0.8 / 3.9      | 27.1 (64k) / 129.0 / 675.6 (1M) |
| `"\\`    | 7.0 / 1.4      | 1.2 / 6.3 / 31.5                |

Prism is quadratic on every unit with an unclosed `(;` (its non-greedy regex searches each
fragment for `;)` to the end) and on escaped quotes (its string regex tries every later quote);
ours finds `(;` and `;)` by lookup and stops at the first quote's string. The first five are in
`test/parity/wasm.test.ts` as `growth()` cases. The `";;` mixes (a string swallowing a line
comment, Prism's rematch) grow about 5x per 4x in ours at 256k to 1M characters (GC included):
linear enough, nothing to fix.

## Speed

`check-language`: 141 files, 2,822,377 characters (the GitHub files include the WebAssembly spec
tests, some large); cold ours 866.7 ms / Prism 531.2 ms, warm ours 257.9 ms / Prism 212.4 ms
(ratio 1.21). Final run: cold 320.2 / 240.8 ms, warm 155.2 / 113.9 ms (ratio 1.36).

## For a reviewer

- The corpus is RosettaCode's 14 solutions, 117 GitHub files (WebAssembly's spec and GC tests
  among them) and Nix's 5 functional-test `.wat` files (the only `.wat`/`.wast` files on this
  machine), plus Prism's fixtures: 141 files.
- Many real files use the newer text-format names (`local.get`, `i32.trunc_f32_s`); Prism's
  grammar knows only the old ones, so those give the type keyword and no instruction. Reproduced
  as is.
