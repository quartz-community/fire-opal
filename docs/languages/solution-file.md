# Solution file

`src/languages/solution-file.ts`, from `prism-solution-file.js` (alias `sln`; no other component
changes it, no hook). Token types in Obsidian's order: `comment`, `string`, `object` (the three
greedy ones), `property`, `guid`, `number`, `boolean`, `operator`, `punctuation`. The `guid`
pattern is one object, used at the top level and inside `string` and `property`, as in Prism.

## Prism quirks reproduced

- **Strings end only at `\r` and `\n`** (`[^"\r\n]*`): U+2028 and U+2029 stay inside a string. A
  quote with a line break before the next quote of its kind opens nothing, and that next quote
  may open a string of its own. A string spanning U+2028 can hold an `object` name at a "line"
  start; Prism finds it inside the string token and skips it.
- **`object`** (`^([ \t]*)(?:([A-Z]\w*)\b(?=…\1End\2(?=[ \t]*$))|End[A-Z]\w*(?=[ \t]*$))`, `m`):
  - the name's first letter is upper case (no `i` flag); `End` and the name are compared
    exactly, and `\1` by content (a tab and a space are different indentation).
  - the lines between must each start with `\1` and one more space or tab, and end in `\r`, `\n`
    or `\r\n`. Every such line starts with `\1[ \t]`, which `\1End` can't, so the loop takes all
    of them and never gives any back. A line ending in U+2028 or U+2029 (where `.*` stops but
    `(?:\r\n?|\n)` can't match) or at the end of the text ends the search: no object.
  - `End<name>` may be followed only by spaces or tabs, then a line end (`$` takes U+2028 too).
  - the name alternative is tried first, so `EndFoo` is a block opener when an `EndEndFoo`
    closes it.
- **`property`** (`^([ \t]*)(?!\s)[^\r\n"#=()]*[^\s"#=()](?=\s*=)`, `m`, not greedy):
  - `^` holds at the start of every fragment, so the text after a string or comment on the same
    line can be a property (`"a" b = 1`: `b`).
  - the run crosses U+2028 and U+2029 (not in the class), but `^` holds after them too: every
    line start inside the run shares its end. Only the run's last non-space character can have
    `\s*=` after it (backtracking over a U+00A0 or a `\v` before the `=`), and `\s*` crosses line
    breaks (`a\n= b` is a property `a`) but not the fragment's end.
- **`number`** (`\b\d+(?:\.\d+)*\b`): backtracking drops `.digits` groups from the end until a
  `\b` holds (`1.2a` gives `1`, `1.2.3a` gives `1.2`); a digit run followed by a letter has no
  match at all.
- **`guid`** folds ASCII case only (`i` without `u`).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                     | Caught by                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `number` keeps the last `.digits` group before a letter (backtracking)  | `number[0]`, random input (all three kinds), `sln`                                                                                                                                                                                                   |
| `object`'s indentation may start before `from` (lookbehind edge)        | `object[0]` only (in a tokenize a search never starts inside an indentation)                                                                                                                                                                         |
| `object` takes U+2028 as a line break after its lines (line terminator) | `object[0]`, random input (all three kinds), `sln`                                                                                                                                                                                                   |
| `object`'s first letter folds case (case folding)                       | first nothing; after adding lower-case blocks (`foo\nEndfoo`, …) as pieces `object[0]` and random input (all)                                                                                                                                        |
| `\r` doesn't end a string (line terminator)                             | `string[0]`, random input (all three kinds), `sln`                                                                                                                                                                                                   |
| `property` gives back only spaces and tabs, not U+00A0 (backtracking)   | `property[0]`, random input (all three kinds), `sln`                                                                                                                                                                                                 |
| `object` compares `\1` by length, not by content (tab vs space)         | `object[0]`, random input (all three kinds), `sln`                                                                                                                                                                                                   |
| `guid`'s hex class takes a lower-case `g` (`a-g`), found by review      | first nothing (the only non-hex guid piece had `G`); after adding `…294g}`, `{g…`, `-8b4g-` and `` ` ``/`@` pieces: `guid[0]`, `string[0] > guid[0]`, `property[0] > guid[0]`, random input (all three kinds), `sln`; also ``a-f→`-f`` and `A-F→@-G` |

## Growth

`check-language`'s growth search: 1 of 538 inputs over 8x (9.1x at 8 ms):
`\nEndFooFoo\nEndFoo        'a"b'`. Measured again (ms, best of 3, at 16k / 64k / 256k / 1M
characters): ours 4.3 / 3.7 / 19.2 / 87.8, Prism 2.5 / 1.4 / 10.0. Linear, with the same step
from 64k to 256k in Prism (allocation). After the review's pieces (549 inputs, on a machine under load 20+),
single runs flagged 1 to 9 inputs at 5 to 12 ms; each measured linear by hand at 16k / 64k /
256k / 1M (for example `# c\n\tFoo\n \tBar\n\tEndFoo`: 5.8 / 19.5 / 67.5 / 351 ms).

Probed by hand (ms at 4k / 16k / 64k; ours on to 256k / 1M where Prism is quadratic). These four
are the growth cases in `test/parity/solution-file.test.ts`:

| Unit   | Ours 4k / 16k / 64k (256k / 1M) | Prism 4k / 16k / 64k | Why Prism is quadratic                                                                                   |
| ------ | ------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| `"#"`  | 2.5 / 5.9 / 44.9 (236 / 933)    | 8.0 / 46.6 / 734.1   | each string swallows the comment that starts inside it; the rematch runs `#.*` over the rest of the line |
| `'#'`  | 3.1 / 9.8 / 75.8 (197 / 665)    | 3.5 / 44.2 / 677.1   | the same                                                                                                 |
| `a `   | 0.1 / 0.6 / 2.3                 | 40.4 / 584.6 / 9768  | `property`'s run crosses U+2028, `^` doesn't: every line start scans the same run to the end             |
| `Foo ` | 0.7 / 2.9 / 11.0                | 14.8 / 246.0 / 4441  | the same (`object` fails at once: its `.*` stops at U+2028)                                              |

Ours: the comment's line end is scanned for up to 256 characters, then looked up
(`nextLineEnd`); a property that fails jumps past the run's end (every line start inside it
fails alike).

