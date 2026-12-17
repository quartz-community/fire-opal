# CSV

`src/languages/csv.ts`, from `prism-csv.js` (no other component changes it, no hook). Token
types in Obsidian's order: `value` (`[^\r\n,"]+|"(?:[^"]|"")*"(?!")`), `punctuation` (`,`).
Neither is greedy, so there are no rematches; each pattern runs on the fragments between the
tokens found before it.

## Prism quirks reproduced

- **Only `\r`, `\n`, `,` and `"` are special.** U+2028, U+2029, `\v`, `\f`, U+00A0 and every
  other character belong to a bare value: `a b` is one value, as is `a b`.
- **A bare value stops at a quote** (`a"b"`: value `a`, value `"b"`), and a quote inside it
  opens a quoted value only if it closes (`5"` at the end: value `5`, then a plain `"`).
- **A quoted value spans line breaks** (`[^"]` takes `\r` and `\n`) and doubles its quote
  (`"a""b"` is one value). Backslashes are ordinary characters: `"a\"` closes at the second
  quote.
- **The closing quote must not be followed by a quote** (`(?!")`), but the loop has already
  taken every `""` pair: from the loop's start, quotes pair up left to right, and the first
  unpaired one closes the value. `"""a` has no match at its first quote (the other two pair up,
  then `a` and the end), so it gives plain `"`, then `""`, then `a`. Giving loop iterations back never helps (a given-back `[^"]` character
  isn't a quote; a given-back `""` is followed by a quote), so when every later quote pairs up
  (an even run of quotes reaches the end, or no quote follows) the quote has **no match at
  all**, and the search moves to the next character: `"ab` gives the value `ab` and leaves the
  quote as plain text; `"a""` gives `a`, then `""`.
- An empty quoted value `""` is a token; `,,` and empty lines give no value tokens (nothing
  between the commas to match).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                  | Caught by                                              |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `(?!")` ignored: a quote closes even when another follows (lookahead edge)           | `value[0]`, random input (all three kinds), real files |
| unclosed value gives its last `""` back and closes on its first half (backtracking)  | `value[0]`, random input (all three kinds)             |
| U+2028 ends a bare value (line-terminator rule)                                      | `value[0]`, random input (all three kinds)             |
| backslash escapes a quote inside a quoted value (escape rule)                        | `value[0]`, random input (all three kinds)             |
| an unclosed quote ends the search instead of moving to the next character (no match) | `value[0]`, random input (all three kinds)             |

The real files didn't catch four of the five (real CSV rarely has unclosed quotes, U+2028 or
backslashes before quotes); the pattern-level and random-input tests did.

## Growth

A quote with no match scans to the end of the fragment, but that happens at most once per
text: it needs every later quote to pair up, and the next quote after it then always matches
(it closes at the end of its run). The scan (jumping from quote to quote with `indexOf`) is
memoized per loop position anyway (`csv-quoted`).

`check-language`'s growth search: 0 of 417 inputs grow faster than 8x. Repeat units probed by
hand (ms, best of 3, tsx; ours at 4k / 16k / 64k, Prism at 4k / 16k), none superlinear:

| Unit    | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------- | ------------------- | -------------- |
| `"`     | 0.42 / 1.14 / 3.72  | 0.05 / 0.03    |
| `"a`    | 1.16 / 1.34 / 5.82  | 0.61 / 2.30    |
| `""a`   | 0.21 / 1.00 / 8.90  | 0.20 / 1.91    |
| `"\n`   | 0.71 / 1.58 / 3.95  | 0.41 / 1.54    |
| `,`     | 1.02 / 4.24 / 8.53  | 0.99 / 4.54    |
| `a,"`   | 0.18 / 0.63 / 5.23  | 0.15 / 0.63    |
| `"" `   | 0.25 / 1.37 / 9.33  | 0.30 / 1.19    |
| `a""`   | 0.30 / 1.09 / 7.52  | 0.24 / 0.96    |
| `"a""b` | 0.15 / 0.69 / 4.74  | 0.14 / 0.57    |

One quote before `a""` × 16k (the one failing scan, then 32k tokens): ours 10.2 ms, Prism
7.9 ms; `a""` × 16k then a quote: 6.0 / 5.6 ms. (Units of only quotes are a single token in
both, hence Prism's near-zero times there.)

A second `check-language` run (the machine busy: its cold speed numbers were four times the
first run's) reported 5 of 417 inputs at 16x to 28x, all at 5 to 8 ms for the larger text.
Measured again by CPU time (best of 5; ms at 16k / 64k / 256k / 1M characters, Prism at 16k /
64k / 256k), they are linear, with the same step from 64k to 256k in Prism (allocation of
100k+ tokens, not the scans):

| Unit        | Ours 16k / 64k / 256k / 1M | Prism 16k / 64k / 256k |
| ----------- | -------------------------- | ---------------------- |
| `,"x" ,`    | 5.2 / 10.6 / 113.3 / 463.6 | 11.5 / 18.2 / 83.9     |
| `"a`        | 1.6 / 7.6 / 64.4 / 260.5   | 1.1 / 9.8 / 54.4       |
| `"x"y`      | 1.5 / 7.6 / 63.1 / 222.8   | 1.1 / 8.4 / 54.6       |
| `"",""\n`   | 0.9 / 6.4 / 71.3 / 374.1   | 2.4 / 10.6 / 86.5      |
| `1,2,3\r\n` | 3.1 / 10.3 / 106.5 / 475.7 | 5.9 / 17.6 / 109.2     |

No growth case was added to the test: nothing needed fixing (the AGENTS.md rule: growth cases
only for inputs that were made linear).

## Speed

`check-language`: 164 files, 4,579,213 characters; cold ours 158.3 ms / Prism 168.9 ms, warm
ours 83.2 ms / Prism 91.7 ms (ratio 0.91). Final run: cold 117.1 / 111.1 ms, warm 71.1 / 74.2 ms
(ratio 0.96).

## For a reviewer

- RosettaCode has no CSV (`rosetta.json` maps none), so the corpus is GitHub's 88 files plus 75
  distinct local files (numpy/scikit-learn/scipy test data, VS Code codicons, nixpkgs
  maintainer scripts, a UI/UX dataset, game data) and Prism's fixtures. Few of them contain
  quotes (25 of the 75 local ones), so the quoted branches rest on pieces and random input.
