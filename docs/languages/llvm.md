# LLVM IR

`src/languages/llvm.ts`, from prism-llvm.js (Obsidian's effective grammar is the file's own: no
other component changes it, no hook). Token types in Prism's order: `comment`, `string` (greedy),
`boolean`, `variable`, `label`, `type` (alias `class-name`), `keyword`, `number`, `punctuation`.
Only `string` is greedy, so the only rematches retry `comment`.

## Prism quirks reproduced

- **Comments** run to any line terminator (`.*`: `\n`, `\r`, U+2028, U+2029).
- **Strings** (`"[^"]*"`) cross lines and have no escapes: `"\"` is a whole string, and an
  unclosed `"` is no token. Being greedy, a string swallows a comment it overlaps (`"a;b" c`:
  the comment found first at `;` is cut and rematched after the string).
- **Names** (`variable`, `label`) are runs of `[-$.\w]` or `\xx` escapes, `xx` two hex digits of
  either case (`i` flag without `u`: ASCII only). A `\` without two hex digits ends the run
  (`%\4G` is `%` and `\4G` as text, `x\:` has no label). Neither may start with a digit, except
  `variable`'s second alternative: `%12a` is the variable `%12`, then `a`. A failed variable at
  `%` doesn't stop one at a later prefix (`%%a` gives `%a`).
- **Labels** start at the first non-digit of a run (`12a:` is `12` then the label `a:`); `1:` and
  `a :` are no labels.
- **Types and keywords** are whole words only (`\b…\b` around word characters): `i32x`, `I32`,
  `i0`, `i01` aren't types; `aB`, `Ab` aren't keywords. `true`/`false` are case-sensitive.
- **Numbers**: the sign is part of the number (`-1`, and `--1` is `-` then `-1`), `1.` keeps no
  dot (`\.\d+`), and the regex's backtracking decides the end: `1.5x` and `1.5e+3x` give `1`
  (the fraction can't end at a word boundary, so it is dropped and `\b` holds before `.`), `1e`
  and `1e+` give no number (`1` is followed by a word character), `1x` none. Hex: `0x` with any
  hex digits, then the special forms (`0xK` with exactly 20 digits, `0xM`/`0xL` with 32, `0xH` with
  4); `0xH3C00A` is no number at all (`H` isn't a hex digit, so
  `0x[\dA-Fa-f]+` fails, and `0xH[\dA-Fa-f]{4}\b` fails on the fifth digit).

## Planted bugs

Each one alone, restored from a copy of the file afterwards:

| Bug                                                                        | Caught by                                      |
| -------------------------------------------------------------------------- | ---------------------------------------------- |
| backtracking: a number whose fraction can't end at `\b` fails (not `1`)    | `number[0]` matcher, token runs                |
| backtracking: exponent sign `-` not taken (`[+]?` for `[+-]?`)             | `number[0]` matcher, token runs, real files    |
| word-boundary edge: a word start checked at `from` instead of the text's 0 | `type[0]`, `keyword[0]` matchers               |
| escape rule: `\` with one hex digit taken as an escape                     | `variable[0]`, `label[0]` matchers, token runs |
| case folding: escapes without `A-F` (the `i` flag ignored)                 | `variable[0]`, `label[0]` matchers, token runs |
| line terminator: comment ending at `\n` only                               | `comment[0]` matcher, token runs               |
| label: one character skipped after a failed run (`e + 1`)                  | `label[0]` matcher, token runs, real files     |

The word-boundary plant is caught by the matcher tests only: in a token run, the non-greedy
`type` and `keyword` are always called from the start of their fragment, where the two checks agree.

## Growth

The growth search (`scripts/growth.ts llvm 8 400`) reports 0 of 581 inputs. Hand-probed rematch
cascades (strings and comment openers mixed: `";`, `";\n`, `"a;"\n`, `;"\n"`, `"\n;`, `%x "; "`,
`" ;" ;\n`) are linear in Prism and here (all under 100 ms at 256k characters).

Prism is quadratic where ours isn't: `label`'s regex tries every start in a long run of name
characters without a `:`, each try running to the end of the run (ours skips the run after its
first start fails: every later start ends where it does). These are in `llvm.test.ts`'s growth
block:

| Unit (repeated) | ours 4k | ours 16k | ours 64k | Prism 4k | Prism 16k | Prism 64k |
| --------------- | ------: | -------: | -------: | -------: | --------: | --------: |
| `aaa`           |  0.5 ms |   1.1 ms |   3.0 ms |    32 ms |    452 ms |     6.9 s |
| `1.1.1`         |  1.2 ms |   2.0 ms |   7.8 ms |    12 ms |    172 ms |     2.8 s |
| `a-b$c`         |  1.0 ms |   1.8 ms |   7.8 ms |    28 ms |    443 ms |     6.9 s |
| `%x "; "`       |  2.1 ms |   1.6 ms |   7.0 ms |   1.6 ms |    8.5 ms |    128 ms |

`%x "; "` (one line) is a rematch cascade: the comment at the first `;` runs to the end of the
line; each string then swallows the start of that comment, and the comment is rematched after
the string, again to the end of the line. Ours finds the line end by lookup (`nextLineEnd`), so
each rematch is constant time; Prism's `.*` scans the rest of the line each time.

## Speed

`scripts/check-language.ts llvm`, 171 files (849k characters): warm 21.7 ms ours, 23.5 ms Prism
(ratio 0.92); cold 60.6 ms ours, 34.9 ms Prism.

Texts with no tokens at all (`%\` repeated) are slower here than in Prism in absolute terms
(256k characters: 25 ms ours, 2 ms Prism: each matcher walks the text character by character
where Prism's regexes scan natively), but linear.

## Corpus

No `.ll` files on this machine; the corpus is RosettaCode's 25 LLVM solutions, 140 `.ll` files
from GitHub (`test/corpus/github.json`) and Prism's fixtures.
