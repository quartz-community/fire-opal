# VHDL

`src/languages/vhdl.ts`, from `prism-vhdl.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `vhdl-vectors` (alias `number`), `quoted-function` (alias
`function`), `string`, `attribute` (alias `attr-name`), `keyword`, `boolean`, `function`,
`number`, `operator`, `punctuation`. No pattern is greedy and none has an `inside` grammar, so
there are no rematches: each matcher runs once over each fragment between the tokens found so
far.

## Prism quirks reproduced

- **A comment needs a character after `--`** (`--.+`): `--` at a line end is two `-` operators.
  `.` stops at all four line terminators (`\n`, `\r`, U+2028, U+2029).
- **Strings use backslash escapes, not VHDL's doubled quotes**: `"a""b"` is two strings, `"a\"b"`
  one. A backslash takes `\r\n` as one unit (or any one character), so `"\` + CRLF + `x"` is one
  string. An unescaped `\r` or `\n` fails the string, U+2028 and U+2029 don't.
- **Vectors come before strings and quoted functions**: `"0101"` and `"01UXZWLH-"` are vectors
  (`number`), so `"0"(` is a vector and `(`, not a quoted function. A bit string
  (`x"FF"`, `B"10_10"`, `o"7"`) needs `\b` before its letter: in `ax"FF"` the letter is inside a
  word, so `"FF"` is left to `string`. `x""` is no vector (`+`).
- **Quoted functions** (`"\S+?"(?=\()`) stop at the first `"(` at least two characters after the
  opening quote, across further quotes (`"a"b"(` is one token), and fail at any white space
  (`"a b"(` is a string). `""(` is not one (the lazy loop takes at least one character, so the
  `"` at +1 can't close it).
- **`attribute` (`\b'\w+`) needs a word character right before the `'`** (`clk'event`,
  `1'a`); `'0'` alone is a number (the character literal alternative of `number`), `a'0'` the
  attribute `'0` and a `'`.
- **Numbers**: `\d[\d_.]*` takes any digits, `_` and `.` (`1..2`, `1.2.3`, `1_` are one number);
  there is no `\b` at the end, so `12abc` is the number `12`; an exponent without digits is
  given back (`1e+` is `1`). Based numbers (`16#FF#`, `2#1010.1#E3`) fall back to the decimal
  alternative when the closing `#` is missing (`16#g#` is `16`). `e` is a hex digit inside `#…#`.
- **`function` (`\w+(?=\()`) can start inside a word** of its fragment (no `\b`), so after a
  token cuts a word its tail can be a function.
- **Case folding is ASCII only** (`i` without `u`), but unobservable: the non-ASCII letters that
  fold onto ASCII (U+017F `ſ`, U+0131 `ı`, U+212A Kelvin) are not `\w` and fold onto none of
  `[01uxzwlh-]` / `[oxb]` / `[\da-f]` / `e`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                               | Caught by                                                |
| --------------------------------------------------------------------------------- | -------------------------------------------------------- |
| quoted function: `"(` searched from +1 (lazy loop's minimum of one, backtracking) | `quoted-function[0]`, random input (all three kinds)     |
| attribute: `\b` not read before `from` (lookbehind edge)                          | `attribute[0]`                                           |
| string: backslash + CRLF takes only `\r` (escape rule)                            | `string[0]`, random input (all three kinds)              |
| `[01uxzwlh-]` without case folding                                                | `vhdl-vectors[0]`, `number[0]`, random input, real files |
| comment: `.` stops only at `\n` and `\r` (U+2028 ends it in Prism)                | `comment[0]`, random input (all three kinds)             |
| bit string without `\b` before the letter                                         | `vhdl-vectors[0]`, random input (all three kinds)        |

The attribute lookbehind plant is caught only by the matcher-level test: in the tokenizer a
fragment's matcher is always called from the fragment's start, where the character before is
outside the fragment either way.

## Growth

`check-language`'s first growth search flagged quoted functions in one long word (`""(`,
`"a"(`, `"(`, `"""(`, … 14-16x, ours 40-70 ms at 16k against Prism's 1 ms): each match leaves a
new fragment, and the matcher measured the run of non-space characters after the quote to its
end each time. It now walks only from the quote to the next `"(` (a white space character on the
way fails every quote before it, so the search continues after it): linear.

By hand, units mixing quotes, escapes, comment openers, bit strings, based numbers and quoted
functions (`"\"`, `"a`, `"`, `""`, `"--`, `"a\n`, `x"F`, `'0`, `"\"--`, `--"(`, `"(--`,
`"0"x"F"(`, `"\\\n"(`, `1#.`, …) at 4k and 16k: all linear for us. ms, best of 3:

| Unit   | Ours 16k / 64k / 256k | Prism 16k / 64k |
| ------ | --------------------- | --------------- |
| `""(`  | 4.4 / 4.1 / 22.8      | 2.7 / 2.8       |
| `"a"(` | 2.8 / 5.2 / 31.8      | 1.0 / 5.1       |
| `"\"`  | 4.7 / 4.8 / 31.2      | 152.8 / 2413.4  |
| `"a`   | 1.0 / 3.8 / 25.2      | 89.6 / 1413.1   |
| `"`    | 1.0 / 5.9 / 36.5      | 325.0 / 5394.9  |
| `in`   | 0.8 / 0.8 / 3.4       | 313.7 / 4999.9  |
| `1e`   | 0.3 / 1.0 / 4.0       | 307.2 / 5182.7  |
| `x"F`  | 2.7 / 4.9 / 18.0      | 49.1 / 777.4    |

Prism is quadratic on the last six (each start re-runs the regex over the rest: an unclosed
string body, a long word that `\b…\b` alternations or `\w+(?=\()` retry at every position).
Ours: the string body is memoized on the whole text (`vhdl-string`, through `located`), keyword
and operator searches skip whole words, `function` skips a word run once. All ten are growth
cases in `test/parity/vhdl.test.ts`. There are no rematch cascades (no greedy pattern).

## Speed

From `check-language` (176 corpus files, 2,907,956 characters):
`warmMs {"ours":104.5,"prism":107.5}`, ratio 0.97; cold 138.1 ms against 116.8 ms. The growth
search found 0 of 670 inputs above 8x after the quoted-function fix.

## For a reviewer

- `quotedFunction` caches the next `"(` across quotes (it only moves forward) and returns null
  as soon as none is left.
- The corpus is thin locally: 14 RosettaCode solutions, 150 GitHub files from
  `test/corpus/github.json`, Prism's fixtures, and 3 local files (ghdl's test files in nixpkgs,
  nvim-treesitter-context's `test.vhd`); no other VHDL sources exist on this machine.
