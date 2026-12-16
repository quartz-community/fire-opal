# gdscript

`src/languages/gdscript.ts`: prism-gdscript.js as Obsidian loads it (Godot's scripting language).
No other component modifies it and it has no hook; the effective grammar
(`scripts/dump-grammar.ts gdscript 3`) is prismjs 1.30.0's file. It requires no other language
and has no inside grammars or aliases. No shared file changed apart from `registry.ts`
(generated).

Only `string` is greedy; the rest run on the text between tokens.

## Prism quirks reproduced

- `comment` `#.*` comes first and isn't greedy: a `#` inside a string is a comment start unless
  the greedy string swallows it afterwards (the engine's rematch does the rest).
- `string` `@?(?:("|')(?:(?!\1)[^\n\\]|\\[\s\S])*\1(?!"|')|"""(?:[^\\]|\\[\s\S])*?""")`:
  - a one-line string ends at its first unescaped quote of the same kind, and only LF stops it:
    CR, U+2028 and U+2029 are ordinary body characters; a backslash escapes anything, LF included
    (`"a\` + LF + `b"` is one string). A backslash at the very end fails the string.
  - the closing quote must not be followed by either quote (`"a"'` is no `"a"` string; the loop
    can't give back to an earlier quote, since no loop item starts with one). So `""` followed by
    `"` is no empty string, and `"""…"""` is then the triple string, whose lazy body stops at
    the first `"""` outside an escape.
  - `'''` is no triple string: `''` fails the lookahead, then `''` (the second and third quote)
    does too if another quote follows; otherwise `''` is an empty string.
  - an `@` just before the quote belongs to the token (`@"node/path"`, `@'x'`), if it is at the
    search start or later.
- `class-name` (lookbehind, `m` flag): the alternatives at one start differ in their first
  characters, and every quantifier's longest run is its only working choice (giving back a blank
  leaves a blank before a name, giving back a word character leaves one before `:`), so each
  start has at most one match. `^` (any line terminator, or the fragment's start) only for
  `class`, `class_name`, `extends` (each needs a space or tab after) and `export(`; `\bas`,
  `\b(?:const|var)[ \t]` (exactly one blank, then more) and `[,(]` anywhere. The type after `:`
  is the token, so `func f(a: Item, b: int) -> Item` gives three class names, and so does
  `(x:y`. `var a:=1` has none (`=` is no name start). Only spaces and tabs count as blanks
  (U+00A0 does not).
- `function` `\b[a-z_]\w*(?=[ \t]*\()` (`i`, no `u`: ASCII letters only): only a whole word can
  be a name; blanks before `(` are spaces and tabs only. `1a(` is nothing.
- `number[0]`: backtracking decides. Only the longest integer run counts (a shorter one leaves a
  word character after it, so no `\b`). With a `.`: the longest fraction with an exponent, then
  without, then the empty fraction, which always holds before a digit or `_` (`1.5x` is `1.`,
  `1.e` is `1.`, `1.e5` is one number); without a fraction `1.` + space backs off to `1`. `_`
  counts as a digit everywhere (`1_000`, `._`, `1e-_`). `\B\.` needs no word character before the
  dot (`a.5` has no number). `0b12` and `0xg` fall back to the decimal branch, which fails at
  the letter. Lowercase `e`, `0b`, `0x` only (`1E5`, `0X1` are nothing).
- `number[1]` `INF|NAN|PI|TAU`, `constant` `\b[A-Z][A-Z_\d]*\b` (a whole word; `ABc` is nothing),
  `boolean`, `keyword` (`class`/`class_name`, `break`/`breakpoint`, `master`/`mastersync`, … the
  longer word wins where the shorter fails its `\b`).
- `operator`: `->`, `:=`, `&&`, `||`, `<<`, `>>` before the single characters with an optional
  `=` (so `<<=` is `<<` then `=`); a lone `:` is punctuation.

## Planted bugs

Each planted alone (a copy of the file, restored by `cp`), the parity suite run
(`npx vitest run test/parity/gdscript.test.ts`):

| Bug                                                                     | Caught by                                 |
| ----------------------------------------------------------------------- | ----------------------------------------- |
| number: no fallback to the empty fraction (`1.5x` → `1.`; backtracking) | `number[0]`, random input                 |
| string: `@` before `from` accepted (lookbehind edge)                    | `string[0]`                               |
| string: backslash before LF stops the body (escape rule)                | `string[0]` (after adding pieces), random |
| string: CR ends a one-line string (line-terminator rule)                | `string[0]`, random input                 |
| function: name start lowercase only (case folding)                      | `function[0]`, random input, real files   |
| class-name: `^` only after LF (line-terminator rule)                    | `class-name[0]`, random input             |
| string: closing quote followed by `'` accepted (lookahead)              | `string[0]`, random input                 |
| class-name: no further blanks after `const `/`var `                     | `class-name[0]`, random input             |
| string: one-line body scan not memoized                                 | the growth tests in `gdscript.test.ts`    |

The escape-before-LF bug was first caught only by the token comparison on random input; the
pieces `"a\` + LF + `b"` and `'\` + LF + `'` now make the matcher test catch it too.

## Growth

`scripts/growth.ts gdscript`: 0 of 616 inputs grow faster than 8x.

Fixed (in `gdscript.test.ts`): unclosed strings whose backslashes escape the next quote, on one
line (`"\`, `'\`, `"""\` repeated). Every quote opens a string whose body runs to the end of the
line (or text) and fails. Prism is quadratic; ours memoizes the body scans (`gdscript-dq`,
`gdscript-sq`, `gdscript-triple`). Best of three, ms:

| Unit repeated | ours 4k / 16k / 64k / 256k | Prism 4k / 16k / 64k |
| ------------- | -------------------------- | -------------------- |
| `"\`          | 2.2 / 4.6 / 18.6 / 76      | 12 / 207 / 3072      |
| `'\`          | 1.2 / 6.6 / 19.1 / 84      | 13 / 188 / 3411      |
| `"""\`        | 3.8 / 5.9 / 33.7 / 149     | 4.2 / 60 / 895       |

Without the one-line memo, the `"\` and `'\` growth tests fail.

Probed by hand (4k, 16k, 64k, and 256k for ours; all linear, no rematch cascade found): openers
mixed with comment openers and other quote kinds (`"""#`, `#"""`, `"#`, `#"`, `"""'`, `'"""`,
`"""'#`, `'''#`, `""#"`, `'"#`, `"""#"`, `"""#'`, `"""x"#`, `"""` + LF + `#`, `#` + LF +
`"""`, `#"""` + LF + `"`), unclosed and doubled strings (`"a""`, `"""a""`, `""'"`, `""""\`,
`""""""'`, `"` + LF + `"""`, `"""` + LF + `'`, `"` + CR, `"` + U+2028, `@"`, `@"\`),
class-name starts without a name (`(a `, `( a`, `,a`, `,a:`, `(a:`, `var a`, `const a:`, `-> `,
`->` + tab, `class `), and numbers, variables, functions and constants (`1.`, `1.5x`, `1e`,
`.5e`, `0b1`, `0x`, `$`, `$a`, `a(`, `A_`). Prism's only greedy pattern is `string`, and the
comment that a string swallows ends its line, so cascades stay one level deep.

## Speed

`scripts/check-language.ts gdscript`: 188 real files, 710,797 characters; warm ours 33.2 ms,
Prism 22.9 ms (ratio 1.45); cold ours 64.5 ms, Prism 39.3 ms.

On texts without tokens Prism's native regexes win by a larger factor (64k of `$`: ours 7 ms,
Prism 0.4 ms), but both are linear.

## For a reviewer

- `numberAt`'s backtracking analysis (only the longest integer part, then the three fraction
  choices) and `className`'s claim that each start has at most one match are the parts most worth
  re-reading.
- The corpus is thin on local files: this machine has only two distinct `.gd` files
  (nvim-treesitter's indent test and nvim-treesitter-context's test); the rest is RosettaCode
  (30 solutions), GitHub (150 files from `test/corpus/github.json`) and Prism's fixtures.
