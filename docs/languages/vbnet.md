# VB.NET

`src/languages/vbnet.ts`, from `prism-vbnet.js` (`Prism.languages.extend('basic', …)`: BASIC's
`comment`, `string`, `keyword` and `punctuation` replaced) and `prism-xml-doc.js`, which inserts
`doc-comment` (`'''` lines with markup's `tag` inside, alias `comment`) before `comment`. No hook.
Token types in Obsidian's order: `doc-comment` (greedy), `comment` (`(?:!|REM\b).+` with the inner
`keyword` `^REM`, then `'` comments, greedy), `string` (greedy), `number`, `keyword`, `function`,
`operator`, `punctuation`.

Reused: BASIC's `number` matcher, `FUNCTIONS` list and `lower`/`startsWithI`
(`src/languages/basic.ts` exports them), BASIC's inner grammar of `comment[0]` (`{ keyword: ^REM }`;
Prism's copy is alike, the suite checks it) and markup's `tag` pattern inside `doc-comment`. VB.NET
has its own matchers for the rest: `comment[0]` (BASIC's regex, searched on the whole text: see
"Growth"), `string` (a different regex), `keyword` (a different list plus the `#` directives), and
`function` and `operator` (BASIC's regexes; ours try only the alternatives whose first word has
the length of the word at hand, grouped by first letter and length, instead of every alternative
with that first letter: see "Speed"). No shared file was changed.

## Prism quirks reproduced

- **`comment[0]` is BASIC's** `(?:!|REM\b).+`: `REM` has no `\b` before it (`FOREM x` holds the
  comment `REM x`), needs a `\b` after it (`REMARK` is none, `REM$` is) and at least one
  character of the line after `!` or `REM`. It is not greedy, so it runs on the fragments
  between tokens and stops at their edges.
- **`'` comments** `(^|[^\\:])'.*` (greedy, lookbehind): a `'` after `\` or `:` starts no
  comment (`a:'b`, `\'`); the next `'` may (`:''x` is the comment `'x`). The lookbehind character
  must lie at or after the search's start (greedy patterns search the whole text from a fragment's
  start), and a line break satisfies it.
