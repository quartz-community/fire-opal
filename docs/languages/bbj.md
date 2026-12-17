# BBj

`src/languages/bbj.ts`, from `prism-bbj.js` (no other component changes it, no `require`, no
hook). Token types in Obsidian's order: `comment` (greedy, lookbehind), `string` (greedy),
`number`, `keyword`, `function`, `boolean`, `operator`, `punctuation`; no inside grammars, no
aliases. `lower` and `startsWithI` (ASCII-only case folding) come from `basic.ts`; `number` is
BASIC's regex, written again here with a faster first-character filter.

## Prism quirks reproduced

- **`rem` has no `\b`.** `(^|[^\\:])rem\s+.*` (i) finds `rem x` inside `prem x`, `xREM y` and
  `1rem 2`; only a `\` or `:` right before it stops it (`:rem x`, `a:rem x`, `::rem x` and
  `\rem x` are no comments). It needs at least one `\s` after `rem` (`remark`, `rem_x`, `rem` at
  the end are no comments; `rem` is no keyword either, BBj's keyword list has no `rem`).
- **`\s+` runs over line breaks**: `rem` followed by blank lines takes them, and the comment ends
  at the end of the first line with something on it (`rem\n\nx` is one comment). U+00A0, U+2028,
  `\v` count as `\s`; `.*` then stops at `\n`, `\r`, U+2028 and U+2029.
- **The comment is greedy and comes first**, but a string is greedy too and swallows a comment
  that starts inside it: `"a rem b" c` is one string. A string can't cross a line, so in
  `"x rem y` + line break + `z"` the comment stands and the quotes are plain text. On one line,
  `"rem ""rem "` is two strings: the comment found at each `rem` runs to the line's end and is
  swallowed by the next string, then searched again (see "Growth").
- **Strings**: either quote, closed by the same one on the same line; `\` escapes any character
  but a line terminator (`"a\` + line break is no string; the next quote is tried). The other
  quote is ordinary inside (`"it's"`). No doubling (`""` is an empty string; `"a""b"` two).
- **`function` is `\b\w+(?=\()`**: any whole word right before `(`, keywords excepted only
  because `keyword` comes first (`print(` is the keyword `print`, `if(` the keyword `if`), and
  `BBjAPI.TRUE(` makes `TRUE` a function before `boolean` is tried (then `BBjAPI` and `.` are
  plain text and punctuation). `a (` (space) is no function. `s$(` has no function either (`$`
  is not `\w`, and `s` is not followed by `(`).
- **`boolean`**: `BBjAPI.TRUE` / `BBjAPI.FALSE` in any ASCII case with `\b` on both sides
  (`xBBjAPI.TRUE` and `BBjAPI.TRUEx` are not).
- **`/i` without `u` folds only ASCII letters**: `BBjAPI.FALſE` (long s) is no boolean although
  `ſ` upper-cases to `S`. In keywords and word operators a non-ASCII letter can't occur at all
  (it isn't `\w`, so it ends the word the `\b`s need).
- **`number`**: as BASIC's: `1.` is a number, `.5` needs no word character before the `.`
  (`a.5` has `5`), the exponent backs off whole (`1e+` is `1`), `x1e5` has no number.
- **Keywords are whole words**, alternation order doesn't matter (`classend`, `endif`,
  `interfaceend` win over their prefixes because of the closing `\b`). `process_events`,
  `read_resource` and `remove_callback` contain `_`, which is `\w`.
- **`operator`**: `<`, `<=`, `<>`, `>`, `>=`, one of `+-*/^=&`, or `and`/`not`/`or`/`xor` as
  whole words in any ASCII case (`andy`, `or_` are not). `<<` is two operators, `=>` two.

## Implementation notes

