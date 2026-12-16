# Tcl

`src/languages/tcl.ts`, from `prism-tcl.js` (no other component changes it, no hook). Token types
in Obsidian's order: `comment`, `string` (greedy), `variable` (three patterns), `function`,
`builtin` (two), `scope` (alias `constant`), `keyword`, `operator`, `punctuation`. `string` is
the only greedy pattern, so the only rematches are strings swallowing comments.

## Prism quirks reproduced

- **`comment` has `^` without `m`**: `(^|[^\\])#.*` starts a comment at any `#` not after a
  backslash, anywhere in a line (`a#b`, `puts x;# c`), and at the start of the fragment only
  through `^`. `\#` is no comment, but the `#` after it is no lookbehind for a later one either.
- **Strings end only at `\r` and `\n`**: U+2028 and U+2029 are ordinary string characters. A
  backslash takes any next character (a line break included) or `\r\n` as one, so `"a\` +
  `\r\n` + `b"` is one string.
- **Variable names give the last `::` back**: `(?:::)?(?:[a-zA-Z0-9]+::)*\w+` takes every
  `run::`; when no word character follows the last `::`, the last iteration is given back and
  `\w+` takes its run: `$a::b::` is `a::b`, `$a::` is `a`, `$::` alone is no variable. Runs in
  the loop are `[a-zA-Z0-9]` (no `_`): `$a_b::c` is `a_b` (the run `a` isn't followed by `::`).
- **`${…}` needs at least one character** and stops at the first `}` (`${}` none, `${a\nb}`
  spans lines: `[^}]` takes line breaks).
- **`set`, `proc`, `builtin[0]`, `scope` and `keyword` need a line start (`m`) and only
  `[\t ]` before them**; `keyword` also starts right after `[` (`[puts`, not `[ puts`). A line
  start that is a `[` fails the first alternative and takes the second. Every line start counts,
  including after U+2028 and between `\r` and `\n`, and the start of each fragment Prism cuts.
- **Keyword alternations end with `\b`**, so their order only matters through it: `for` /
  `foreach`, `file` / `fileevent` / `filename` all resolve to the whole word.
- **Operators**: `=` alone is none (`==` is); `eq in ne ni` need `\b` on both sides.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                   | Caught by                                                            |
| --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| name backtracking: no give-back of the last `run::` (`$a::` no match) | `variable[0]`, `variable[2]`, random input (all kinds), real files   |
| comment lookbehind: a `#` right at `from` (lookbehind before `from`)  | `comment[0]`                                                         |
| escape rule: a backslash before `\r\n` takes only `\r`                | `string[0]`, random input (all kinds)                                |
| line terminator rule: U+2028 ends a string                            | `string[0]`, random input with other whitespace, long input          |
| operator: a lone `=` is an operator                                   | `operator[0]`, random input (all kinds), real files                  |
| keyword lookbehind: a `[` one before `from`                           | `keyword[0]`                                                         |
| line start: a position after a blank counts as a line start           | `variable[2]`, `function[0]`, `builtin[0]`, `scope[0]`, `keyword[0]` |

There is no case folding to plant (no pattern has the `i` flag).

## Growth

`check-language`'s growth search: 0 of 654 inputs grow faster than 8x. Repeat units probed by
hand (strings with escapes, comments, unclosed `${`, line starts after U+2028, mixed openers),
ms at 4k / 16k characters (best of 3, one run; small numbers are noisy):

| Unit       | Ours 4k / 16k | Prism 4k / 16k |
| ---------- | ------------- | -------------- |
| `"\`       | 2.87 / 6.37   | 5.74 / 114.89  |
| `\"`       | 1.54 / 8.34   | 6.78 / 110.84  |
| `${`       | 0.50 / 2.34   | 4.68 / 79.25   |
| `$${`      | 0.54 / 2.98   | 2.97 / 51.19   |
| `"${a #}"` | 0.43 / 2.66   | 0.77 / 10.69   |
| `\"#"`     | 6.55 / 5.96   | 6.43 / 22.77   |

Prism is quadratic on the first four: every `"` starts a string whose body runs over escaped
quotes to the end of the line, and every `${` scans to the end for a `}`. Ours memoizes the
string body on the whole text (`tcl-string`) and looks `}` up in the text index; all six are
`growth` cases in `test/parity/tcl.test.ts` (removing the string memo makes the two escape
cases fail). Every other probed unit (`"\` + line break + `#`, `#"\` + line break, `"#` + line
break, `[`, `$a::`, U+2028 + `set `, …) is linear for both.

## Speed

From `check-language` (417 files, 1,502,778 characters):
`warmMs {"ours":95,"prism":60.2}`, ratio 1.58; cold 167.7 ms against 102.4 ms. The
line-start patterns (five of them) each walk the fragment's lines in JavaScript where Prism's
regexes are native; within the 2x target.

## For a reviewer

- `nameEnd` (shared by `variable[0]` and `variable[2]`) is the one place with real
  backtracking; its comment gives the argument.
- `dollarBraces` returns no match as soon as one `${` has no `}` after it (none later can).
- Corpus: RosettaCode (300 of 1,543), Prism's fixtures, and 150 local files (Tk 8.6/9.0 library
  and demos, Tcl 9.0 library, git's gitk/git-gui, sqlite); no GitHub files are listed for tcl.
