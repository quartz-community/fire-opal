# FALSE

`src/languages/false.ts`, from `prism-false.js` (Wouter van Oortmerssen's esolang; no other
component changes it, no hook). Token types in Obsidian's order: `comment` (`\{[^}]*\}`),
`string` (`"[^"]*"`, greedy), `character-code` (`'(?:[^\r]|\r\n?)`, alias `number`),
`assembler-code` (`\d+\``, alias `important`), `number` (`\d+`), `operator`
(`` [-!#$%&'*+,./:;=>?@\\^_`|~ßø] ``), `punctuation` (`\[|\]`), `variable` (`[a-z]`),
`non-standard` (`[()<BDO®]`, alias `bold`). No flags, no lookbehinds; `string` is the only
greedy pattern, so the only rematches are a string swallowing comments.

## Prism quirks reproduced

- **Strings and comments span lines and have no escapes**: `"a\"` ends at the `\"`'s quote;
  `{` runs to the first `}` whatever lies between, quotes included (`{"}` is a comment, and the
  quote in it doesn't start a string, since comments come first; a string, being greedy, can
  still swallow a comment that starts inside it: `"{"}` is the string `"{"` and a plain `}`).
- **An unclosed comment or string is no token**: its opener falls through to the later
  patterns (`{` and `"` match none of them and stay text).
- **A character code takes any one code unit after `'`**: a line feed, U+2028, a quote, a
  brace, another `'` (`''` is one token), a lone surrogate half (no `u` flag). Only `\r` is
  special: `'\r\n` takes both. A `'` at the end of a fragment is an `operator` (it is in the
  operator class).
- **`\d` is ASCII only**: U+0660 and fullwidth digits are plain text. Digits followed by a
  backtick are one `assembler-code`; a digit run without one is a `number` (the run can't give
  digits back to the backtick, so the matcher skips the whole run at once). A lone backtick is
  an `operator`.
- **`variable` is lower-case ASCII only** and `non-standard` takes exactly `( ) < B D O ®`: other
  capitals, `é`, `©` are plain text. `ß` and `ø` are operators, `Ø` and `ẞ` are not.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                     | Caught by                                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `'\r` without a following `\n` not matched (the `\n?` alternative)      | `character-code[0]`, random input (all three kinds)                |
| `{}` (empty comment) not matched: the close searched from `{` + 2       | `comment[0]`, random input (all three kinds), real files           |
| `\"` treated as an escaped quote in strings (escape rule)               | `string[0]`, random input (all three kinds)                        |
| `'` before `\n`, U+2028, U+2029 not a character code (line terminators) | `character-code[0]`, random input (all three kinds), real files    |
| `[a-z]` also taking some capitals (case folding)                        | `variable[0]`, random input (all three kinds)                      |
| `\d` taking U+0660–U+0669                                               | `assembler-code[0]`, `number[0]`, random input (all three kinds)   |
| a digit run started before `from` (match moved left of `lastIndex`)     | `assembler-code[0]`, `number[0]` (tokens can't show it: see below) |
| `''` taken as a one-character token                                     | `character-code[0]`, random input (all three kinds), real files    |

One more plant survived and is equivalent: skipping the character after a digit run that isn't
followed by a backtick (it is neither a digit nor a backtick, so no match can start there). The
run-start plant is visible only to the matcher test: the tokenizer never calls a non-greedy
matcher from inside a digit run.

## Growth

`check-language`'s growth search reported one input per run, a different one each time
(`` z` `` 10.0x at 9 ms, then `='1*` 10.7x at 7 ms; Prism 0.3x and 0.4x): noise at a few
milliseconds. Measured again (ms, best of 5, built package; ours at 4k / 16k / 64k /
256k characters, Prism at 4k / 16k / 64k), it is linear, as are dense runs and every
unclosed-construct mix probed by hand:

| Unit                | Ours 4k / 16k / 64k / 256k | Prism 4k / 16k / 64k  |
| ------------------- | -------------------------- | --------------------- |
| `` z` ``            | 2.0 / 1.7 / 11.1 / 62.9    | 2.3 / 2.2 / 11.6      |
| `='1*`              | 1.6 / 1.3 / 6.9 / 41.0     | 1.4 / 1.1 / 7.4       |
| `+`                 | 0.3 / 1.3 / 8.1 / 56.5     | 0.7 / 2.6 / 13.4      |
| `[$1=~[1-f;!*]?]f:` | 0.3 / 1.5 / 11.7 / 55.1    | 1.8 / 2.4 / 15.2      |
| `1`                 | 0.2 / 0.2 / 0.4 / 1.7      | 20.1 / 298.5 / 4868.8 |
| `{`                 | 0.1 / 0.6 / 2.2 / 9.1      | 15.4 / 208.9 / 2514.4 |
| `"{`                | 0.3 / 1.0 / 4.4 / 26.3     | 4.1 / 71.6 / 947.2    |
| `{"`                | 0.2 / 0.9 / 3.8 / 28.8     | 4.0 / 58.9 / 908.7    |
| `'{`                | 0.3 / 1.3 / 5.8 / 47.9     | 4.7 / 80.8 / 1244.4   |
| `"'{`               | 0.2 / 0.6 / 3.1 / 21.3     | 2.8 / 43.6 / 727.8    |
| `"{"`               | 0.2 / 0.9 / 4.9 / 40.6     | 4.4 / 56.1 / 913.1    |
| `{"}"`              | 0.6 / 2.5 / 13.8 / 58.8    | 0.6 / 2.0 / 27.3      |
| `"{"}`              | 0.7 / 1.8 / 12.8 / 64.5    | 0.4 / 1.9 / 15.1      |
| `'"`                | 0.3 / 1.1 / 5.8 / 37.0     | 0.3 / 1.1 / 5.5       |

Prism is quadratic where a regex is retried from every start and scans to the end each time: a
digit run without a backtick (`\d+\`` from each digit) and an unclosed `{` (`\{[^}]*\}`from each`{`). Ours skips a failed digit run whole and finds braces and quotes by lookup
(`nextOccurrence`), so these are linear; `test/parity/false.test.ts`has growth cases for`1`,
`{`, `'{`, `"{`and`{"`. The string swallowing comments (`"{"}`, `{"}"`) gives no cascade:
linear in Prism too.

## Speed

`check-language`: 69 files, 9,414 characters; cold ours 7.3 ms / Prism 13.5 ms, warm ours
1.1 ms / Prism 1.4 ms (ratio 0.81). Earlier run: warm 0.7 / 1.0 ms (ratio 0.73). Final run: cold 5.8 / 11.2 ms, warm 0.8 / 1.3 ms (ratio 0.62); growth search 0 of 523 inputs over 8x.

## For a reviewer

- Real code is thin: RosettaCode's 61 FALSE solutions and Prism's fixtures (69 files, 9,414
  characters). There are no FALSE files on this machine outside corpus caches and none in
  `test/corpus/github.json`, so `test/corpus/false.txt` lists no paths.
