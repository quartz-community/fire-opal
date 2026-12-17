# EditorConfig

`src/languages/editorconfig.ts`, from `prism-editorconfig.js` (no other component changes it, no
hook). Token types in Obsidian's order: `comment`, `section` (alias `selector`, inside: `regex`,
`operator`, `punctuation`), `key` (alias `attr-name`), `value` (alias `attr-value`, inside:
`punctuation`). No pattern is greedy, so there are no rematches: each pattern runs once on each
fragment the earlier ones left.

## Prism quirks reproduced

- **`comment` (`[;#].*`) needs no line start**: `x=1 ; y` has a comment from `;`, and as
  `comment` comes first, `=` signs or `[…]` after a `#` or `;` are comment text. It runs to the
  next line terminator (`\n`, `\r`, U+2028, U+2029).
- **Blanks are `[ \t]`** in the `^[ \t]*` lookbehinds and the key's lookahead: `\v`, `\f`,
  U+00A0 before a `[` or a key prevent the section or key (`\v[a]` has no section); `a\v=` has
  no key (`\v` ends the key's `[^\s=]+`, and the lookahead accepts only spaces and tabs before
  `=`).
- **`section`'s `.+\]` takes the last `]` on the line** with at least one character between
  it and the `[`: `[a] b ]` is one section to the last `]`, `[]` is no section but `[]]` is
  (`.+` = `]`). A `[` that isn't the first non-blank of its line is never a section, and when a
  line's candidate fails, no other `[` on that line can start one.
- **`^` with `m` holds after U+2028 and U+2029 too** (`a`, U+2028, `[b]` has a section; U+2029, `k = v` a key).
- **`key` is the longest `[^\s=]+` after the blanks**, followed by blanks and `=`: `a b = c` has
  no key (the run stops at the blank, then `b` is not `=`); `k[x]=v` has the key `k[x]`; a line
  whose first non-blank is `=` has none.
- **`value` (`=.*`) starts at any `=`** not already in a comment, section or key, and its inside
  `^=` has no `m` flag: Prism runs it on each fragment of the value, so `== x` gives two
  `punctuation` tokens (the second `=` starts the fragment left after the first). Our engine
  calls the matcher on each fragment with `from` 0 as Prism does, and the matcher matches only
  at 0.
- **Inside sections**: `regex` is two backslashes and one of `[]{},!?.*` (`\\*`, so a single
  backslash is plain text); `operator` tries `[!?]`, then `..`, then `*{1,2}` at each position
  (`***` is `**` then `*`, `...` is `..` then plain `.`); `punctuation` is `[]{},` (a `[` or `]`
  already taken by `regex` stays in it).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                   | Caught by                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `section`'s `.+\]` stops at the first `]` (backtracking)              | `section[0]`, random input (all kinds), real files                        |
| `section`'s lookbehind starts before `from` (line start not required) | `section[0]` (pattern level; the engine always passes a fragment's start) |
| `section` accepts `[]` (`.+` empty)                                   | `section[0]`, random input (all kinds)                                    |
| `regex` takes one backslash (escape rule)                             | `section > regex[0]`, random input (all kinds), real files                |
| `comment`'s `.*` stops only at `\n` (line-terminator rule)            | `comment[0]`, random input (all kinds), real files                        |
| `[ \t]` also takes `\v` and U+00A0 (character class)                  | `section[0]`, random input (all kinds)                                    |
| `key`'s run stops only at space, tab, `\n`, `\r` (`\s` rule)          | `key[0]`, random input (all kinds), real files                            |
| `key` gives up after the first line that fails                        | `key[0]`, random input (all kinds), real files                            |
| `operator`'s `*{1,2}` takes one `*`                                   | `section > operator[0]`, random input (all kinds), real files             |
| value's `^=` ignores `from`                                           | `value > punctuation[0]` (pattern level)                                  |

The two caught only at the pattern level are bugs the engine can't show (it calls non-greedy
matchers on a fragment from 0), which is why the pattern-level test exists.

## Growth

`check-language`'s growth search: 0 of 530 inputs grow faster than 8x. No input is
superlinear for Prism either (no greedy patterns, no rematches, and no pattern scans past the
line it starts on except `key`, which stops at the first `\s` or `=`), so there is no `growth`
case in `test/parity/editorconfig.test.ts`.

Repeat units probed by hand at 16k / 64k / 256k characters (best of 5, ms; a loaded machine,
so only the ratios mean much):

| Unit          | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| ------------- | --------------------- | ---------------------- |
| `\n[`         | 0.86 / 5.19 / 12.90   | 0.15 / 1.05 / 3.82     |
| `\n[]]`       | 3.28 / 32.85 / 142.45 | 9.40 / 40.89 / 176.81  |
| `\n[a\n=`     | 3.64 / 23.89 / 107.73 | 2.06 / 14.30 / 79.74   |
| `=`           | 2.97 / 20.66 / 121.69 | 1.67 / 13.23 / 90.23   |
| `\n[a]`       | 3.03 / 31.61 / 130.39 | 4.41 / 28.22 / 133.15  |
| U+2028 `[a]x` | 1.31 / 9.40 / 56.29   | 2.03 / 6.63 / 53.42    |

The units that make many tokens grow 4x to 7x per 4x for both, alike (allocation of small
tokens and garbage collection, not a scan). Others probed at 4k / 16k / 64k, all linear: `[`,
` [`, `\n[a`, `\n[[`, `\n[\\*`, `a`, ` a`, U+2028, U+2028 `a`, U+2028 ` [`, `#`, `\n a b`, `a\v=`, `\\`, `[]`, `**..`, `\n k ` U+2028, `\t`, `[#=`.

`section` was first written with `nextOccurrence` for each `[` and `nextLineEnd` for each
candidate: linear, but `\n[` repeated (no tokens at all) took 42 ms at 256k against Prism's 1.9
ms. As the pattern isn't greedy, each fragment is searched once, so one forward pass over the
fragment (tracking "only blanks since a line start") is linear too and 3x to 4x faster there.
`comment` and `value` keep `nextOccurrence`: after each comment (or value) the next search
starts on the rest, and a plain `indexOf` for a character that doesn't occur (`;` in a file of
`#` comments) would scan to the end every time.

## Speed

From `check-language` (240 real files, 305,790 characters):
`warmMs {"ours":9.4,"prism":6.9}`, ratio 1.37; cold 41.2 ms against 20.9 ms. Runs on a loaded
machine ranged from 1.3 to 1.72.

## For a reviewer

- `key` skips to the next line terminator after a failed line start; its argument (no line start
  lies inside the run of `[^\s=]` and the blanks after it) is in the comment above `key`.
- `section`'s one-pass loop replaces the regex's per-position search; after a candidate `[`
  fails it jumps to its line's end (no other `[` on that line follows only blanks).
- Corpus: 134 local `.editorconfig` files (distinct contents, from `~/Repos` and `/nix/store`),
  103 from GitHub (`test/corpus/github.json`), Prism's fixtures; RosettaCode has no
  EditorConfig. Real `.editorconfig` files are small and alike (sections, `key = value`,
  comments), so the random inputs do most of the work on the edges.