- **Strings** `(^|[^"])"(?:""|[^"])*"(?!")` (greedy, lookbehind): unlike BASIC's, any character
  (line breaks too) goes inside. The loop takes doubled quotes, so a string closes at the first
  single `"`. An unclosed string has no match from that quote: no iteration given back helps (a
  doubled quote's first half is followed by its second, which the `(?!")` refuses). The next
  quote is tried, but not one right after a `"` (the lookbehind): `"a""` has the string `""` at 2
  (after `a`), and `"x"""` is one string.
- **Keywords**: `(?:\b(?:ADDHANDLER|…|XOR)|\B(?:#CONST|#ELSE|#ELSEIF|#END|#IF))(?:\$|\b)` (i). A
  `#` directive needs `\B` before it: as `#` is no word character, no word character before it
  (`a#IF` and `1#IF` have none, `)#IF` and `##IF` do). `#ELSE` loses to `#ELSEIF` only through
  the tail; `#IF$` takes the `$`; `#Region` is no keyword. Optional groups are tried with the
  space first (`FOR EACH`, `ON ERROR`, `SELECT CASE`, `OPTION BASE`, `CALL ABSOLUTE`); `ON COMMON`
  is `ON` then `COMMON`. `AND`, `OR`, `NOT`, `XOR` are keywords now (they come before
  `operator`), `EQV` and `IMP` stay operators.
- **`/i` without `u`** folds only ASCII letters: `DEFİNT`, `LOCK` with a Kelvin sign, `#İF` are not
  keywords.
- `punctuation` adds `{` and `}` to BASIC's.

## Planted bugs (recipe step 5)

Each planted alone into a saved copy of the module, restored with `cp`:

| Bug                                                                                      | Caught by                                                    |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| a string closes at any quote (doubled quotes not taken: escape rule, backtracking)       | `string[0]`, random input (all kinds), real files            |
| `'` comment's lookbehind may lie before the search start (`q >= from`: lookbehind edge)  | `comment[1]`, random input (all kinds)                       |
| string opener allowed right after a `"` (lookbehind `[^"]` dropped)                      | `string[0]`, random input (all kinds)                        |
| `#` directives without the `\B` (a word character before `#` allowed)                    | `keyword[0]`, random input (all kinds)                       |
| keywords compared with `toLowerCase` (Unicode case folding: the Kelvin sign as `k`)      | `keyword[0]`, random input (all kinds)                       |
| only `\n` ends the line for `!`/`REM`'s required character (U+2028, `\r` accepted)       | `comment[0]`, random input (all kinds)                       |
| the comment search's cached result reused for a search that starts before the cached one | random input, random input with other whitespace, long input |
| a comment start whose body lies at the fragment's end accepted (on the whole text)       | random input (all kinds), real files                         |

The case-folding plant was first planted in the per-first-letter version (caught at once). In
the final version, which tries only alternatives whose first word has the word's length, it
survived: a non-ASCII letter is no word character, so it ends the word and can't be inside an
alternative's first word. It can only matter after a space, and the only such alternative with a
letter Unicode folds to ASCII is `ON KEY` (`ON` + Kelvin sign + `EY`): that piece was added, and
the plant is caught since. The rest were caught on the first run.

## Growth

`check-language`'s growth search: the first run reported `"'`, ` "'`, `"'#IF$` and
`DirectCastISNOTſ"'` (ours 12x to 21x, Prism 5x to 11.5x per 4x). Cause: each string `"'"`
swallows the greedy `'` comment that runs to the end of the line, and Prism rematches the rest
after the string; `comment[0]` (not greedy) then runs on every new rest fragment and, finding no
`!` or `REM`, scanned to its end every time. Prism's own regex does the same scan (native, so it
is quadratic with a smaller constant). Fixed: `comment[0]` searches the text the fragment is part
of (`located`) and keeps the last search's start and result in a memo of that text (where the
next comment starts doesn't depend on where the search starts, so a search from between them has
that result); a start whose body lies past the fragment's end is no match in the fragment, nor is
any later one. A first version memoized the scan per position with `memoized`: linear, but its
map of one entry per character made the corpus 4x slower (warm ratio 7.7); the single cached pair
costs nothing.

After the fix, runs of the search reported only one-line units at 5 to 13 ms each time (`-`,
`:'`, `End Module\n`, `REMARK+SELECT`, `#Next`, `String>`, `x"!"MID$"x"""`, a different set
each run); measured again at 16k/64k/256k they are linear (timer and garbage-collector noise at
the small sizes). The final runs: 0 of 650, then 1 of 650: `1e''' <unclosed` (ours 8.7x at 9 ms,
Prism 19.8x), linear here (16k/64k/256k: 10.2/23.1/82.6 ms) and quadratic in Prism (59.5/888.2
ms at 16k/64k), the same markup `tag` cause as `''' <a href="` below; it is a `growth` case too.

Repeat units probed by hand with the final version (best of 3, ms, ours from the built package
/ Prism, a busy machine; mixed openers: string before tick comment, doc comment before string,
unclosed strings, quote runs, comments inside strings):