- `comment` searches the eight spellings of `rem` by lookup (`nextOccurrence`), so a text
  without `rem` costs one native scan per spelling; the walk from one `rem` to the next that
  can start a comment (`\s` after, no `\`/`:` before) is `memoized` (`bbj-rem`), since its end
  doesn't depend on where it started. The lookbehind character must be at `from` or later:
  the search starts at `from + 1` (or 0 for `^`).
- `string` finds both quotes by lookup; the body scan is memoized per quote kind
  (`bbj-string-dq`, `bbj-string-sq`), written inline (a `memoized` step call per character cost
  2x on the Ghomala files below).
- `function` jumps from `(` to `(` and walks back over the word before it; `boolean` jumps
  from `.` to `.`; `keyword` looks words up by first letter and length.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                            | Caught by                                                             |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| an exponent sign without digits kept (`1e+` one number; backtracking)          | `number[0]`, random input (all kinds), real files                     |
| the comment's lookbehind character allowed before `from` (lookbehind edge)     | `comment[0]`, random input (all kinds)                                |
| `\` + line break accepted inside strings (escape rule)                         | `string[0]`, random input (all kinds)                                 |
| `toUpperCase().toLowerCase()` folding in `boolean` (case folding as with `u`)  | `boolean[0]`, random input (all kinds)                                |
| only `\n` ends a comment (`indexOf("\n")` for `nextLineEnd`; line terminators) | `comment[0]`, random input (all kinds), and a growth case (quadratic) |
| one memo for both quote kinds                                                  | random input, other whitespace, long random input, real files         |
| the `rem` walk taking a failed `rem` past position 300 as the answer (memo)    | `comment[0]`, random input (all kinds), real files                    |
| `function`'s word allowed to start before `from` (lookbehind-like `\b` edge)   | `function[0]`                                                         |

Survivors and what was done:

- **Unicode folding in `keyword`** (the first case-folding plant): equivalent, not a gap. A
  non-ASCII letter isn't `\w`, so it ends the `\w` run before any folding is looked at
  (`SSNſ` is `SSN` then `ſ`). The plant was moved to `boolean`, whose `FALSE` has an `S` that
  `ſ` upper-cases to; it survived until the pieces `BBjAPI.FALſE` / `bbjapi.falſe` were added.
- **One memo for both quote kinds** survived at first: a memo is only read after 64 steps (with
  32-character steps then, 2,048 characters), longer than any random input. The scan now steps
  by character, and pieces with a 2,200-character line that fails for one quote and closes for
  the other (`"'aaa…'` + line break, and the reverse) catch it.

## Growth

`check-language`'s growth search: 0 of 681 inputs grow faster than 8x. Repeat units probed by
hand (mixed openers: a string over a comment, a single quote before a string, unclosed strings,
escaped quotes, failing `rem`s), best of 3, ms, ours from the built package (busy machine, load
~14):

| Unit        | Ours 16k / 64k / 256k | Prism 16k / 64k |
| ----------- | --------------------- | --------------- |
| `"rem "`    | 6.4 / 7.4 / 31.3      | 13.2 / 157.3    |
| `x"rem "`   | 4.6 / 7.2 / 32.2      | 11.3 / 129.5    |
| `'"rem a`   | 3.0 / 4.5 / 20.9      | 7.3 / 84.8      |
| `"'rem `    | 1.1 / 5.3 / 25.5      | 7.2 / 102.4     |
| `"rem "'`   | 1.1 / 5.3 / 24.3      | 8.4 / 129.4     |
| `\"`        | 3.8 / 14.4 / 59.6     | 162.8 / 2,753.9 |
| `\'`        | 3.4 / 11.8 / 63.8     | 171.7 / 2,725.4 |
| `remx "`    | 2.0 / 5.6 / 20.6      | 1.2 / 1.5       |
| `remark `   | 1.4 / 3.4 / 14.0      | 0.1 / 0.5       |
| `"a\\`      | 0.6 / 2.3 / 10.8      | 0.4 / 1.8       |
| `'"` + LF   | 0.5 / 2.1 / 7.8       | 0.2 / 0.7       |
| `"rem x`+LF | 1.5 / 6.8 / 23.3      | 0.5 / 2.1       |

**Quadratic in Prism, linear here:**

- A string swallowing the comment that runs to the line's end (`"rem "` and the variants with a
  single quote or a word around it): the rematch searches the comment again after every string
  and Prism's `.*` runs to the line's end each time. Ours finds the line's end by lookup and the
  next `rem` by lookup and memo.
- Escaped quotes on one line (`\"` repeated): each quote is an opener whose body scan runs to the
  end of the line and fails; Prism rescans from every quote. Ours reads the memo after 64
  characters.

The first five units and `\"` are `growth` cases in `test/parity/bbj.test.ts`. Planting the
unindexed line end (above) makes `"rem "'` fail its growth case. Ours is slower by a constant on
`remark ` and `remx "` (eight lookups for `rem`'s spellings and a memo walk over failing `rem`s),
linear for both.

## Speed

From `check-language` (41 corpus files, 673,805 characters):
`warmMs {"ours":29,"prism":12.3}`, ratio 2.35 (other runs 2.17 to 2.9; machine load ~14) —
**REVIEW**, explained here:

- 85% of the corpus by characters is four Ghomala text files (`masakhane-io/lafand-mt`, a
  translation dataset whose language code is `bbj`; not BBj code; two of them identical). On the
  BBj code alone (30 files, 236,863 characters) ours is faster: `{"ours":5.6,"prism":7.1}`,
  ratio 0.79 (`compare-speed.ts` with those files). On the Ghomala files alone, 40 warm passes,
  11.4 against 6.6 ms (1.7x).
- Mixed in one process the two sets are slower than the sum of their parts for ours (32 to 40
  ms against 13 for Prism): a profile shows the engine's `matchGrammar` (not this module) 7x
  slower than on the Ghomala files alone, and every matcher's character loop 2 to 3x slower; the
  likely cause is V8 seeing one-byte (code) and two-byte (Ghomala) strings at the same call
  sites. Nothing in the language module changes it.

## For a reviewer

- **Thin corpus**: no BBj files on this machine (searched `/` for `*.bbj`, `*.bbjt`, `*.bbx`),
  RosettaCode has no BBj category (`fetch-corpus` reports none), so the real code is ~26 BBj
  files from GitHub (BBjGridExWidget, the BBj language server's examples, webforj), four copies
  of the same BitBitJump hello world, and Prism's 7 fixtures. The four Ghomala text files in
  `test/corpus/github.json` are not BBj; they test parity on prose but skew the speed number.
- The `rem` lookup uses eight `nextOccurrence` needles (every ASCII case of `rem`); a text with
  many `rem`s that can't start a comment pays a constant per `rem` (see `remark ` above).
