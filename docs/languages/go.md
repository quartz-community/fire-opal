# go

`src/languages/go.ts`: prism-go.js as Obsidian loads it. It extends clike, inserts `char` before
`string`, and deletes clike's `class-name`. No other component modifies it, and it has no hook.
The effective grammar (`scripts/dump-grammar.ts go 3`) is prismjs 1.30.0's file. Prism knows it
only as `go`.

## Reused from clike

`comment[0]`, `comment[1]`, `function[0]` and `punctuation[0]` are clike's patterns (the
regexes are the same; `extend` copies them), so `go.ts` uses `clikeMatchers` for them. Go has no
inside grammars, so there are no shared grammar objects to check. No other file changed apart
from `registry.ts` (generated).

Go's own `string` is not clike's: it has a backtick alternative, `\\.` rejects every line
terminator after a backslash (clike takes any character, and `\r\n` as one), and it has a
lookbehind. Its body scan (`quotedEnd` in `go.ts`) is its own, memoized as `go-string`.

## Prism quirks reproduced

- `string` is `(^|[^\\])"…"|`[^`]*``, two alternatives tried at each start. The `"`alternative
at start`i`has its quote at`i + 1`(after the lookbehind character), so it is tried before
a raw string at`i`: `` `"a"` `` gives the string `"a"` (lookbehind `` ` ``), and the
  backticks stay plain. The matcher finds the first raw string `b` and searches `"` strings only
  with their quote at `b + 1` or earlier. A raw string has no lookbehind group (`match[1]` is
  undefined), so its token starts at the backtick, also after a backslash.
- `string`'s `\\.`: a backslash before CR, LF, U+2028 or U+2029 (or at the end) fails the string.
  A bare U+2028 inside the string is fine (`[^"\\\r\n]`).
- `char` (`'(?:\\.|[^'\\\r\n]){0,10}'`, greedy): at most ten units, an escape counting as one.
  `'abcdefghijk'` is no char, and the search moves on to its closing `'`, which then opens a
  char of its own if one closes within ten units. `'\''` is a char.
- `keyword` lists `go(?:to)?`: `goto` is tried before `go`; `gox` is nothing.
- `boolean` has `_` (a word character): `_` alone is a boolean, `_x` and `x_` are not.
- `builtin` comes after `punctuation` and `operator`, so it only sees what they left: `new`,
  `string`, `int8` and the rest are builtins wherever `function` didn't take them first
  (`len(` is a function).
- `number`, with `i` (ASCII-only folding without `u`):
  - `number[0]` `\b0(?:b[01_]+|o[0-7_]+)i?\b`: every character is a word character, so a word
    character after the run fails it (`0b12`, `0b1x`, `0o8`). `0b1i` and `0B1I` match.
  - `number[1]` hex: giving back hex digits leaves a word character, which nothing after can
    take, so the only fallback is dropping the fraction: `0x1.g` and `0x1.8pz` give `0x1` (the
    `.` satisfies `(?!\w)`). With a `p` next, only the whole exponent can follow (`0x1p` and
    `0x1p1_` fail; `0x1p1_0` matches). `0x.8p1` is the second alternative. `0x1g` fails here and
    is left to `number[2]`, which gives nothing for it (`0x1g` is one word).
  - `number[2]` decimal: `1.e` and `1.ex` give `1` (dropping the fraction), `1e`, `1e+` and `1x`
    give nothing (no `\b` inside a word, so the search skips the word). `.5` needs `\B` before
    the dot: `a.5` gives `5` (after the `.`), not `.5`; `..5` gives `.5`. The exponent's digits
    take `_` (`1e_` is a number); the hex exponent's don't.
  - `i?(?!\w)`: `1i` matches, `1ix` doesn't (giving back the `i` leaves a word character).
- `operator`: `&^=`, `&^`, `<-`, `:=` and `...` are operators; a lone `:` is punctuation and
  `..` is two `.` punctuation tokens. `===` is `==` then `=`.

## Planted bugs

Each bug was planted alone in a copy of `go.ts`, the suite (`test/parity/go.test.ts`) run, and
the file restored from the copy (`cp`):

| Bug                                                                                        | Caught by                                    |
| ------------------------------------------------------------------------------------------ | -------------------------------------------- |
| hex: no fallback to the number without its fraction (`0x1.g`; backtracking)                | `number[1]`, random tokens (all three kinds) |
| decimal: no fallback to the number without its fraction (`1.e`; backtracking)              | `number[2]`, random tokens (all three kinds) |
| string: the lookbehind character may lie before `from` (lookbehind edge)                   | `string[0]`, random tokens, real files       |
| string: a backslash before U+2028 escapes it (escape rule, line terminator)                | `string[0]`, random tokens (all three kinds) |
| hex exponent: only a lower-case `p` (case folding)                                         | `number[1]`, random tokens (all three kinds) |
| char: a CR doesn't end it (line terminator)                                                | `char[0]`, random tokens (all three kinds)   |
| string: a `"` right after a backtick loses to the raw string (alternative order per start) | `string[0]`, random tokens, real files       |

All were caught on the first run, so no pieces had to be added.

## Growth

`check-language.ts` flagged three of 716 inputs (ours, then Prism, from 4k to 16k characters):

| Unit repeated | Ours          | Prism         |
| ------------- | ------------- | ------------- |
| `` `'` ``     | 17.0x, 1.08 s | 50.1x, 33.5 s |
| `"'"`         | 16.5x, 367 ms | 48.0x, 11.1 s |
| `` `'`1.5_0`` | 16.6x, 162 ms | 47.3x, 4.5 s  |

Probes by hand (units mixing openers of different greedy kinds, 4k to
16k characters, tokens equal at 7 and 300 repetitions) found more of the same kind and clike's
families:

| Family                                                          | Unit repeated  | Ours          | Prism         |
| --------------------------------------------------------------- | -------------- | ------------- | ------------- |
| a raw string or string swallows a char closing in the next unit | `` `' ``       | 16.7x, 642 ms | 48.5x, 24.9 s |
|                                                                 | ``'`"``        | 16.3x, 327 ms | 48.3x, 10.8 s |
|                                                                 | `` "'` ``      | 16.2x, 311 ms | 50.5x, 11.2 s |
| a block comment ends inside the next string / comment (clike's) | `` */*` ``     | 17.3x, 211 ms | 17.3x, 468 ms |
|                                                                 | `` `/*/` ``    | 19.5x, 418 ms | 16.1x, 929 ms |
|                                                                 | `` `//*/ `` LF | 17.8x, 299 ms | 17.0x, 614 ms |
|                                                                 | `'/*/'`        | 17.2x, 393 ms | 16.2x, 914 ms |
|                                                                 | `"/*/"`        | 18.1x, 132 ms | 18.0x, 312 ms |
|                                                                 | `` `/*/' ``    | 17.1x, 138 ms | 17.6x, 327 ms |

All are Prism's own rematch cascades. In `` `'`'`'… `` the char pattern runs first and finds
` '`' `(two backticks are two units), then the raw string` `'` `` overlaps that char and
swallows it; the rematch runs `char` over the rest of the swallowed char, which finds a char that
reaches into the next unit, which the next raw string swallows, and so on to the end of the text,
once per unit. Prism's time grows faster than quadratically there (about 48x for 4x the text);
ours is quadratic (the engine follows Prism's algorithm step for step) and 20 to 35 times faster.
The comment families are the ones `docs/languages/clike.md` records. Fixing them needs a
single-pass stage that reproduces the cascades' result, as for clike, SQL and JSON.
`CASCADES` in `test/parity/go.test.ts` checks the tokens at 1, 2, 5 and 300 repetitions, with no
timing test.

Prism is quadratic and ours is linear for these (4k to 16k characters, ours, then Prism); they are
`growth("go", …)` cases (16k to 64k, under 8x):

- `` `/* ``: 2.7x / 13.1x (Prism 47 ms at 16k)
- `` `//` ``: 0.6x / 15.7x (62 ms)
- `` `/*`*/ ``: 2.3x / 13.7x (24 ms)
- `` //` `` LF `` ` ``: 1.1x / 12.6x (33 ms)
- `'/*'`: 4.0x / 14.7x (52 ms)
- `'//'` LF: 4.1x / 11.7x (25 ms)
- `"//"` LF: 2.4x / 13.0x (33 ms)
- `'/*/`: 4.0x / 11.4x (14 ms)
- `"'`: 0.9x / 12.2x (28 ms)

The comment scans are lookups (`nextBlockClose`, `nextLineEnd`, clike's), the raw string's close
is `nextOccurrence`, and the `"` string body is memoized. A char scans at most ten units, so it
needs no memo. `string` stops its `"` search at the first raw string's start (it never scans past
a raw string that wins), which keeps texts with many raw strings and unclosed `"` linear.

## Speed

From `scripts/check-language.ts go`, on 200 corpus files (1.64 M characters):
`{"coldMs":{"ours":103.4,"prism":77.9},"warmMs":{"ours":64.7,"prism":48.7},"warmRatio":1.33}`.

## For a reviewer

- The corpus is 170 files from Go 1.26.10's standard library (`/nix/store/…-go-1.26.10/share/go/src`,
  1–60 KB, random sample) and 30 Go files from elsewhere in `/nix/store` (nvim-treesitter test
  files, wuffs, nixpkgs sources).
- The `string` matcher's interplay of the two alternatives (`"` string tried at `q - 1` before a
  raw string at `q - 1`) is the least obvious part; the planted bug for it was caught by the
  matcher test and by real files (struct tags such as `` `json:"a"` `` hit it).