| Unit            | 4k          | 16k        | 64k          |
| --------------- | ----------- | ---------- | ------------ |
| `"'`            | 16.7 / 12.0 | 5.1 / 91.0 | 23.9 / 1,084 |
| ` "'`           | 1.0 / 10.7  | 6.0 / 69.2 | 14.4 / 829.0 |
| `"'#IF$`        | 1.4 / 2.6   | 2.8 / 22.8 | 6.3 / 368.3  |
| `"'r`           | 1.9 / 3.0   | 3.5 / 74.0 | 15.7 / 783.2 |
| `"!"'`          | 3.5 / 7.9   | 6.6 / 72.9 | 30.2 / 1,536 |
| `x"'"`          | 0.7 / 4.5   | 2.6 / 66.2 | 18.0 / 1,291 |
| `"""'`          | 0.5 / 2.7   | 2.0 / 31.4 | 11.8 / 516.1 |
| `''' <a href="` | 2.0 / 2.2   | 5.2 / 41.8 | 21.9 / 733.7 |
| `x"!"MID$"x"""` | 2.5 / 3.0   | 2.4 / 20.5 | 10.1 / 392.4 |
| `"'''\n`        | 1.1 / 0.8   | 4.8 / 2.1  | 28.7 / 36.7  |
| `"\n'`          | 1.2 / 0.8   | 5.5 / 3.2  | 21.3 / 13.4  |
| `"a""`          | 0.2 / 0.3   | 1.3 / 0.5  | 3.9 / 2.7    |
| `"a\n''' <b>\n` | 2.6 / 2.3   | 3.6 / 4.2  | 13.8 / 40.3  |
| `'""\n`         | 0.8 / 0.6   | 3.3 / 2.4  | 13.5 / 9.9   |
| `":'`           | 0.4 / 0.2   | 1.3 / 0.9  | 8.7 / 6.7    |
| `"\'`           | 0.3 / 0.2   | 2.2 / 1.3  | 10.5 / 4.4   |

(The 4k figure of `"'` is warm-up noise; the 16k/64k ones are linear.)

**Quadratic in Prism, linear here**: the rows from `"'` to `x"!"MID$"x"""` (rematch cascades:
strings swallowing `'` and `!` comments to the end of the line, each rest rematched; and
`''' <a href="`, where Prism's markup `tag` regex, inside the one doc comment, tries every `<` and
scans the rest of the line from each). Six of them (and `1e''' <unclosed`) are `growth` cases in
`test/parity/vbnet.test.ts`; with the plain per-fragment search planted back, three of the four `'`-comment cascades fail (15x to 19x per 4x).

The string body scan (`stringClose`) is memoized on the whole text (`memoized`, jumping from quote
to quote with `nextOccurrence`): scans from different openers join at the next quote, so a text
of unclosed openers (`"a""` repeated) is linear.

## Speed

From `check-language` (262 corpus files, 1,738,894 characters):
`{"coldMs":{"ours":161.5,"prism":124.6},"warmMs":{"ours":91.9,"prism":57.7},"warmRatio":1.59}`. The last runs on a busy machine gave warm ratios 1.74 and 1.85
(`{"ours":119.3,"prism":64.6}`).
Before the word matchers were grouped by length (each word start tried every alternative with
its first letter: about 30 for `c`, with BASIC's `function` and `operator` matchers) the warm ratio
was 2.0 to 2.25; the profile had `keyword`, `function` and `operator` on top.

On one-line inputs with nothing to match (`Partial`, `ON COM` repeated) Prism's native regex
scans are faster per character than our loops (each matcher walks the text), up to ~7x, linear
for both.

## For a reviewer

- **Corpus**: RosettaCode has no `vbnet` mapping in `test/corpus/rosetta.json` (fetch-corpus: "no
  RosettaCode language for: vbnet"), so `test/corpus/vbnet.txt` lists the 133 RosettaCode
  _Visual Basic_ solutions already fetched (for `visual-basic`) into the main checkout's
  `.corpus/` (VB6 and VB.NET mixed) and 3 local VBScript files; with the 121 GitHub files and
  Prism's fixtures, 262 files. Those `.corpus` paths exist only on this machine (missing ones are
  skipped elsewhere). RosettaCode's _Visual-Basic-.NET_ category would be the better source.
- The comment search's cache is a pair in a `memo` map under keys -1 and -2 (the last search's
  start and result), not a per-position memo: a search going backwards rescans.
- `KEYWORDS` was generated from the regex (optional groups spelled out, the longer choice first)
  and checked against Prism by `keyword[0]`.
