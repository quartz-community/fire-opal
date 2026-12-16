# Makefile

`src/languages/makefile.ts`, from `prism-makefile.js` (no other component changes it, no hook,
no other language inside). Token types in Obsidian's order: `comment` (lookbehind), `string`
(greedy), `builtin-target` (alias `builtin`), `target` (alias `symbol`, `m` flag, inside:
`variable`), `variable`, `keyword`, `function` (lookbehind), `operator`, `punctuation`. `string`
is the only greedy pattern, so a rematch only ever retries `comment`.

## Prism quirks reproduced

- **Comment and string bodies are chains of units with one choice each**:
  `\\(?:\r\n|[\s\S])` or a character other than `\`, CR, LF (and the quote). A backslash before
  CR LF takes both; a backslash escapes any character, U+2028 included, and U+2028 is an ordinary
  body character anyway. So a CR, LF or quote is escaped exactly when an odd run of backslashes
  ends right before it (the units reach the first backslash of each run). The matchers jump from
  CR/LF/quote to the next by lookup and check that parity backwards.
- **A comment's last backslash**: at the end of the text (or of the fragment a rematch gives
  `comment`) a backslash the units reach has nothing to escape, so the comment ends before it
  (`#a\` is the comment `#a`; `#a\\` keeps both).
- **`comment`'s `^` is without `m`**: a `#` at the start of a fragment (after a string token)
  starts a comment even after a `\` in the whole text; elsewhere `\#` is not one.
- **A string fails at a CR, LF or the end**, never by giving back (an escaped quote is no unit
  start): `"a\"` alone is no string, `"a\"b"` is one.
- **`builtin-target`'s `[^:#=\s]+` can only end at its longest**: an earlier end is followed by a
  run character, never by `\s*:`. `[A-Z]` without `i`: `.phony:` is no builtin target (at a line start
  it is a `target`).
- **`target`**: from a line start (`m`: also after U+2028/U+2029 and at the start of every
  fragment), a blank run `[ \t]+` is taken whole or not at all (giving one back leaves a blank,
  which `(?![\s:])` rejects), and only the longest run of units can be followed by
  `\s*:(?!=)`: an earlier stop is followed by a unit character (neither `\s` nor `:`). `\s*`
  crosses line breaks (`a\n:` is the target `a`) and U+00A0 (`a :` too), while U+00A0 ends
  the units. `a :=` and `a=` are no targets; in `a #b:` the comment takes `#b:` first.
- **`variable`'s `\$+` is taken whole**: giving a `$` back leaves a `$` next, which no
  alternative accepts, so a failing run fails from every `$` in it (`$$ ` has no variable).
  `[^(){}:#=\s]+` accepts `$` (`$a$b` is one variable). `target`'s inner `variable` lacks the
  automatic-variable alternative `\([@*%<^+?][DF]\)`, and `(?=[({])` gives a token of the `$`s
  alone.
- **`keyword`**: `-include\b` at `i` comes before `include` at `i + 1`, and needs no `\b`
  before it: `x-include` has the keyword `-include`; `-includex` has none.
- **`function`**: the alternatives are tried in order, each with `(?=[ \t])`, so `(or ` and
  `(origin `, `(filter ` and `(filter-out `, `(word `, `(words `, `(wordlist ` each find theirs;
  `(sort\n` is no function (a line break is not `[ \t]`).
