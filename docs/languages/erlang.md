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
| `quoteClose` scans each quote body again instead of using the memo        | the three escape-chain `growth` cases (16x to 17x)      |

The `string` matcher finding its quotes with `text.indexOf` instead of `nextOccurrence` survives
the suite and is equivalent in cost: `string` is the only greedy pattern and the cause of every
rematch, so a rematch never searches it again (only `comment`), and the main pass calls it with
ascending positions, each search starting past the previous match (or past the token that match
fell into). Each character is searched once either way; no input separated them (one `"` at the
end of 256k characters of words, `"` at the start, `%"x"`, `"%\n"`, `'"`, all repeated: the same
times, within noise, with either).

## Growth

`check-language`'s growth search: 0 of 567 inputs grow faster than 8x (latest run). An earlier
run by a reviewer flagged two as REVIEW, `\` + LF + `"` (11.8x) and `"%"'?` (8.6x); both are
linear by hand (best of 5, ours at 4k / 16k / 64k / 256k: 0.80 / 2.44 / 10.94 / 40.07 and
0.92 / 3.75 / 18.69 / 77.58 ms), so that was timing noise on a busy machine. Repeat units probed
by hand (best of 3, ms; ours at 4k / 16k / 64k, Prism at 4k / 16k):

| Unit              | Ours 4k / 16k / 64k  | Prism 4k / 16k |
| ----------------- | -------------------- | -------------- |
| `a@`              | 0.79 / 2.74 / 11.04  | 10.37 / 173.44 |
| `@a`              | 0.70 / 2.79 / 11.43  | 10.56 / 169.91 |
| `a@b`             | 1.21 / 2.42 / 9.45   | 8.60 / 121.79  |
| `A@a@`            | 0.46 / 1.85 / 9.17   | 5.59 / 91.14   |
| `"\` (one line)   | 3.83 / 11.23 / 46.91 | 5.92 / 97.93   |
| `'\` (one line)   | 4.30 / 20.16 / 77.51 | 11.10 / 166.66 |
| `'\"` (one line)  | 2.74 / 7.19 / 30.55  | 6.58 / 83.83   |
| `'\'`             | 0.37 / 1.09 / 4.58   | 0.12 / 0.51    |
| `'"` / `"'`       | 2.12 / 2.79 / 11.45  | 1.62 / 1.29    |
| `"%` / `%"\n`     | 0.20 / 0.46 / 1.21   | 0.01 / 0.03    |
| `"%\n"`           | 2.42 / 3.36 / 14.02  | 1.64 / 1.29    |
| `"a\n` / `'a\n`   | 2.04 / 4.59 / 14.91  | 0.52 / 0.61    |
| `?A`, `<<<`, `1#` | ~1 / ~3 / ~12        | ~0.5 / ~1      |

Prism is quadratic on one long `[\w@]` run with no `(` after it (`a@`, `@a`, `A@a@` repeated):
`function`'s regex starts again after every `@` (a `\b` before a lowercase letter), runs `[\w@]*`
to the end of the run and backtracks all of it. Every start in a run ends where the run does, so
ours checks each run once; the three are `growth` cases in `test/parity/erlang.test.ts` (planting
the per-start scan back makes them fail).

Prism is quadratic on unclosed escape chains too (`"\`, `'\`, `'\"` repeated on one line: ~16x
for 4x the text): a quote that doesn't close is followed by quotes inside its own escape chain,
and each one scans the chain to the line end again. Ours memoizes the scan of where a body stops
(one memo per quote kind, on the text a fragment is part of, since `quoted-function` and
`quoted-atom` run on fragments), so each position is scanned once; the three are `growth` cases
in `test/parity/erlang.test.ts` (a plain scan in place of the memo makes them fail at 16x to
17x). A string can't span a line, so the rematch cascades of other languages (a string swallowing
a comment) stay within one line here: `"%` and `%"` repeated on one line are linear for both.

## Speed

From `check-language` (313 corpus files, 1,310,904 characters):
`warmMs {"ours":78.5,"prism":56.8}`, ratio 1.38; cold 150.5 ms against 88.5 ms (a busy machine;
earlier runs: warm 114.6 against 91.8 ms, ratio 1.25; 74.8 against 55.9 ms, ratio 1.34).

## For a reviewer

- `lowerName` (function and atom) checks each `[\w@]` run once; its argument (giving characters
  back leaves a word character or `@` next, never `(`) is in the comment above it.
- `variable` walks candidate token starts in ascending order; the lookbehind position is the
  character before (or `^` at 0), so that order is the regex's leftmost order.
- Corpus: RosettaCode's Erlang, Prism's fixtures and 96 local files (up to 3 `.erl`/`.hrl` per
  OTP application from the Erlang 28 install in `/nix/store`, and rebar3's
  `rebar_ignore_deps.erl`). `test/corpus/github.json` has no Erlang entries.
