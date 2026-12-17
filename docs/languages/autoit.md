# AutoIt

`src/languages/autoit.ts`, from `prism-autoit.js` (Prism id `autoit`; no other component changes
it, no hook). Token types in Obsidian's order: `comment` (a line comment, and a block comment),
`url` (an `#include`'s file), `string` (greedy, with `variable` inside), `directive` (alias
`keyword`), `function`, `variable`, `keyword`, `number`, `boolean`, `operator`, `punctuation`.
Only `string` is greedy, so every rematch is caused by a string (swallowing a line comment,
`"a;b"`) and retries only `comment` and `url`.

## Prism quirks reproduced

- **Line comments** are `;.*`: any `;`, also inside words (`a;b`), to the next line terminator
  (any of the four). A `;` inside a string first starts a comment; the greedy string then swallows
  it and the rest of the line is tokenized again.
- **Block comments** (not greedy, `m`): `#cs` or `#comments-start` (case-sensitive: `#CS` is a
  directive) as a line's first non-blank characters (only tab and space are blanks; the line start
  is after `\n`, `\r`, U+2028, U+2029, or the start of the fragment), then lazily up to the first
  later line whose first non-blank characters are `#ce` or `#comments-end`. Anything may follow
  either marker (`#csx`, `#cex` count). Without a closing line there is no comment at all; the
  opener is then a `directive`. As the pattern isn't greedy, a token between opener and closer
  (a string swallowing a `;`, an earlier line comment's fragment edge) prevents the comment.
- **`url`**: `#include` at a line start, then `\s+` (any whitespace, line breaks too:
  `#include\n<a>` is a url), then `<…>` or `"…"`, non-empty, without `\r`/`\n` (U+2028 is
  allowed). `#includes <a>` and `#include <>` aren't.
- **Strings**: no escapes but a doubled quote (`''`, `""`). Without a closing quote before `\r`,
  `\n` or the end, the regex gives back the last doubled quote and closes on its first half
  (`"x""` is `"x"`); with none, no string starts there. U+2028 and U+2029 are string characters.
  Inside, `variable` is `([%$@])\w+\1` with the sigils in the token (`%a%`, `$v$`, `@m@`).
- **Directives**: `#` and `[\w-]+` at a line start (`#x-y`, `#-`).
- **`function`**: a whole word run right before `(` (`x (` is none).
- **Keywords, booleans, `And`/`Not`/`Or`**: ASCII case ignored, whole word runs only (`Elsex`,
  `Andx` are none; `Continue` alone is no keyword).
- **Numbers**: `0x` hex needs a non-word character after its digits (`0x1g` is nothing: `\b`
  fails inside the run); a fraction is kept only if a `\b` (or an exponent) follows it, else the
  integer part alone (`1.5e` is `1`, then `.`, `5e` is no number); `2e-` is `2`; `1.` is `1`.
- **Operators**: `<` with an optional `=` or `>`; `- + * / = & >` with an optional `=` (`==`, `<>`,
  `&=` are one token each); `?`, `^`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`), all caught:

| Bug                                                                                | Caught by                              |
| ---------------------------------------------------------------------------------- | -------------------------------------- |
| unclosed string closes on the second half of its last doubled quote (backtracking) | `string[0]`, random input (all kinds)  |
| line start of `(^[\t ]*)#…` accepted before the search start (lookbehind edge)     | `comment[1]`, `url[0]`, `directive[0]` |
| string stops at U+2028 too (line-terminator rule)                                  | `string[0]`, random input (all kinds)  |
| block comment opener `#CS` accepted in any case (case folding)                     | `comment[1]`, random input (all kinds) |
| fraction kept without a `\b` after it (backtracking)                               | `number[0]`, random input (all kinds)  |
| `#include`'s `\s+` only tabs and spaces (escape / class rule)                      | `url[0]`, random input (all kinds)     |

The lookbehind-edge bug shows only in the matcher comparison: Prism runs the not-greedy
patterns from the start of each fragment, so token streams can't show it. A first version of it
(walking back over blanks past `from` but still requiring the line start at `from` or later) was
equivalent to the original and survived, as it should.

## Growth

`check-language`'s growth search: 0 of 582 inputs grow faster than 8x. Probed by hand (units
mixing strings, line comments, block comments, includes, unclosed constructs), ms ours / Prism at
4k, 16k, 64k characters (best of 3, built package):

| Unit                    | 4k        | 16k        | 64k          |
| ----------------------- | --------- | ---------- | ------------ |
| `#cs\n`                 | 1.7 / 3.2 | 3.7 / 32.9 | 4.3 / 481.3  |
| `\n#comments-start x\n` | 0.3 / 0.3 | 0.5 / 4.2  | 1.8 / 72.5   |
| `"a;b" `                | 2.4 / 2.3 | 1.5 / 10.9 | 13.2 / 181.3 |
| `'"a`                   | 1.5 / 1.9 | 1.3 / 4.6  | 7.9 / 10.5   |
| `#include "a""b""\n`    | 1.2 / 0.7 | 2.2 / 0.8  | 3.6 / 4.1    |
| `"a;" #cs\n#ce\n`       | 0.9 / 0.9 | 1.5 / 1.2  | 5.6 / 6.9    |
| `#cs\n";"\n#ce\n`       | 0.4 / 0.3 | 1.6 / 1.3  | 7.4 / 8.1    |
| `";\n#cs\n`             | 0.3 / 0.3 | 1.3 / 1.0  | 5.5 / 4.8    |

Prism is quadratic on two of these, ours linear on all:

- **Unclosed block comments** (`#cs\n` repeated): Prism's regex tries every opener and scans
  to the end for a closing line each time. A closing line doesn't depend on its opener, so if
  the first opener has none, no later one does: `blockComment` returns null after one scan.
- **Strings swallowing line comments on one long line** (`"a;b" ` repeated): each string
  swallows the comment that runs to the end of the line, and the rematch scans the rest of the
  line for the next comment (Prism's own rematch cascade). Ours finds the line end by lookup
  (`nextLineEnd`).

`growth()` in `autoit.test.ts` keeps four inputs (both of these, `'"a`, the include).

The string's body scan is **not memoized** (argued in `stringEnd`'s comment: no two scans cover
the same stretch of a line, and the pattern is never retried in a rematch). The memoized first
version (sql.ts's `quotedEnd` pattern) cost 27 ms on one 300k-character string of doubled quotes
(a map entry per step), Prism 1 ms; the plain scan is as fast as Prism there.

## Speed

From `check-language` (206 corpus files, 3,457,847 characters): warm 150.0 ms against Prism's
130.6 ms, ratio 1.15; cold 197.7 ms against 175.2 ms.

## For a reviewer

- `blockComment`'s early `null` (first opener without a closing line means no match) relies on
  the closing line not depending on the opener; the lazy body starts after the opener, whose last
  character is a letter, so the closing line is always a later line.
- `stringEnd` isn't memoized; if a future engine change made the greedy matcher rescan string
  bodies, the growth cases would show it.
- Corpus: 206 files: RosettaCode's AutoIt (107), 89 GitHub files from `github.json`, Prism's
  fixtures. No AutoIt files exist on this machine (`test/corpus/autoit.txt` lists none).
