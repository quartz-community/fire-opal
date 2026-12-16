# Erlang

`src/languages/erlang.ts`, from `prism-erlang.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment`, `string` (greedy), `quoted-function` (alias
`function`), `quoted-atom` (alias `atom`), `boolean`, `keyword`, `number` (three patterns),
`function`, `variable`, `operator` (three patterns), `atom`, `punctuation`. No `inside` grammars.
Only `string` is greedy, so a rematch retries only `comment`.

## Prism quirks reproduced

- **`%.+` needs one character after the `%`**: a `%` at a line end (or before U+2028, which
  `.` excludes) is no comment, and the search goes on to the next `%`.
- **Strings and quoted atoms stop at CR and LF only**: `[^\\"\r\n]` lets U+2028 and U+2029
  through, but `\\.` doesn't (`"a\` + U+2028 + `"` is no string). An escape takes any other
  character, the quote included. The first unescaped quote closes it (no unit starts with the
  quote, so backtracking can't do better).
- **`quoted-atom` needs at least one character** (`''` is two punctuation-less quotes: plain
  text); `quoted-function` additionally needs `(` right after the closing quote.
- **`\$\\?.` gives the backslash back**: `$\` before a line break or the end is the number `$\`.
- **`number[1]` has the `i` flag without `u`**: `[a-z0-9]` folds ASCII only (`16#FF`).
- **`number[2]`**: `\b\d+(?:\.\d*)?` takes `1.` (with `e5` after: `1.e5`); an exponent without
  digits (`1e`, `2e+`) is given back. `\B\.\d+` needs no word character before the `.`
  (`a.5` has `5` only).
- **`function` and `atom` (`\b[a-z][\w@]*`) can start after an `@`** inside a run (`A@b(`:
  function `b`), since `@` is no word character.
- **`variable`'s lookbehind is `(^|[^@])`** and the token may start with `?` (`?MODULE`). A `?`
  start is tried when `\b` + `[A-Z_]` fails at the same place (`a?X`: `?X`). `^` has no `m`
  flag: only the fragment's start.
- **`operator[1]`/`[2]`**: a single `<` or `>` not next to another of its kind; `<<`, `>>` are
  punctuation. `=<` is `=` then `<` (only `[=\/<>:]=` makes a two-character operator).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                       | Caught by                                               |
| ------------------------------------------------------------------------- | ------------------------------------------------------- |
| `$\` before a line break doesn't give the backslash back (backtracking)   | `number[0]`, random input (all kinds)                   |
| an escape accepts U+2028 (`\\.` line-terminator rule)                     | `string[0]`, other-whitespace and long random input     |
| `variable` lets `?` start after `@` (lookbehind edge)                     | `variable[0]`, random input (all kinds)                 |
| `variable`'s lookbehind may sit before `from`                             | `variable[0]`                                           |
| `number[1]` without ASCII case folding                                    | `number[1]`, random input, real files                   |
| `%` before U+2028 starts a comment (line-terminator rule)                 | `comment[0]`, other-whitespace and long random input    |
| `<`/`>` lookbehind may sit before `from`                                  | `operator[1]`, `operator[2]`                            |
| `function`/`atom` only start at a run's first character, not after an `@` | `function[0]`, `atom[0]`, random input                  |
| a quote's memoized close just past a fragment's end accepted (off by one) | long random input, real files                           |
| exponent without digits keeps the `e[+-]` (backtracking)                  | `number[2]`, random input                               |
| `function`/`atom` scan each start of a `[\w@]` run (per-start run scans)  | the three `growth` cases (16x and more for 4x the text) |

## Growth

`check-language`'s growth search: 0 of 567 inputs grow faster than 8x. Repeat units probed by
hand (best of 3, ms; ours at 4k / 16k / 64k, Prism at 4k / 16k):

| Unit              | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ----------------- | ------------------- | -------------- |
| `a@`              | 0.79 / 2.74 / 11.04 | 10.37 / 173.44 |
| `@a`              | 0.70 / 2.79 / 11.43 | 10.56 / 169.91 |
| `a@b`             | 1.21 / 2.42 / 9.45  | 8.60 / 121.79  |
| `A@a@`            | 0.46 / 1.85 / 9.17  | 5.59 / 91.14   |
| `"\` (one line)   | 2.34 / 2.06 / 9.24  | 1.08 / 4.51    |
| `'\'`             | 0.37 / 1.09 / 4.58  | 0.12 / 0.51    |
| `'"` / `"'`       | 2.12 / 2.79 / 11.45 | 1.62 / 1.29    |
| `"%` / `%"\n`     | 0.20 / 0.46 / 1.21  | 0.01 / 0.03    |
| `"%\n"`           | 2.42 / 3.36 / 14.02 | 1.64 / 1.29    |
| `"a\n` / `'a\n`   | 2.04 / 4.59 / 14.91 | 0.52 / 0.61    |
| `?A`, `<<<`, `1#` | ~1 / ~3 / ~12       | ~0.5 / ~1      |

Prism is quadratic on one long `[\w@]` run with no `(` after it (`a@`, `@a`, `A@a@` repeated):
`function`'s regex starts again after every `@` (a `\b` before a lowercase letter), runs `[\w@]*`
to the end of the run and backtracks all of it. Every start in a run ends where the run does, so
ours checks each run once; the three are `growth` cases in `test/parity/erlang.test.ts` (planting
the per-start scan back makes them fail).

Strings and quoted atoms: a quote that doesn't close (`"\"\"\"…` to the line end) is followed by
quotes inside its own escape chain; the scan of where the body stops is memoized (one memo per
quote kind, on the text a fragment is part of, since `quoted-function` and `quoted-atom` run on
fragments), so each position is scanned once. A string can't span a line, so the rematch
cascades of other languages (a string swallowing a comment) stay within one line here: `"%` and
`%"` repeated on one line are linear for both.

## Speed

From `check-language` (313 corpus files, 1,310,904 characters):
`warmMs {"ours":114.6,"prism":91.8}`, ratio 1.25; cold 192.7 ms against 118.4 ms (a busy
machine; an earlier run: warm 74.8 against 55.9 ms, ratio 1.34).

## For a reviewer

- `lowerName` (function and atom) checks each `[\w@]` run once; its argument (giving characters
  back leaves a word character or `@` next, never `(`) is in the comment above it.
- `variable` walks candidate token starts in ascending order; the lookbehind position is the
  character before (or `^` at 0), so that order is the regex's leftmost order.
- Corpus: RosettaCode's Erlang, Prism's fixtures and 96 local files (up to 3 `.erl`/`.hrl` per
  OTP application from the Erlang 28 install in `/nix/store`, and rebar3's
  `rebar_ignore_deps.erl`). `test/corpus/github.json` has no Erlang entries.
