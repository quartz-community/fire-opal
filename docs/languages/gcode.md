# G-code

`src/languages/gcode.ts`, from `prism-gcode.js` (no other component changes it, no hook; the
effective grammar from `scripts/dump-grammar.ts gcode 3` is the file's). Token types in
Obsidian's order: `comment` (`;.*|\B\(.*?\)\B`), `string` (`"(?:""|[^"])*"`, greedy),
`keyword` (`\b[GM]\d+(?:\.\d+)?\b`), `property` (`\b[A-Z]`), `checksum` (`(\*)\d+`,
lookbehind, alias `number`), `punctuation` (`[:*]`). No inside grammars, no flags. Only
`string` is greedy, so the one rematch is `comment` running again on the fragments a string
leaves.

## Prism quirks reproduced

- **Parenthesized comments need `\B` on both sides.** `(` must not follow a word character
  (`X(a)` has no comment), and the lazy `.*?` runs on to the first `)` that is _not_ followed by
  a word character: `(a)b (c) d` is one comment `(a)b (c)`. A line terminator (`\n`, `\r`,
  U+2028, U+2029) before such a `)` fails it, and the search moves on to the next `(`.
- **The first `(` before the first `;` wins** (leftmost): `(x) ; y` gives the parenthesized
  comment, then the line comment; `; (x)` is one line comment.
- **Strings double their quote** and have no escapes. Without a closing quote (every later
  quote pairs up), the regex gives the last `""` back and closes on its first half: `"a""` is
  the string `"a"` and a plain `"`. A quote with no quote after it is no string at all.
- **`keyword` backs off a fraction**: `G1.5a` gives `G1` (the fraction's `\b` fails, and the
  `.` after the integer digits is a boundary), then `property`/plain text for the rest. `G12x`,
  `xG1` and lower-case `g1` are no keyword; `M3_` neither (`_` is a word character).
- **`property` is any upper-case ASCII letter that starts a word** (`AB` gives `A` only).
- **`checksum` is the digits after a `*`**; the `*` itself is `punctuation`. Its lookbehind
  `*` must be in the fragment (`**3`: the second `*` is the lookbehind).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                       | Caught by                                         |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `keyword` doesn't back off its fraction (`G1.5a` no match; backtracking)                  | `keyword[0]`, random input (all three kinds)      |
| `checksum`'s `*` may lie one before `from` (lookbehind edge)                              | `checksum[0]`                                     |
| an unclosed string fails instead of closing on its last pair's first half (doubling rule) | `string[0]`, random input (all kinds), real files |
| the unclosed string's end off by one (`-(p + 3)`)                                         | `string[0]`, random input (all three kinds)       |
| only `\n` and `\r` end a parenthesized comment, not U+2028/U+2029 (line-terminator rule)  | `comment[0]`, random input (all three kinds)      |
| any `)` closes a parenthesized comment (the closing `\B` ignored)                         | `comment[0]`, random input, real files            |
| `\B` before `(` not checked at `from` (`q > from &&`)                                     | `comment[0]`                                      |
| a `(` just before the first `;` skipped (`q < limit - 1`: `(;)`)                          | `comment[0]`, random input (all kinds)            |
| the `)` scan's memo shares its name with the string scan's (`"gcode-string"`)             | long random input, `(` + `""` × 200 + `x`         |

The last two survived an independent review's plants at first: no piece put a `(` right before
a `;`, and no input ran two memoized scans past 64 steps over the same positions (a memo only
records after `MEMO_AFTER` steps). The pieces now have `(;)`, `(; x) ` and `(M3;`, and
`gcode.test.ts` adds long random inputs from long pieces (`""` × 70, `(` + `""` × 40, `(` + 70
letters, …) and the reviewer's two inputs (`(` + `""` × 200 + `x`; `(` + 100 letters + `"` +
`""` × 100 + space): with the shared memo, the string is lost.

Three mutations survive, all equivalent:

- `parenEnd`'s rule for a `)` that is the fragment's last character (the whole text has a word
  character after it, the fragment its end). Fragments end where a comment or a string starts
  (`;`, `(`, `"`), or at the end of the text, never before a word character, so the whole
  text and the fragment always agree; the rule is kept for correctness should that change.
- Letting a `(` at the `;`'s own position count (`q < semicolon + 1`): no character is both.
- Memoizing the `)` scan on the fragment (`[text, 0]` in place of `located(text)`). Tokens can't
  change: on a fragment, the scan sees exactly what the regex sees (its own end included). Only
  speed could: a fragment's memo dies with it. The reviewer timed every rematch unit (`(`,
  `"(`, `(a)b"`, `"""("`, …) at 4k to 256k with it planted, and all stay linear (256k: 210 ms or
  less), because fragments only get as long as the text between two comments or strings. The
  whole text's memo is kept because it is the safe choice should a unit turn up where fragments
  overlap a long scan.

## Growth

Fixed (ours linear; all in `growth()` in `test/parity/gcode.test.ts`):

