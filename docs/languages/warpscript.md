# WarpScript

`src/languages/warpscript.ts`, from `prism-warpscript.js` (no other component changes it, no
hook, built on no other language). Token types in Obsidian's order: `comment`, `string` (the only
greedy one), `variable`, `macro` (alias `property`), `keyword`, `number`, `boolean`,
`punctuation`, `operator`. No inside grammars, no lookbehinds, no flags.

## Prism quirks reproduced

- **Character classes are JavaScript's** (no `u` flag): `\b` is ASCII, `\S` is ECMAScript's
  (`$a b` with U+00A0 or U+2028 between ends the variable there).
- **`comment`** (`#.*|\/\/.*|\/\*[\s\S]*?\*\/`): no lookbehind, so `x#y`, `a//b` and `///` all
  start comments; `.*` stops at `\n`, `\r`, U+2028, U+2029. An unclosed `/*` opens nothing (the
  next `#` or `//` is tried); `/*/` isn't closed by its own `*`. The pattern isn't greedy, so a
  string that starts before a comment and swallows its start cuts it: the rest of its line is
  matched again (see "Growth").
- **`string`** (greedy), three alternatives tried at each position:
  - `"…"` and `'…'`: one line. A backslash escapes any character but a line terminator (`\`
    before `\n`, `\r`, U+2028 or U+2029 ends the attempt: the quote opens nothing); an unescaped
    `\r` or `\n` ends it too, but a bare U+2028 / U+2029 is part of the string (`[^"\\\r\n]`).
  - `<'…'>`: across lines; closes at the first `'>` whose quote isn't escaped (`<'a\'>b'>` is one
    string); `'` not followed by `>` is content; a backslash before a line terminator, or at the
    end, fails it. At a `<'` the multi-line form is tried first; if it fails, the `'` one
    position later is tried as a one-line string (`<'a'` gives `<` and `'a'`).
  - Each loop step has exactly one way to go, so no backtracking changes the result.
- **`variable`** / **`macro`** (`\$\S+`, `@\S+`): run on fragments, so they stop at the previous
  token (`$a"s"` gives `$a`), and `$` or `@` followed by whitespace or the fragment's end is none.
- **`keyword`**, **`boolean`**: case-sensitive, alternation order only matters through `\b`
  (`FOR` / `FOREACH` / `FORSTEP`, `IFT` / `IFTE`; `TRUE` is no boolean, `T` and `F` are).
- **`number`** (`[+-]?\b(?:NaN|Infinity|\d+(?:\.\d*)?(?:[Ee][+-]?\d+)?|0x[\da-fA-F]+|0b[01]+)\b`):
  - the sign is taken whenever a body follows (`a-1` gives `a` and `-1`, `--1` gives `-` and
    `-1`);
  - backtracking: `1.5x` gives `1.` (the fraction's digits are all given back to find a `\b`
    after the `.`), `1. ` gives `1`, `1.e5` is one number, `1e+` gives nothing (`1` then `e` has
    no `\b`), `0x1F` is no decimal (`0` before `x` has no `\b`) but a hex number;
  - `0x` / `0b` are lower case only (`0X1F`, `0B1` are no numbers), hex digits either case.
- **`punctuation`** before **`operator`**: `<%` and `%>` are punctuation, so `<%` never gives the
  operator `<`. `operator` takes `>>>` / `>>` before `>=`, `<<` before `<=`, `+!` as one, a lone
  `=` is none; `AND`, `NOT`, `OR` need `\b` on both sides.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                | Caught by                                      |
| ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| `1.5x`'s fraction digits not given back (backtracking)                             | `number[0]`, random input (all three kinds)    |
| `AND` / `NOT` / `OR` without the closing `\b` (boundary edge)                      | `operator[0]`, random input (all three kinds)  |
| A backslash before a line break escapes it, in a long string's jumps (escape rule) | `string[0]`, random input (all three kinds)    |
| U+2028 ends a one-line string (line-terminator rule)                               | `string[0]`, random input (all three kinds)    |
| `\r` doesn't end a long one-line string (line-terminator rule, jumping phase)      | `string[0]`, random input (all three kinds)    |
| `'` before the end of the text closes `<'…` (lookahead `(?!>)` edge)               | `string[0]`, random input (all three kinds)    |
| `0X` accepted like `0x` (case)                                                     | `number[0]`, random input (all three kinds)    |
| `g` accepted as a hex digit                                                        | `number[0]`, random input (all three kinds)    |
| `<'…'>` and `'…'` scans share one memo                                             | long random input, input with other whitespace |

The `0X` plant first survived (no piece had `0X` followed by binary digits, the only case where
it changes a match: the planted code reads `0X` with the binary loop); pieces `0X1`, `0X10` were
added. Long string pieces (over 64 characters, with escapes and unclosed) reach the jumping
phase of the string scan.

## Growth

`npx tsx scripts/growth.ts warpscript`: 0 of 962 inputs over 8x. Probed by hand (rematch
cascades and unclosed openers mixed), ms per tokenize, repeated to 4k / 16k / 64k characters:

| Unit    | Ours            | Prism            | Why Prism is quadratic                                              |
| ------- | --------------- | ---------------- | ------------------------------------------------------------------- |
| `<'`    | 17.6 / 6.3 / 26 | 23 / 169 / 2,497 | each unclosed `<'` runs to the end of the text                      |
| `<'\a`  | 2.6 / 6.6 / 29  | 2.8 / 73 / 978   | the same, through every escape                                      |
| `<'/*`  | 0.6 / 2.3 / 8.7 | 4.7 / 80 / 1,199 | the same, block comments cut in between                             |
| `<'"`   | 0.4 / 1.7 / 11  | 3.1 / 46 / 882   | the same                                                            |
| `"/*`   | 0.4 / 1.3 / 7.8 | 1.9 / 30 / 451   | each unclosed `/*` searches to the end for `*/`                     |
| `"#"`   | 3.0 / 11 / 82   | 6.2 / 29 / 514   | a string swallows a comment's start; the rest of the line rematched |
| `<'#'>` | 1.7 / 7.0 / 25  | 1.9 / 21 / 333   | the same                                                            |
| `'//'`  | 1.4 / 8.0 / 22  | 1.3 / 20 / 332   | the same                                                            |

All are linear here and in `test/parity/warpscript.test.ts` (`growth`):

- the string scan reads its first 64 characters directly, then jumps by lookup
  (`nextOccurrence`) to the next close (`"`, `'` or `'>`), backslash and (one-line) line break,
  and remembers, per kind of string, where a scan from each escape ends (after 16 escapes);
- a line comment's `.*` is read directly for 256 characters, then found by lookup
  (`nextLineEnd`). Building the line-end table for every comment cost more than the scan in real
  code (a 46 KB file with one long string: most of its time), hence the two phases.

## Speed

`check-language` (85 files, 251k characters, machine load around 16 to 20): warm 7.8 ms
ours, 3.9 ms Prism (ratio 1.99), cold 36 ms vs 13.5 ms; an earlier run gave 1.44 (8.2 vs 5.7
ms), and an in-process alternating bench gives 1.57 to 1.66. Before the string scan jumped and the line comments were read directly,
the ratio was 4.1 (a remembered position per character of every long string, and the line-end
table built for each tokenize). The remaining difference is the engine and the many short
non-greedy scans (`number`, `operator`, `keyword`) on fragments, where V8's regexes are fast.

## For a reviewer

- No local `.mc2` files exist on this machine; the real code is GitHub's 76 files (some `.mc2`
  files there may be other formats with the same extension; parity holds for any input) and
  Prism's 8 fixtures. No RosettaCode language for WarpScript.
- The jumping phase of `quotedEnd` assumes the close, the backslash and the line breaks are the
  only characters that change the scan's state; the `\\.` escape consumes exactly the next
  character, so the next lookup starts after it (`\'>` doesn't close `<'…`).
