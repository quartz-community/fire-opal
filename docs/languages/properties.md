# Properties

`src/languages/properties.ts`, from `prism-properties.js` (no other component changes it, no
hook). Token types in Obsidian's order: `comment`, `value` (alias `attr-value`), `key` (alias
`attr-name`), `punctuation`. No pattern is greedy, so there are no rematches; every pattern but
`punctuation` has `^` with the `m` flag.

## Prism quirks reproduced

- **A comment keeps its leading blanks** (`^[ \t]*[#!].*$`, no lookbehind): `  # c` is one
  comment token from the line start. Blanks are only space and tab: `\v#`, `\f#` and `U+00A0#`
  are no comments. `.*` stops at U+2028 and U+2029 too, and `^` holds after them, so `a<U+2028>#`
  has a comment.
- **So does a key** (`^[ \t]*KEY(?= *[=:]| )`): the `attr-name` token starts at the line start.
- **The key is fixed by its greedy run.** Its units are an escape (`\` with the next character, or
  `\` with `\r\n`) or a character that is no `\`, no `\s`, no `:`, no `=`. A blank is no unit and
  a `\` always starts an escape, so backtracking can't end the key anywhere useful but at the end
  of its run: a key followed by a tab, `\v`, U+00A0 or a line break is no key (and has no value),
  and a `\` at the very end of the text ends the key before it.
- **Escapes run over line breaks**: `a\<LF>b = c` is one key over two lines; `\` + U+2028 too.
  `k = v\<LF>w` is one value over two lines (the value's units are an escape or anything but `\`,
  `\r`, `\n`, so U+2028 is an ordinary value character).
- **Separator choice** (`(?: *[=:] *(?! )| )`): spaces, `=` or `:`, then all spaces (giving one
  back would leave a space for `(?! )`), then the value. If there is no value there (`k =` at a
  line end, or `k = \`at the end of the text), the second alternative takes one space after the
  key and the value from right after it: `k =` has the value `=`, `k  =` the value ` =`. Only
  space counts here, a tab after the key is no separator.
- **`value` comes before `key`**, so the key is matched in the fragment that ends at the value;
  a line whose value is missing (`k=` followed by a line break) has a key and a `=` punctuation.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                            | Caught by                                                  |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| no fallback to the one-space separator after `=`/`:` (backtracking)            | `value[0]`, random input (all three kinds)                 |
| the comment's `^[ \t]*` walks back past `from` (lookbehind edge)               | `comment[0]`                                               |
| `\` + `\r\n` taken as `\` + `\r` (escape rule)                                 | `value[0]`, `key[0]`, random input                         |
| the value stops at U+2028 (line-terminator rule)                               | `value[0]`, random input with other whitespace, long input |
| the key's class lets U+00A0, `\v`, `\f` through (`\s` as blanks + line breaks) | `value[0]`, `key[0]`, random input                         |
| the comment ends only at `\n` (line-terminator rule)                           | `comment[0]`, random input                                 |
| no skip-ahead after a failed key (every line start tried)                      | the four `growth` cases (tokens stay the same)             |

## Growth

`check-language`'s growth search: 0 of 512 inputs grow faster than 8x. Repeat units probed by
hand (best of 3, ms; `<LS>` is U+2028):

| Unit       | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ---------- | ------------------- | -------------- |
| `a\<LF>`   | 0.20 / 0.13 / 0.49  | 9.34 / 148.29  |
| `a\<CRLF>` | 0.48 / 0.13 / 0.51  | 7.97 / 125.19  |
| `a\<LS>`   | 0.23 / 0.27 / 1.07  | 8.93 / 148.35  |
| `\<LF>`    | 0.03 / 0.13 / 0.50  | 10.76 / 169.49 |
| `a\<LF>\t` | 0.32 / 1.01 / 2.22  | 0.07 / 0.22    |
| `#<LS>`    | 4.53 / 3.20 / 13.84 | 2.21 / 2.05    |
| `a=<LF>`   | 1.46 / 2.52 / 11.69 | 0.83 / 1.18    |
| `:<LS>`    | 0.47 / 2.07 / 9.26  | 0.30 / 1.47    |
| `a\`       | 0.04 / 0.16 / 0.65  | 0.03 / 0.09    |
| `k \`      | 0.02 / 0.08 / 0.29  | 0.02 / 0.05    |

Prism is quadratic (~16x per 4x) on a key continued over escaped line breaks to the end of the
text: there is a line start after every escaped break, and from each one `value`'s and `key`'s
regexes run the key to the end and fail. Ours continues after a failed key's end (every line
start inside a key follows an escaped line break, so its key ends at the same place and fails
alike; the one between an escaped `\r` and `\n` starts with `\n` and fails at once). These four
are `growth` cases in `test/parity/properties.test.ts`; planting the per-line-start scan back
makes them fail. No pattern is greedy, so there are no rematch cascades to probe. The rows with
many small tokens (`#<LS>`, `a=<LF>`, `:<LS>`) are slower than Prism by a constant (token
allocation) but linear.

## Speed

From `check-language` (44 corpus files, 119,114 characters):
`warmMs {"ours":2.1,"prism":1.3}`, ratio 1.6; cold 26.6 ms against 7.1 ms.

## For a reviewer

- The skip-ahead in `fromLineStarts` (after a failed line start, continue at the key's end) is
  the one place the matchers differ in structure from the regexes; its argument is in the
  comment above it.
- The corpus is 44 files (all distinct `.properties` files found on this machine, deduplicated
  by content: OpenJDK confs, Gradle/Maven wrappers, Flutter templates, termux themes, NSPR,
  docbook). Fewer than the 50 asked for: no more exist locally outside jars.
