# Brainfuck

`src/languages/brainfuck.ts`, from `prism-brainfuck.js` (no other component changes it, no hook).
Token types in Obsidian's order: `pointer` (`<|>`, alias `keyword`), `increment` (`\+`, alias
`inserted`), `decrement` (`-`, alias `deleted`), `branching` (`\[|\]`, alias `important`),
`operator` (`[.,]`), `comment` (`\S+`). No pattern is greedy, has a lookbehind or flags, so there
are no rematches: each pattern runs on the fragments the earlier ones left.

## Prism quirks reproduced

- **Every command character is its own token**: `+++` is three `increment` tokens (the patterns
  match one character each; nothing merges them).
- **A comment is a run of non-whitespace between commands**, not a line: `\S+` runs on the
  fragments left after the commands, so `a+b` gives the comments `a` and `b`, `e.g.` gives `e`,
  an `operator`, `g` and an `operator`, and `print the value` gives three comments.
- **Whitespace is JavaScript's `\s`**: U+00A0, U+2028, U+2029, U+FEFF, U+1680, U+2000–U+200A,
  U+3000 and `\v`/`\f` end a comment; U+0085 and U+200B don't. A lone surrogate (high or low) is
  a comment character like any other (no `u` flag), and so are the C0 controls below U+0009, DEL,
  private use characters, U+FFFD and U+FFFF.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                | Caught by                                                |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------- |
| U+2028 / U+2029 not whitespace (line-terminator rule)                              | `comment[0]`, random input (all three kinds)             |
| a one-character comment at the end of a fragment after whitespace is missed (edge) | `comment[0]`, random input (all three kinds), real files |
| U+0085 and U+200B treated as whitespace (`\s` rule)                                | `comment[0]`, random input (all three kinds)             |
| a run longer than three characters gives its last character back before whitespace | `comment[0]`, random input (all three kinds), real files |
| a lone high surrogate treated as whitespace (no `u` flag)                          | `comment[0]`, random input (all three kinds)             |
| C0 controls U+0000–U+0008 treated as whitespace (review)                           | `comment[0]`, random input (all three kinds)             |
| U+E000–U+FEFE and U+FF00–U+FFFF treated as whitespace (review)                     | `comment[0]`, random input (all three kinds)             |

The grammar has no escapes, lookarounds or case folding, so the planted bugs target what it has:
the `\S` class and the run's edges.

The review's plants P5 (C0 controls) and P6 (private use, U+FFFD, the U+FFxx block) first
survived: the pieces had no non-ASCII comment characters besides é, U+200B, an emoji and a lone
high surrogate. The matcher was already right (Prism and ours both give `a\u0001b` and
`a\uFFFDb` as one comment); the pieces now include U+0000, U+0001, U+0008, U+007F, U+E000,
U+FFFD, U+FF00, U+FFFF, a lone low surrogate, `a\u0001b` and `a\uFFFDb`, and both plants fail
four tests.

## Growth

`check-language`'s growth search: 0 of 448 inputs grow faster than 8x. Repeat units probed by
hand, dense command runs included (ms of CPU, best of 5, tsx; ours at 16k / 64k / 256k / 1M
characters, Prism at 16k / 64k / 256k), all linear:

| Unit                | Ours 16k / 64k / 256k / 1M | Prism 16k / 64k / 256k |
| ------------------- | -------------------------- | ---------------------- |
| `+`                 | 1.0 / 7.5 / 59.8 / 229.9   | 2.2 / 12.4 / 58.7      |
| `+-`                | 1.5 / 11.8 / 71.1 / 324.5  | 2.3 / 14.0 / 78.7      |
| `><`                | 1.0 / 5.9 / 46.7 / 188.5   | 1.4 / 9.8 / 71.2       |
| `[-]>`              | 1.0 / 7.1 / 86.0 / 407.3   | 1.1 / 14.1 / 103.1     |
| `.,`                | 1.0 / 5.6 / 45.4 / 182.1   | 1.1 / 7.7 / 63.1       |
| `+++++[>+++<-]>.\n` | 1.1 / 6.3 / 105.0 / 460.2  | 1.3 / 11.0 / 100.2     |
| `a`                 | 0.4 / 1.5 / 5.9 / 24.7     | 0.0 / 0.1 / 0.4        |
| `a `                | 1.9 / 3.9 / 35.8 / 169.7   | 1.9 / 5.2 / 36.3       |
| `+a`                | 1.3 / 7.7 / 76.8 / 374.3   | 1.3 / 11.8 / 84.7      |
| `x y+`              | 1.4 / 11.0 / 83.2 / 336.7  | 1.0 / 9.5 / 79.1       |
| U+D83D `+`          | 3.4 / 12.5 / 101.4 / 413.4 | 3.0 / 18.1 / 115.4     |

A text of only comment characters (`a`, or only spaces) is one token (or none) in both; Prism's
native regex scans it in well under a millisecond, ours scans it once per pattern (six linear
scans: 25 ms at 1M characters). Linear, so left as it is. No growth case was added to the test:
nothing needed fixing.

## Speed

`check-language`: 54 files, 56,977 characters; cold ours 23.1 ms / Prism 17.7 ms, warm ours
3.5 ms / Prism 4.0 ms (ratio 0.88). Final run: cold 19.4 / 15.6 ms, warm 3.9 / 4.7 ms (ratio
0.82).

## For a reviewer

- RosettaCode calls the language `Brainf---`; `test/corpus/rosetta.json` had no mapping for
  `brainfuck`, so this branch adds `"brainfuck": "Brainf---"` there (53 solutions). There are no
  Brainfuck files on this machine and none in `test/corpus/github.json`, so the corpus is those
  53 plus Prism's one fixture; `test/corpus/brainfuck.txt` lists no paths.
