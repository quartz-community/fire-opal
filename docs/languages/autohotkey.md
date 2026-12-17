# AutoHotkey

`src/languages/autohotkey.ts`, from `prism-autohotkey.js` (Prism id `autohotkey`; no other
component changes it, no hook). Token types in Obsidian's order: `comment` (a line comment, and a
greedy block comment), `tag` (labels), `string`, `variable`, `number`, `operator`, `boolean`,
`command` (alias `selector`), `constant`, `builtin`, `symbol`, `directive` (alias `important`),
`keyword`, `function`, `punctuation`. The five word lists (`command` 187 words, `constant` 140,
`builtin` 83, `symbol` 169, `keyword` 270, `i` flag) are data in `autohotkey-words.ts`, generated
by `scripts/autohotkey-words.ts` from the oracle's regexes and checked against them (every word
matches whole in either case; a word's prefixes, suffixes and extensions match exactly when they
are listed too).

## Prism quirks reproduced

- **Line comments** (`(^|\s);.*`, no `m`): a `;` counts only at the start of the fragment or after
  a `\s` (U+00A0, U+2028 too); `a;b` is no comment. It ends at any of the four line terminators.
- **Block comments end only at a line that starts with `[ \t]*\*\/`**: `/* a */` followed by more
  lines runs on to the next line whose first non-blank characters are `*/`, or to the end of the
  text. A `*/` mid-line never ends one. The `/*` itself must be the first non-blank (tab or space)
  character of its line (`^` with `m`: after `\n`, `\r`, U+2028, U+2029); `x/*` and ` /*` after a
  U+00A0 are none. U+2028 and U+2029 are body characters, and `\r\n */` closes at the `\n`.
- **Labels** (`tag`): a line's first word (after tabs and spaces) of characters other than `\s`,
  `,`, `` ` ``, `"`, `:`, then `:`, tabs/spaces, end of line (any terminator) or of the fragment:
  `a:` is a label, `x::` (a hotkey) and `x: y` are not; `^!c:` is.
- **Strings** don't escape anything but `""`. Without a closing quote before a line break or the
  end, the regex gives back the last `""` and closes on its first half (`"x""` is `"x"`); with no
  `""`, no string starts there. U+2028 and U+2029 are string characters.
- **Numbers**: `0x` is lower case only (`0X1` is `0` then `X1`); hex needs a non-word character
  after its digits (`0x1g` is `0`); `1.` and `1.e5` are numbers; `2e-` is `2`; `.5` needs no word
  character before it (`a.5` has none).
- **Operators**: `AND`, `NOT`, `OR` only in upper case (`and` is in none of the
  lists, so no token; `Not` is a keyword). `:` alone is no operator (it is punctuation), `:=` is.
- **Word lists** match whole `\w` runs, ASCII case ignored: `ControlClickx` is nothing,
  `CONTROLCLICK` a command; `F25`, `Joy33` are none. `boolean` is case-sensitive (`True` is not).
- **Directives**: `#` and ASCII letters (either case) with no word character after them (`#a1`,
  `#a_` are none).
- **Function names** are any run of characters but `(); \t,\n+*-=?>:\/<&%[]` right before `(`:
  U+00A0, `\r`, `.`, `"`, `!`, `{` are name characters (`obj.Method(` is one name).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`), all caught:

| Bug                                                                       | Caught by                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------ |
| unclosed string closes on the second half of its last `""` (backtracking) | `string[0]`, random input (all kinds)                  |
| line comment's `\s` taken before the search start (lookbehind edge)       | `comment[0]`                                           |
| block comment's closing line takes any blank, not only tab/space          | `comment[1]`, random input with other whitespace, long |
| operator `and` in lower case too (case folding)                           | `operator[0]`, random input (all kinds), real files    |
| label's end of line without U+2028/U+2029 (line-terminator rule)          | `tag[0]`, random input (all kinds)                     |
| exponent `e-` taken without digits (backtracking)                         | `number[0]`, random input (all kinds), real files      |
| block comment's line start looked for before the search start             | `comment[1]`                                           |
| function name walked back before the search start                         | `function[0]`                                          |
| directive's `\b` ignores `_` (boundary edge)                              | `directive[0]`, random input (all kinds)               |

## Growth

`check-language`'s growth search: 0 of 658 inputs grow faster than 8x. Only the block comment is
greedy, and a rematch after it swallows line comments retries only `comment[0]`, so no cascade
forms. Probed by hand (units mixing block comments, line comments, strings, labels, unclosed
constructs), ms ours / Prism at 4k, 16k, 64k characters (best of 3, built package):

| Unit               | 4k                     | 16k       | 64k         |
| ------------------ | ---------------------- | --------- | ----------- |
| `/*\n; a\n`        | 1.9 / 0.6              | 3.1 / 1.2 | 7.4 / 1.3   |
| `/*\n; a\n*/\n`    | 2.7 / 0.7              | 3.4 / 1.3 | 7.8 / 4.0   |
| ` ;/*\n`           | 1.5 / 0.3              | 1.9 / 1.2 | 7.7 / 4.9   |
| `"/*\n`            | 0.6 / 0.4              | 2.6 / 1.5 | 11.3 / 7.0  |
| `; a\n /*\n */\n`  | 0.6 / 1.1              | 2.5 / 1.0 | 10.5 / 4.3  |
| `\r/*\r ;\r`       | 0.3 / 0.1              | 1.6 / 0.2 | 7.4 / 1.9   |
| `a:\n`             | 1.2 / 0.5              | 2.9 / 2.3 | 13.3 / 12.8 |
| `a(`               | 0.6 / 0.3              | 1.6 / 1.3 | 9.0 / 8.2   |
| `"a""`, `"x`, `%a` | linear, equal to Prism |

All linear for both. The block comment's body scan was memoized at first; nothing ever scans a
body twice (see `blockCommentEnd`), and the memo made one comment over 256k characters of short
lines cost 20 ms (Prism 0.7 ms); a plain scan takes 3 ms. `growth()` in `autohotkey.test.ts`
keeps four of these as insurance.

## Speed

From `check-language` (387 corpus files, 2,349,707 characters): warm 202.3 ms against Prism's
136.6 ms, ratio 1.48; cold 297.6 ms against 210 ms.

## For a reviewer

- `blockCommentEnd` isn't memoized (argued in its comment); if a future engine change made the
  greedy matcher rescan bodies, the growth cases would show it.
- The `/*` candidates walk back over tabs and spaces to the line start, bounded by `from`.
- Corpus: 387 files in all: RosettaCode's AutoHotkey (1,010 fetched, `corpus()` takes every
  nth up to 300), 119 GitHub files from `github.json`, Prism's fixtures. No AutoHotkey files exist on this machine (`test/corpus/autohotkey.txt` lists
  none).
