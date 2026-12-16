# lua

`src/languages/lua.ts`: prism-lua.js as Obsidian loads it. No other component modifies it
(etlua builds on it but doesn't change it), and it has no hook. The effective grammar
(`scripts/dump-grammar.ts lua 3`) is prismjs 1.30.0's file. Prism knows it only as `lua`. It
requires no other language and has no inside grammars. No shared file changed apart from
`registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`^#!.+|--(?:\[(=*)\[[\s\S]*?\]\1\]|.*)`, `m`, not greedy):
  - `--` always matches: a long bracket that doesn't close at its level (`--[==[ … ]=]`, or no
    closer at all) falls back to `.*`, the rest of the line. A closed one spans lines.
  - `#!` needs a line start (`^` with `m`: also after `\r`, U+2028, U+2029, and at a fragment's
    start, i.e. right after a token) and at least one character before the line ends (`#!` then a
    line break is the operator `#` and a plain `!`).
  - The long bracket's `=` run is taken whole; the close is the first `]`, as many `=`, `]`
    (`]=]` doesn't close a level-2 bracket, and a `]==]` contains no `]=]`).
- `string` (greedy): a quoted string, or a long bracket (`[[…]]`, `[==[…]==]`, same rules as the
  comment's; unclosed, it is nothing and the search moves on to the next `[`).
  - The quoted body: any character but the quote, `\`, CR and LF (U+2028 inside a string is
    fine); `\z` and one `\s` (or `\r\n`) — `\z` followed by anything else ends the string as a
    failure (`[^z]` refuses the `z`); `\` and `\r\n` or any other character (a backslash-escaped
    LF continues the string; a backslash at the end of the text fails it). No backtracking path
    can end on a quote earlier than the loop's greedy end (a quote inside is always escaped), so
    the scan is a single pass, memoized per quote kind (`lua-string-dq`, `lua-string-sq`).
- `number` (`i`, ASCII-only folding):
  - Hex `\b0x[a-f\d]+(?:\.[a-f\d]*)?(?:p[+-]?\d+)?\b`: the closing `\b` forces backtracking:
    `0x1.fz` gives `0x1.` (the fraction gives back its digits; after the `.` a hex digit makes a
    `\b`), `0x1.p5z` gives `0x1.`, `0x1. ` gives `0x1` (no `\b` between `.` and a space), `0x1e+5`
    gives `0x1e` (`e` is a hex digit; `+5` is no exponent here). `0X`, `P` fold.
  - Decimal `\b\d+(?:\.\B|(?:\.\d*)?(?:e[+-]?\d+)?\b)`: `1.` before a non-word is `1.` (`\.\B`);
    `1.5x` and `1.ex` give `1.`; `1e` and `1x` give nothing (and nothing inside the word);
    `1..2` gives `1.` then `.2` (a `.` before the second dot is no word character, so `\B` holds).
  - `\B\.\d+…`: `.5` only without a word character before the dot (`a.5` gives `5`).
- `keyword`: `else` is tried before `elseif` and fails its `\b`, then `elseif` matches.
- `function` `(?!\d)\w+(?=\s*(?:[({]))`: no `\b`, so it starts inside a word at the first
  non-digit (`1f(` gives `f`, `12(` gives none). `\s` includes U+00A0 and line breaks.
- `operator[1]` `(^|[^.])\.\.(?!\.)` (lookbehind): `..` not followed by a `.` and not after one;
  `...` is punctuation (`\.+`), as is a lone `.`; `....` is punctuation too. `::` and `:` are
  punctuation.

## Planted bugs

Each bug was planted alone in a copy of `lua.ts`, the suite (`test/parity/lua.test.ts`) run, and
the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                                 | Caught by                                      |
| ----------------------------------------------------------------------------------- | ---------------------------------------------- |
| decimal: no fallback to `1.` when the fraction is followed by a word (backtracking) | `number[0]`, random tokens (all three kinds)   |
| hex: no fallback to `0x1.` when the fraction is followed by a word (backtracking)   | `number[0]`, random tokens (all three kinds)   |
| `..`: lookbehind character allowed before `from` (lookbehind edge)                  | `operator[1]` only (see below)                 |
| `\z` followed by a non-space continues the string (escape rule)                     | `string[0]`, random tokens (all three kinds)   |
| U+2028 ends a quoted string (line-terminator rule)                                  | `string[0]`, random tokens (all three kinds)   |
| `0X` not folded to `0x` (case folding)                                              | `number[0]`, random tokens (all three kinds)   |
| `#!` only after `\n` (not `\r`, U+2028, U+2029: `m`'s `^`)                          | `comment[0]`, random tokens (all three kinds)  |
| long bracket close ignores levels above 1                                           | `comment[0]`, `string[0]`, random tokens       |
| `function` starts at the word's first character even when it is a digit             | `function[0]`, random tokens (all three kinds) |
| one memo shared by both quote kinds                                                 | long random input                              |

The `..` lookbehind bug only shows in the matcher comparison: `operator[1]` isn't greedy, so the
engine always calls it from the start of a fragment, where `from - 1` is outside the fragment
anyway. It is still Prism's regex's behaviour with `lastIndex`, so the matcher keeps it.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) reported a dozen inputs above 8x
between 4k and 16k characters on the first run (none on the final run: 0 of 575), all at 5–7 ms, where timer resolution, JIT warm-up and garbage
collection decide the ratio. Each was re-timed at 64k, 256k and 1M characters and is linear
(e.g. `==or`: 25 ms, 69 ms, 344 ms; `<'`: 34, 66, 390; `'x\r`: 14, 45, 93; plain `a b `: 4, 16,
63). Prism's ratio on several of them is as high (`|0x1e+5`: Prism 13.7x).

Probed by hand (repeated units mixing openers), with Prism's times at 4k / 16k / 64k characters
against ours. All give Prism's tokens (compared at 1, 2, 3, 7 and 300 repetitions). Where Prism
is quadratic and ours linear, the unit is in `test/parity/lua.test.ts` (`growth`):

| Unit          | Prism 4k / 16k / 64k (ms) | Ours 4k / 16k / 64k (ms) |
| ------------- | ------------------------- | ------------------------ |
| `[[`          | 21.7 / 109.6 / 2020.9     | 3.5 / 5.3 / 24.5         |
| `[=[`         | 4.9 / 74.4 / 1351.6       | 0.9 / 4.0 / 19.0         |
| `[=[]]`       | 4.2 / 64.7 / 962.2        | 0.7 / 3.2 / 15.1         |
| `[[x]=]`      | 1.5 / 20.8 / 312.4        | 1.0 / 2.0 / 7.8          |
| `--[[\n`      | 2.1 / 21.2 / 332.7        | 1.6 / 1.9 / 8.4          |
| `--[==[\n]=]` | 3.4 / 45.1 / 359.0        | 3.3 / 2.1 / 12.0         |
| `\n#![[`      | 1.7 / 25.0 / 361.2        | 0.7 / 2.9 / 18.6         |
| `"--"`        | 3.3 / 30.0 / 450.2        | 4.1 / 4.5 / 16.0         |
| `"--[["`      | 2.0 / 28.4 / 451.1        | 0.8 / 2.8 / 15.0         |
| `'"--'`       | 1.9 / 23.7 / 220.1        | 0.8 / 3.1 / 13.9         |
| `[[--"]]`     | 0.6 / 9.8 / 183.1         | 0.6 / 1.5 / 10.1         |
| `--[["\n`     | 1.3 / 30.1 / 499.7        | 0.5 / 2.2 / 15.6         |
| `[["`         | 0.7 / 11.5 / 149.2        | 0.5 / 2.5 / 22.1         |
| `"[[`         | 0.7 / 10.7 / 151.0        | 0.6 / 3.5 / 23.6         |

The causes: an unclosed long bracket makes Prism's lazy `[\s\S]*?` scan to the end of the text
at every `[` (ours looks the closer up: `nextOccurrence` of `]`, `=`×level, `]`), and a string
that swallows a comment makes Prism rematch the comment pattern over the rest. Linear in both
(also linear, no Prism quadratic): `"'"`, `"'`, `'"`, `"[["]]`, `[["]]"`, `--[["]]"`,
`"\\\n--"`, `#!"\n"`, `[=["]=]"`, `"--\n"`, unclosed quoted strings with `\z`, `\`-newline and
`\r\n` continuations. No Prism rematch cascade stays quadratic here: `string` is the only greedy
pattern, so there is nothing for a rematch to cascade into.

Many different long bracket levels (`[=[ [==[ [===[ …`, unclosed) build one occurrence table per
level, O(n) each, so O(n·levels) — as Prism, which scans to the end at each: 66k characters
(360 levels), Prism 9.2 ms, ours 4.3 ms.

## Speed

From `check-language` (181 corpus files, 1.16M characters), the final run: warm ours 37.6 ms,
Prism 31.1 ms (1.21x); cold ours 73.4 ms, Prism 41.9 ms. An earlier run on a busier machine gave
81.4 / 62.5 ms warm (1.3x). Linear inputs made only of short tokens (`a\u00a0` repeated,
`'--[[\n]]'` repeated) run 2–7x slower than Prism in isolation; real files are within 1.3x.