- **The `)` scan of a parenthesized comment** runs to the line's end from every `(` whose
  comment doesn't close (`(` or `(a)b` repeated on one line: quadratic, as in Prism for `(`).
  It is memoized on the whole text (the comment pattern isn't greedy and runs on fragments that
  change after every match: `located(text)`), one character per step: a step that jumped to the
  next `)` would leave the way to it unrecorded, and every `(` would scan it again.
- **The next `;`** is found by lookup (`nextOccurrence`): every comment match leaves a new
  fragment the pattern runs on, and with `indexOf` each search scanned to the end when no `;`
  follows. `(a) ` repeated: with `indexOf` 17.5 ms at 64k, 99.7 ms at 256k, 1,214 ms at 1M
  characters; by lookup 7.7, 42.0 and 160 ms. (The growth test starts measuring where the small
  text takes 20 ms, so it doesn't catch `indexOf` there; the numbers above do.)
- Strings and the comments they swallow: Prism's rematch runs `comment` over what a string
  leaves; the fragments' scans hit the whole text's memo.

Probed by hand (best of 3, ms, ours / Prism):

| Unit     | 4k        | 16k         | 64k (ours) |
| -------- | --------- | ----------- | ---------- |
| `(`      | 8.5 / 5.2 | 28.3 / 61.4 | 76         |
| `"(`     | 4.3 / 3.9 | 18.2 / 41.6 | 66         |
| `("`     | 4.3 / 4.0 | 18.7 / 52.2 | 69         |
| `(a)b"`  | 1.4 / 1.3 | 5.5 / 32.1  | 44         |
| `"(a)b`  | 2.0 / 2.4 | 9.9 / 17.2  | 39         |
| `""(a)b` | 1.8 / 1.9 | 8.0 / 28.7  | 32         |
| `"""("`  | 1.8 / 1.5 | 4.9 / 12.2  | 35         |
| `(a)b`   | 1.3 / 0.0 | 2.5 / 0.1   | 8.6        |

Prism is quadratic on the first seven; ours grows linearly on all. `(a)b` on one long line is
linear for both, but Prism's regex is far faster there (no comment ever closes, and our memo
records every character of the line once): a constant factor on an input no real file has.

`check-language`'s growth search (487 inputs; the last run: none) flags a few short units on some runs; which
ones changes from run to run. They are timer noise: the times are 1 to 8 ms, where one GC pause
changes the ratio. The search and an independent review flagged these, measured further (best
of 3, ms, ours):

| Unit                               | 4k  | 16k | 64k  | 256k  | 1M    |
| ---------------------------------- | --- | --- | ---- | ----- | ----- |
| `("x)M3_(`                         | 4.7 | 8.0 | 26.2 | 117.1 | 489.5 |
| `"(x)"`                            | 1.4 | 3.2 | 13.2 | 42.9  | 187.4 |
| `"(x)""` ⏎ `"(`                    | 5.9 | 6.5 | 20.1 | 86.1  | 296.4 |
| ` ()""`                            | 1.3 | 4.2 | 21.9 | 94.2  | 302.9 |
| `M104 S200 (set temp)` ⏎ `(a))";"` | 1.9 | 2.9 | 12.4 | 44.9  | 206.0 |

All five grow about 4x for 4x the text from 16k on (quadratic would be 16x). The search
reported `("x)M3_(` at 9.5x (Prism 10.3x), `"(x)"` at 13.0x and `"(x)""` ⏎ `"(` at 12.5x (5 ms
each), and the review reported ` ()""` at 11.7x (5 ms); the final run flagged only
`M104 S200 (set temp)` ⏎ `(a))";"` (12.1x, 9 ms; Prism 1.2x). The review also found nothing
superlinear on `(`, `((((`, `"(`, `("`, `"""("`, `(a)b"`, `"(a)b`, `( "`, `(*`, `"(" `,
` (""`, `(""`, `x(`, `(a)b`, `"a""`, `;"` and `"` ⏎ `(` at 4k to 256k (64k: `(` Prism 855 ms,
ours 24.8 ms; `"(` 464 ms against 20.3 ms).

## Speed

`check-language` (155 files, 1.78M characters):
`{"coldMs":{"ours":104.6,"prism":60.6},"warmMs":{"ours":47.2,"prism":29.5},"warmRatio":1.6}`
(earlier runs: 1.46, 1.58, 1.66; the last run: 1.33).

## For reviewers

- **Corpus**: no G-code files on this machine (searched `/nix/store`, `/usr`, `~` for `.gcode`,
  `.gco`, `.ngc`, `.cnc`, `.nc`, `.tap`), so `test/corpus/gcode.txt` lists none; RosettaCode
  has no G-code. The 150 GitHub files of `github.json` are by extension, and `.g` brings in
  many non-G-code files (GAP, grammars, xconq); about 55 are real G-code (Printrun, TinyG,
  Cyclone PCB, FreeDi, Polyformer, printer configurations). Parity holds on all of them.