Other units probed, linear in both (some faster in Prism, all linear in ours to 1M): unclosed
strings `"\n`, `#"\n"`, `"#"\n`, `" "#`, `"a Foo"\n`, unclosed blocks `Foo\n\t`,
`A\n `, `\tFoo\n`, `Foo\r`, `Foo\n\tEndBar\n`, `Foo\n\t"#"\n`, `Foo"#"\nEndFoo\n`, `Foo\n\t#\n`,
`a b(`, `a = `, `1.1a`, `{`. On texts with no tokens (`"\n`, `Foo\n\t`) Prism's single
failing regex run is faster than our per-line loops (64k: 1.1 against 12.5 ms); both linear.

An independent review probed 47 more units at 4k / 16k / 64k, among them cascades that mix quote
kinds (`"'#'`, `"#"'#'`, `"#'#"`, `'"#"`, U+2028 with `"#"`): all linear in ours to 1M (3.4 to
5.5x per 4x), quadratic in Prism by the `"#"` mechanism above (`"'#'` at 64k: Prism 370 ms,
ours 95 ms).

`object`'s search for a block's `End` line scans the block's lines once per enclosing opener (as
Prism does): linear times the nesting depth. A repeated unit can't make the depth grow, so the
growth search can't reach it; deep indentation ladders would be O(n·depth) in both.

Measured (ms, d nested `Foo` lines indented 0…d-1 spaces, with or without the matching `EndFoo`
lines; n grows as d², the work as d³ = n^1.5 in both):

| Ladder   | d = 100 / 200 / 400 / 800 (chars at 400) | Ours                  | Prism            |
| -------- | ---------------------------------------- | --------------------- | ---------------- |
| closed   | 11k / 42k / 164k / 648k                  | 19 / 27 / 403 / 3381  | 1.4 / 9.9 / 36.5 |
| unclosed | 5k / 21k / 81k / 323k                    | 3.1 / 19 / 208 / 1473 | 1.0 / 6.4 / 56   |

Same growth as Prism, 3 to 10x slower (a loaded machine: noisy). Almost all of it is
`blockCloses` scanning each deeper line char by char. Taking the line ends from the line-end
table instead (`nextLineEnd`) made ladders 3 to 4x faster (closed 400: 63 ms, unclosed 800:
330 ms), but cost real files 0.2 to 0.35 in the warm ratio (A/B, alternating runs: 1.75 → 1.95,
1.52 → 1.87): a binary search per line loses to scanning the short lines of a `Global` section,
and a 128-character scan before the lookup was no better. Real files nest three or four deep, so
the scan stays.

## Speed

`check-language` (173 files, 1,738,905 characters): cold ours 163.2 ms / Prism 112.3 ms, warm
96.8 / 53.4 ms (ratio 1.81). Final run: cold 103.6 / 43.0 ms, warm 53.3 / 32.2 ms (ratio 1.65; growth
search 0 of 538 over 8x). The first version measured 2.32; three changes brought it under 2:
the comment's line end by a short scan before the lookup (most files have one `#` comment, and
building the line-end table for it was a pass over the whole file), `object`'s and `property`'s
line ends by plain scans (each line is scanned once per call), and `number`, `boolean` and
`operator` jumping to their first character.

## For a reviewer

- RosettaCode has no solution files. The corpus is 150 GitHub files, Prism's fixtures and 17
  distinct `.sln` files from this machine (zlib, libpng, freetype, imgui, a NixOS dotnet
  wrapper, a Steamworks SDK sample), all of them Visual Studio's own layout; what's unusual
  (U+2028, tabs against spaces) comes from the fuzz pieces.
- Most of the remaining time is the engine's own (`matchGrammar`, `finish`): per pass about
  200,000 `punctuation` and 150,000 `operator` calls on short fragments.