- **`operator`**: `(?:::|[?:+!])?=` tries `::` first, so `:::=` is `:` then `::=`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                   | Caught by                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| escape rule: `\` before CR LF takes only the CR                                       | `comment[0]`, `string[0]`, random input (all three kinds)     |
| lookbehind edge: `comment`'s `[^\\]` may start one before `from`                      | `comment[0]`                                                  |
| case folding: `builtin-target`'s `[A-Z]` also accepts `a-z`                           | `builtin-target[0]`, random input, real files                 |
| backtracking: `function` stops at the first name that is a prefix (`or` for `origin`) | `function[0]`, random input                                   |
| line terminator: `target` sees no line start after U+2028                             | `target[0]`                                                   |
| backtracking: `target` takes a blank run followed by `:`                              | `target[0]`, random input, real files                         |
| a rematch fragment's last backslash kept in the comment                               | `comment[0]`, random input, long random input                 |
| both quote kinds share one memo                                                       | long random input                                             |
| `builtin-target`'s `[A-Z]` widened to `[`, or to `@`                                  | `builtin-target[0]`, random input                             |
| `-include` without its `\b`                                                           | `keyword[0]`, random input, real files                        |
| automatic variables `$(@F)` etc. without `F`                                          | `variable[0]`, random input, real files                       |
| (growth) the comment/string scans not memoized                                        | three of the `growth` cases in `test/parity/makefile.test.ts` |

## Growth

`check-language`'s growth search: 0 of 600 inputs grow faster than 8x. Repeat units probed by
hand (best of 3, ms; built package against the oracle):

| Unit       | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ---------- | ------------------- | -------------- |
| `"#"`      | 3.29 / 5.38 / 18.81 | 4.73 / 44.75   |
| `"#\`      | 1.58 / 2.18 / 10.86 | 7.32 / 120.38  |
| `"#\\x"`   | 0.53 / 2.25 / 8.53  | 1.15 / 18.32   |
| `"a\`      | 1.54 / 2.70 / 10.03 | 8.01 / 117.08  |
| `'a\"`     | 0.95 / 2.25 / 11.34 | 3.48 / 48.37   |
| `.Aa`      | 0.90 / 3.20 / 12.34 | 8.69 / 135.68  |
| `.A.A`     | 1.85 / 4.35 / 21.73 | 12.06 / 195.23 |
| `\"`       | 0.88 / 3.02 / 14.23 | 9.90 / 149.18  |
| `"#"'#'`   | 2.77 / 3.65 / 15.33 | 3.63 / 37.08   |
| `'#"#'`    | 0.47 / 1.86 / 9.53  | 1.54 / 21.69   |
| `$$$$$`    | 0.21 / 0.76 / 2.21  | 38.39 / 592.44 |
| `"\#`      | 0.98 / 3.98 / 10.57 | 0.64 / 0.69    |
| `"#\` + LF | 0.34 / 1.22 / 5.36  | 0.01 / 0.03    |
| `.Aa `     | 0.52 / 1.09 / 2.71  | 0.04 / 0.16    |
| `a  `      | 0.20 / 0.73 / 3.63  | 0.04 / 0.16    |

Prism is quadratic on the first eleven (10x to 16x per 4x), linear here. All but `"#"'#'` and
`'#"#'` (variants of `"#"`) are `growth` cases in `test/parity/makefile.test.ts`:

- `"#"`, `"#\`, `"#\\x"`, `"#"'#'`, `'#"#'`: a rematch cascade (each string swallows the
  comment that starts inside it; the rematch runs `comment` from the next `#` to the end of the
  line again). The comment body's end is memoized on the whole text (`located`), with the
  fragment's end mapped back.
- `"a\`, `'a\"`, `\"`: every later quote is escaped, so each quote's string runs to the end of
  the line and fails. Memoized per quote kind.
- `.Aa`, `.A.A`: `[^:#=\s]+` from every `.` runs to the end. Memoized on the whole text.
- `$$$$$`: `\$+` retried from every `$` of a run. Ours skips the run.

The comment and string scans step from one CR/LF/quote to the next by lookup, so each step costs
about a memo lookup; they record from their second step (`memoizedJumps`, a copy of
`memoized` with a different threshold) instead of after 64, which made `"a\` 15x faster at 64k
(155 ms to 10 ms). The remaining slow-but-linear inputs (`"#\` + LF, `"\#`, `.Aa `) are native
regex speed against JavaScript loops and Map memos on one long line.

## Speed

From `check-language` (250 corpus files, 1,102,775 characters):
`warmMs {"ours":35.5,"prism":24.3}`, ratio 1.46; cold 67.2 ms against 36.7 ms.

## For a reviewer

- `memoizedJumps` duplicates `memoized` from `core/textindex.ts` with a threshold of 1 step
  instead of 64 (no shared file changed). If more languages need it, a threshold parameter on
  `memoized` would replace it.
- `commentBodyEnd` maps a whole-text scan back to a rematch fragment: an end past the fragment
  is the fragment's end, less a last backslash that an odd run makes an escape start (planted
  bug "fragment's last backslash" shows the suite reaches it).
- The corpus is 250 distinct (by content) files from `/nix/store` and `~`: `Makefile`,
  `GNUmakefile`, `makefile`, `*.mk`, `*.mak`, `Makefile.in`, all under 60 KB.
