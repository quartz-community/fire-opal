# awk

`src/languages/awk.ts`: prism-awk.js as Obsidian loads it (also `gawk`). No other component
modifies it and it has no hook; the effective grammar (`scripts/dump-grammar.ts awk 3`) is
prismjs 1.30.0's file. It requires no other language and has no inside grammars. No shared file
changed apart from `registry.ts` (generated).

The first four token types are greedy (`hashbang`, `comment`, `string`, `regex`); the rest run on
the text between tokens.

## Prism quirks reproduced

- `hashbang` `^#!.*` (greedy, no `m` flag): only at the very start of the text; any later `#!` is
  an ordinary `comment`. Alias `comment`.
- `string` `(^|[^\\])"(?:[^\\"\r\n]|\\.)*"`: a `"` after a backslash never starts a string, even
  after an escaped backslash (`\\"`). The body stops at CR or LF, but takes U+2028/U+2029 as
  ordinary characters; a backslash before a line terminator (U+2028 included: `.`) or the end
  fails the string. The lookbehind character must lie at `from` or later (a string right at the
  start of a fragment that isn't the text's start is no match there).
- `regex` `((?:^|[^\w\s)])\s*)\/(?:[^\/\\\r\n]|\\.)*\/`: whether a `/` opens a regex depends only
  on the last non-space character before it (`\s`: line breaks and U+00A0 included): not a word
  character and not `)`. So `x = 4 / 2 / 1` has no regex, `a / b` neither, but `= /x/`, `( /y/`,
  `! /` and also `\/` (a backslash qualifies) do; a `/` preceded only by spaces from the start of
  the text opens one via `^`. Between that character and the `/` only spaces may lie, so each `/`
  has exactly one possible lookbehind start, and slashes in order give matches in order (`/ /x/`
  at the start: `^` with the `/` at 0 is tried first, giving `/ /`). The body has the same rules
  as a string's with `/` as the closer.
- `keyword`: `BEGIN|BEGINFILE`, `next|nextfile`, `printf?` need the trailing `\b`, so the longer
  word wins where the shorter fails it; `@include`/`@load` need `\b` only after (`a@load` is a
  keyword at the `@`; `@includes`, `@load_` are not). Case-sensitive (`begin` is nothing).
- `function` `\b[a-z_]\w*(?=\s*\()` (`i`, no `u`: ASCII letters only): only a whole word can be a
  name (giving back `\w*` leaves a word character before the lookahead); the spaces before `(`
  may include line breaks. A word starting with a digit (`1a(`) is nothing.
- `number` `\b(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|0x[a-fA-F0-9]+)\b` (no `i`): backtracking decides.
  `1.5x` and `1.5e` are `1` (the fraction and exponent are given back until `\b` holds before the
  `.`); `1e` is nothing; `1E5` is nothing (uppercase `E` isn't an exponent and `\b` fails before
  it); `0X1` is nothing, `0x1F` is one number, `0xg` nothing.
- `operator`: `--`, `++`, `!~`/`~`, `>&`, `>>`, `<<`, `**=`/`**`, single characters with an
  optional `=`, `&&`, `||`/`|&`, `?`, `:`. A lone `&` or `|` is nothing.

## Planted bugs

Each planted alone, the parity suite run (`npx vitest run test/parity/awk.test.ts`), restored from
a copy:

| Bug                                                                 | Caught by                               |
| ------------------------------------------------------------------- | --------------------------------------- |
| number: no fallback to the integer after a failed fraction (`1.5x`) | `number[0]`, random input               |
| regex: lookbehind character allowed before `from`                   | `regex[0]`, random input                |
| regex: `^` alternative accepted at any `from`                       | `regex[0]`, random input                |
| regex: `)` accepted before a regex                                  | `regex[0]`, random input                |
| string: lookbehind character allowed before `from`                  | `string[0]`, random input               |
| string/regex body: backslash before U+2028 accepted (escape rule)   | `string[0]`, random input               |
| string/regex body: U+2028 ends the body (line-terminator rule)      | `string[0]`, `regex[0]`, random input   |
| function: name start without uppercase letters (case folding)       | `function[0]`, random input, real files |
| number: exponent sign `-` not accepted                              | `number[0]`, random input, real files   |
| number: hex prefix `0X` accepted                                    | `number[0]`, random input               |
| body scans not memoized                                             | the growth tests in `awk.test.ts`       |

Survived, and equivalent: swapping `printf`/`print` in the keyword list (`print` fails `\b`
before an `f`, so `printf` is found next either way).

## Growth

`scripts/growth.ts awk` (550 inputs) flags five, all of the same kind, and Prism is worse on
each:

| Unit repeated | ours 4k → 16k  | Prism 4k → 16k |
| ------------- | -------------- | -------------- |
| `/"/`         | 23.9x, 1133 ms | 52.0x, 9930 ms |
| `[>/"/`       | 18.0x, 932 ms  | 54.9x, 9371 ms |
| `%?/"/`       | 18.6x, 825 ms  | 52.9x, 8598 ms |
| `[/"/in`      | 17.2x, 584 ms  | 55.8x, 6190 ms |
| `^=/"//`      | 17.1x, 479 ms  | 60.7x, 5671 ms |

Measured again (best of three, ms): `/"/` at 2k/4k/8k/16k: ours 10 / 41 / 169 / 692, Prism 24 /
145 / 1021 / 7764. This is Prism's own rematch cascade: the strings `"//"` are found first; the
regex `/"/` then starts before each string and ends inside it, swallowing it, and the string
pattern is tried again on the rest, where every following string now starts one quote earlier
and swallows the next one, to the end of the text. One cascade per regex: O(n) cascades of O(n)
tokens. Ours replays the same passes (needed to reproduce the token boundaries), so it is
quadratic too, but at a lower constant and without Prism's extra factor. Fixing it would need a
single-pass stage that reproduces the cascade's result.

Fixed (in `awk.test.ts`): an unclosed regex body after escaped slashes (`\/`, `=\/`, `\/\\`
repeated on one line). Every `\/` opens a regex (a backslash is an allowed lookbehind character)
whose body runs to the end of the line and fails. Prism: 4k 9.6 ms, 16k 94 ms, 64k 1560 ms; ours
3.2 / 5.7 / 25 ms. Ours memoizes the body scan (`awk-regex`, and `awk-string` for strings);
without the memo the growth test fails at 16x.

Probed by hand (4k, 16k, 64k, 256k, linear): units mixing openers, `"#`, `#"`, `/#`, `"/`, `=/#"`,
`"/=`, `=/"#`, `(/"`, unclosed strings and regexes (`"a\`, `"\` + line break, `=/` + line break,
`(/[`, `=/` + U+2028), spaces before slashes (`/ `, `=/ /`, `=\n/`), `a(`, `1.5e`, `$`, `@`.

## Speed

`scripts/check-language.ts awk`: 403 real files, 411,651 characters; warm ours 19.9 ms, Prism
18.7 ms (ratio 1.06); cold ours 59.3 ms, Prism 44.2 ms.

## For a reviewer

- `regex`'s lookbehind reasoning (one candidate start per slash, found by scanning back over
  spaces no further than `from`) is the part most worth re-reading.
- The local corpus (`test/corpus/awk.txt`, 99 files) is mostly gawk's bundled library
  (`share/awk/*.awk` in several versions) plus a few build scripts (libpng, e2fsprogs/krb5,
  groff, texinfo, vim, Go, Nixpkgs, bash-completion); RosettaCode gives 883 solutions (300 used).
  GitHub has no awk entries in `test/corpus/github.json`.
