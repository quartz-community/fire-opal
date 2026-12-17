# Io

`src/languages/io.ts`, from `prism-io.js` (no other component changes it, no hook). Token types
in Obsidian's order: `comment`, `triple-quoted-string` (alias `string`), `string` (these three
greedy), `keyword`, `builtin`, `boolean`, `number`, `operator`, `punctuation`.

## Prism quirks reproduced

- **Comments**: `(^|[^\\])` before `/*`, `//` or `#`: a backslash right before an opener cancels
  it (`\#`, `\//`), and the lookbehind character must lie at the search's start or later (a
  greedy search from a fragment's start: an opener at the fragment's first character only counts
  at the text's start). A block comment without `*/` runs to the end of the text (`$` without
  `m`); `/*/` is not closed by its own `*`.
- **Triple-quoted strings**: `"""(?:\\[\s\S]|(?!""")[^\\])*"""`. The loop stops only at a `"""`
  or at a backslash that ends the text, so backtracking never finds another close: a start
  either closes at the first `"""` on its escape-parity path or fails. The first `"""` from the
  search's start decides: if it fails, every later start fails too, so the matcher tries only
  that one. The failed body's path (steps of one, or two over an escape) reaches each later start
  t, or t + 1 when t is escaped; it would close at a `"""` there, so it walks on over t's quotes
  to t + 3, where t's own body starts, and fails the same way (starts at s + 1 and s + 2 lie
  inside s's quotes and join its path at s + 4 and s + 5). In `""""\"""` (four quotes, a
  backslash, three quotes) Prism finds no triple-quoted string at all: strings `""`, `""`, `\`,
  string `""`, `"`. Checked against Prism on all 265,719 texts of 1 to 11 characters from `"`,
  `\` and `a`. `""""""` is an empty one; a backslash escapes anything, line breaks included.
- **Strings**: `"(?:\\.|[^\\\r\n"])*"` fails at `\r` and `\n` but keeps U+2028 and U+2029
  unescaped; a backslash before any line terminator (U+2028/U+2029 too: `.`) or the end of the
  text ends the attempt.
- **Keywords / builtins / booleans** are case-sensitive, alternatives in the regex's order with
  `\b` on both sides (`do` is tried before `doFile`, and fails on `\b`).
- **Numbers** (`i` flag, no `u`: ASCII folding only): `0X1F` and `1E5` count; `0x1g` falls back to
  `0` (the hex alternative needs `\b` after its digits); `1.e5` is one number, `1e-` and `1e+5`
  are `1`; `.5` only with no word character before the `.` (`x.5` gives `5`).
- **Operators**: `!` and `^` alone are not operators (only `!=`, `^=`); `:=` and `::=` are, a
  lone `:` or `::` is punctuation; `..` is an operator and `...` is `..` then punctuation `.`;
  `and`, `not`, `or`, `return` only as whole words.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                       | Caught by                                                  |
| ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| exponent `e`/`e-` taken without digits (backtracking)                     | `number[0]`, random input (all three kinds)                |
| comment lookbehind character allowed one before `from` (lookbehind edge)  | `comment[0]`, random input (all three kinds)               |
| string `\` + U+2028 accepted as an escape (escape rule)                   | `string[0]`, random input (all three kinds)                |
| `0X` not accepted as a hex prefix (case folding)                          | `number[0]`, random input (all three kinds)                |
| U+2028 ends a string (line-terminator rule)                               | `string[0]`, random input (all three kinds)                |
| triple-quoted `\` + line terminator not an escape (escape rule)           | `triple-quoted-string[0]`, random input                    |
| empty `""""""` not closed (lookahead `(?!""")` at the body's first step)  | `triple-quoted-string[0]`, random input, real files        |
| a remembered match (`byFrom`) replayed one character short                | random long input (the memo runs only from 256 characters) |
| triple-quoted lone `\` at the end stepping past the end                   | not caught: equivalent (the next step ends the scan)       |
| triple-quoted: after a failed start, try the next `"""` (from s+1 or s+3) | not caught: equivalent (no later start succeeds, above)    |

## Growth

The three greedy scans are by lookup (`nextOccurrence` for `"""`, `"`, `/*`, `//`, `#`;
`nextBlockClose`; `nextLineEnd`), and the two string bodies are memoized (`io-triple-body`,
`io-string-body`: where a body ends doesn't depend on where it started). On top, each greedy
matcher's whole result is remembered per `from` on a long text (`byFrom`: `io-comment`,
`io-triple`, `io-string`), since Prism's rematch cascades search again and again from the same
positions.

### Quadratic in Prism and in ours: triple-quote re-pairing

A unit like `|"""a"" "` repeated: the triple-quoted pass pairs `"""` 1 with `"""` 2, 3 with 4,
and so on. The string pass then finds `"|"` overlapping triple 2's start, swallows that token
(and, as Prism does, the plain text after it up to the next token), and the rematch pairs the
triples again from there to the end: `"""` 4 with 5, which swallows the next token, and so on.
Every string match re-pairs the rest of the text, so the number of matcher calls is quadratic
(8k characters: 197k triple-quoted calls against 12k at 2k), in Prism's algorithm itself.
Making it linear would need a stage that computes the cascade's result without replaying it.
`check-language`'s growth search found five of these; CPU ms (best of 3) at 4k / 16k / 64k
characters, Prism to 16k:

| Unit               | Ours                  | Prism         |
| ------------------ | --------------------- | ------------- |
| `/**/"""a"" "`     | 20.6 / 180.9 / 4360.6 | 29.7 / 202.3  |
| `\|"""a"" "`       | 8.9 / 137.4 / 3051.5  | 56.6 / 3239.6 |
| `a"""a"" "`        | 9.1 / 142.0 / 2234.2  | 67.9 / 3318.3 |
| `"""a"" "a1\#`     | 5.1 / 61.8 / 1201.8   | 26.8 / 1401.8 |
| `ifTrue"""a"" ":=` | 3.0 / 42.9 / 777.3    | 19.4 / 999.1  |

`/**/"""a"" "` at 64k, one run: Prism 5602 ms, ours 6481 ms before `byFrom` (its comment
matcher was the difference: three occurrence lookups per call; 16k: ours 394 against Prism 232
ms before, 181 against 202 after). No growth case is added for these (ours isn't linear).

### Quadratic in Prism and in ours: unclosed comments swallowed by strings

A second review's growth search (repeated pairs, triples and quadruples of pieces) found more
rematch cascades that are quadratic in both. Some have no triple quote: a string swallows a
`/*` that runs to the end of the text (no `*/` after it) or a `#`/`//` comment, and the rematch
of the rest finds the next one, nested in the previous rematch. Ours replays Prism's passes, so
it is quadratic where Prism is, at 0.9x to 1.8x Prism's time (1.0x to 1.4x at 16k). Which units cascade this way is not
a simple rule: `"/*"` alone and the units in the next section stay linear in ours. CPU ms (best
of 2) at 4k / 16k characters, and the reviewer's 16k / 64k:

| Unit          | Ours 4k / 16k | Prism 4k / 16k | Reviewer 16k / 64k: ours, Prism |
| ------------- | ------------- | -------------- | ------------------------------- |
| `"/*"\n"#"`   | 42.0 / 429.4  | 27.0 / 308.8   | 341 / 6294, 291 / 4999          |
| `"/*"\r/"#"`  | 30.2 / 296.4  | 16.6 / 255.5   | 252 / 5217, 226 / 4040          |
| `"#"*/"/*"//` | 14.4 / 192.2  | 10.3 / 152.2   | 199 / 5787, 272 / 4696          |
| `*""""*/`     | 46.2 / 1699.6 | 35.2 / 1702.2  | 2004 / 40087, 2128 / 35540      |
| `"""*/*/`     | 7.9 / 93.4    | 5.0 / 82.7     | 113 / 2093, 118 / 1819          |
| `/*1."""*`    | 4.4 / 65.1    | 3.7 / 64.8     | 76 / 1196, 58 / 1168            |
| `\r""""/*//`  | 3.0 / 55.0    | 2.9 / 60.9     | 45 / 893, 80 / 1088             |

A profile of `"/*"\n"#"` at 32k spends its time in the shared engine's `matchGrammar` and the
non-greedy patterns of the rematched ranges, not in the greedy matchers. Like the re-pairing
above, making these linear needs a stage that computes the cascade's result without replaying
it. No growth case is added for them.

### Linear in ours

The first `check-language` run's growth search flagged 12 inputs at 8.5x to 24x, all at 5 to 10 ms for the
larger text. Measured again (CPU ms, best of 5, at 16k / 64k / 256k / 1M characters; Prism to
256k), all linear:

| Unit          | Ours                       | Prism                 |
| ------------- | -------------------------- | --------------------- |
| `1.E"#"`      | 6.9 / 22.7 / 104.3 / 438.6 | 28.5 / 417.6 / 6434.9 |
| `"/*"*=`      | 7.0 / 17.3 / 68.8 / 232.3  | 56.4 / 832.2 / 9010.5 |
| `"" `         | 2.9 / 19.0 / 77.5 / 323.0  | 1.9 / 10.9 / 56.8     |
| `.5`          | 2.4 / 10.1 / 54.4 / 295.7  | 4.3 / 6.6 / 57.1      |
| `}`           | 2.7 / 12.2 / 86.1 / 367.6  | 2.2 / 11.4 / 97.0     |
| `1.`          | 2.4 / 10.6 / 62.5 / 308.2  | 1.1 / 8.8 / 58.8      |
| `\/*GLEfalse` | 1.7 / 8.3 / 34.3 / 165.9   | 0.6 / 2.6 / 15.4      |
| `1.GLE`       | 4.4 / 9.2 / 38.9 / 206.2   | 1.5 / 3.0 / 19.1      |
| `or1e-\/*`    | 1.3 / 5.8 / 35.6 / 156.2   | 0.6 / 3.1 / 29.9      |

Rematch cascades probed by hand (CPU ms, best of 3, at 4k / 16k / 64k; Prism to 16k): for these
units, where a string swallows a comment opener (the comment is matched again on the rest),
Prism is quadratic and ours linear. Other units of that kind are quadratic in both (previous
section). These are the growth cases in `test/parity/io.test.ts`:

| Unit     | Ours 4k / 16k / 64k | Prism 4k / 16k |
| -------- | ------------------- | -------------- |
| `"#"`    | 1.0 / 4.5 / 18.7    | 11.6 / 78.2    |
| `"//"`   | 0.8 / 3.2 / 13.6    | 3.6 / 47.8     |
| `"/*"`   | 0.9 / 3.0 / 13.8    | 6.5 / 103.6    |
| `""""/*` | 0.7 / 2.4 / 13.0    | 3.7 / 49.8     |
| `""" "#` | 1.2 / 5.8 / 25.9    | 2.0 / 22.7     |

Other units probed, linear in both: `""""#`, `/*"`, `#"\n`, `"""\"`, `"""\""""""""`, `"\\\n`, `"a\n`,
`"""#\n`, `\\#"`, `"#""""`, `""""\\#`.

On texts of only unclosed constructs (`#"\n`, `"a\n`) Prism's failing regex runs are faster
than our per-position scans (16k: ~0.3 against ~2.5 ms); both linear.

## Speed

`compare-speed` (104 files, 28,485 characters), before `byFrom`: warm ours 1.7 / 1.5 / 2.1 ms
against Prism 2.4 / 1.5 / 2.1 ms (ratio 0.69 / 1.03 / 0.96); after: 2.4 / 1.5 against 2.1 / 1.6
ms (1.14 / 0.95). The first `check-language` run (before the operator's first-character table,
machine loaded) reported 5.9 against 2.4 ms (2.46); the corpus is small, so a few milliseconds
of JIT warm-up decide the ratio. Final `check-language` run: cold 11.5 / 13.0 ms, warm 1.8 / 1.5
ms (ratio 1.17); its growth search reported only the five re-pairing inputs above. After the second review (the triple-quoted matcher tries only the first start): cold 11.3 / 15.4 ms, warm 1.8 / 1.6 ms (ratio 1.09), the same five growth inputs (its search draws 616 random pairs and triples; the review's units are in the section on swallowed comments).

## For a reviewer

- The triple-quote re-pairing cascade and the swallowed-comment cascades above are quadratic in
  ours as in Prism (ours 0.9x to 1.8x Prism's time); they are recorded, not fixed.
- `byFrom` keeps one or two map entries per greedy search on texts of 256 characters or more;
  the corpus speed didn't change measurably.
- The corpus is thin: RosettaCode's 98 Io solutions and Prism's 6 fixtures. GitHub has no Io
  files listed in `test/corpus/github.json`, and this machine has no `*.io` files, so
  `test/corpus/io.txt` only has a comment.
