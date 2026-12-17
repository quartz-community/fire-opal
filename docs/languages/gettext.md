# gettext

`src/languages/gettext.ts`, from `prism-gettext.js` (alias `po`; no other component changes it,
no hook). Token types in Obsidian's order: `comment` (six greedy patterns, aliases
`translator-comment`, `extracted-comment`, `reference-comment`, `flag-comment`,
`previously-untranslated-comment`, then plain `#.*`), `string` (greedy, lookbehind), `keyword`,
`number`, `punctuation`. No inside grammars.

## Prism quirks reproduced

- **Comments need no line start.** `#X.*` matches anywhere a `#` is (`msgid "a" # x` has a
  translator comment; `a#b` a plain comment). Each runs to the next line terminator: `\n`, `\r`,
  U+2028 or U+2029 (`.`). The six patterns run in order over the whole text, so `# ` comments are
  found first everywhere, then `#.`, … and `#.*` takes whatever `#` is left.
- **Strings span lines** (`[^"\\]` takes line breaks): `"a\nb"` is one string. An escape can't
  take a line terminator (`\\.`), and as giving iterations back never leaves a `"` to close on, a
  backslash before a line break (or at the end of the text) means no string from that quote at
  all: the next quote is tried. U+2028 after a backslash ends the attempt too.
- **The lookbehind `(^|[^\\])`**: a quote after a backslash never opens a string (`\"a"` has the
  string `"` … from the second quote); `^` has no `m` flag, so only the text's first character
  counts, and since the pattern is greedy the lookbehind character must be at `from` or later.
- **`keyword` is `^msg(?:ctxt|id|id_plural|str)\b` with `m`**: only at a line start (after any
  line terminator, U+2028 included, or the start of the fragment between earlier tokens), tried in
  order: `msgid_plural` fails `\b` after `msgid` and backtracks to `id_plural`; `msgstr[0]` is
  `msgstr` (then `[`, `0`, `]` as punctuation and number); `msgids`, ` msgid` and `MSGID` are not
  keywords (no `i` flag).
- **`number` is `\b\d+\b`**: a run of word characters is a number only if it starts at a `\b`
  and is all digits (`1a`, `a1`, `3_` have none).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught by the pattern-level and
token-level tests:

| Bug                                                                                  | Caught by                                              |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `keyword` gives up when `id` fails `\b` instead of trying `id_plural` (backtracking) | `keyword[0]`, random input (all kinds), real files     |
| `string`'s lookbehind character may be at `from - 1` (lookbehind edge)               | `string[0]`, random input (all three kinds)            |
| `\\.` takes a line terminator (escape rule)                                          | `string[0]`, random input (all three kinds)            |
| comments end only at `\n` (line-terminator rule)                                     | `comment[0]` to `comment[5]`, random input, real files |
| `keyword`'s `^` (m) holds only after `\n` (U+2028, `\r` missed)                      | `keyword[0]`, random input (all three kinds)           |

## Growth

`check-language`'s growth search: 0 of 464 inputs grow faster than 8x. Repeat units probed by
hand (best of 3, ms; Prism only up to 16k):

| Unit        | 4k ours / Prism | 16k ours / Prism | 64k ours | 256k ours | 1M ours |
| ----------- | --------------- | ---------------- | -------- | --------- | ------- |
| `#"\n"`     | 0.8 / 5.7       | 3.7 / 86.4       | 16.2     | 82.2      | 331.5   |
| `"#.\n#\|"` | 1.8 / 3.2       | 2.5 / 28.9       | 21.5     | 50.4      | 225.4   |
| `"\n#`      | 0.7 / 0.3       | 2.4 / 1.3        | 14.2     | 62.8      | 302.1   |
| `"#\n`      | 0.6 / 0.4       | 2.3 / 2.0        | 17.4     | 74.7      | 338.0   |
| `# "\n`     | 2.6 / 1.2       | 2.5 / 1.4        | 18.9     | 49.8      | 218.3   |
| `"\`        | 1.1 / 0.0       | 2.3 / 0.2        | 5.2      | 22.5      | 108.3   |
| `x"`, `"x`  | 0.3 / 0.2       | 1.2 / 1.0        | 6.5      | 27.8      | 116.8   |

Prism is quadratic on the first two (a rematch cascade: each string swallows the comments
starting inside it, and the earlier comment patterns are tried again on what changed); ours is
linear there, as the string body is memoized (`gettext-string`) and the comment and quote
searches are lookups (`nextOccurrence`, `nextLineEnd`). Those two and two unclosed-string units
are in `test/parity/gettext.test.ts` (`growth`).

For review: `"\` repeated (one string attempt from the first quote that fails at the final
backslash) is linear but ~10x slower than Prism in absolute terms (Prism's regex scans it in one
go; ours records the memo for every escape step). It costs ~100 ms per million characters and
real files never look like it.

## Speed

`check-language` on 293 real files (5.9M characters): warm ours 95.7 ms, Prism 145.8 ms (ratio
0.66); cold ours 152.5 ms, Prism 204.6 ms.

## Corpus

No RosettaCode language. 109 GitHub files (`test/corpus/github.json`), Prism's fixtures, and 179
local `.po` files from `/nix/store` (`test/corpus/gettext.txt`): GNU gettext's own runtime
catalogs and test data, a sample of its example catalogs, and translations of other packages
(fontconfig, ghostty's dependencies, two `source/po` trees and two `-po` derivations), deduplicated
by content, all under 60 KB.
