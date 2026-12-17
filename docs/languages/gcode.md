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

Two mutations survive, both equivalent:

- `parenEnd`'s rule for a `)` that is the fragment's last character (the whole text has a word
  character after it, the fragment its end). Fragments end where a comment or a string starts
  (`;`, `(`, `"`), or at the end of the text, never before a word character, so the whole
  text and the fragment always agree; the rule is kept for correctness should that change.
- Letting a `(` at the `;`'s own position count (`q < semicolon + 1`): no character is both.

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

`check-language`'s growth search: 0 of 483 inputs grow faster than 8x.

## Speed

`check-language` (155 files, 1.78M characters):
`{"coldMs":{"ours":107.5,"prism":69},"warmMs":{"ours":65.2,"prism":44.8},"warmRatio":1.46}`
(an earlier run: 1.58).

## For reviewers

- **Corpus**: no G-code files on this machine (searched `/nix/store`, `/usr`, `~` for `.gcode`,
  `.gco`, `.ngc`, `.cnc`, `.nc`, `.tap`), so `test/corpus/gcode.txt` lists none; RosettaCode
  has no G-code. The 150 GitHub files of `github.json` are by extension, and `.g` brings in
  many non-G-code files (GAP, grammars, xconq); about 55 are real G-code (Printrun, TinyG,
  Cyclone PCB, FreeDi, Polyformer, printer configurations). Parity holds on all of them.
