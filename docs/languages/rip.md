# rip

`src/languages/rip.ts`: prism-rip.js as Obsidian loads it. No other component changes it, it
requires none, and it has no hook (`scripts/dump-grammar.ts rip 3`). Fourteen token types, one
pattern each, no inside grammars and no aliases. `comment`, `char`, `string` and `regex` are
greedy; only `regex` has a lookbehind; no pattern has a flag. Prism knows it only as `rip`. No
shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **Strings** (`("|')(?:\\.|(?!\1)[^\\\r\n])*\1`): a backslash takes any character but a line
  terminator (`.`), so `"\` before U+2028 or U+2029 is no string; an unescaped U+2028 or
  U+2029 is taken (only `\r` and `\n` end a string). The loop has no choice, so a string closes at
  its first unescaped quote or not at all.
- **Regexes** (`(^|[^/])\/(?!\/)(?:\[[^\n\r\]]*\]|\\.|[^/\\\r\n\[])+\/(?=\s*(?:$|[\r\n,.;})]))`):
  not after a `/` and not `//`; a class `[…]` may hold `/` and U+2028 but no `\r`/`\n`, and an
  unclosed `[` fails the whole regex (the third alternative excludes `[`). The closing `/` must
  be followed by spaces and then the end of the text or one of `, . ; } )`, or by spaces that
  include a `\r` or `\n` (`\s*` gives back down to it): `/a/ x` is no regex, `/a/ \n x` is. `$`
  has no `m` flag: the end of the whole text. The lookbehind character must be at `from` or later.
- **Chars** (``\B`[^\s…]\b``): no word character before the backtick, and the one character
  after it must be followed by a `\b`: `` `a `` and `` `-a `` (the `` `- `` part) are chars,
  `` `ab ``, `` `- `` (two non-word characters) and ``x`a`` are not.
- **Keywords**: `=>` and `->` anywhere (`-=>` has `=>`), the words only whole (`classes`, `iffy`,
  `Case` are references).
- **`@`** is a builtin on its own, wherever it is; `System` only as a whole word.
- **Date, time, datetime** come in that order, so a datetime is only found where the date is
  followed by `T` (a word character, so `\b` after the date fails); `12345-08-30` and
  `117:43:21` have none.
- **Numbers** (`[+-]?\b(?:\d+\.\d+|\d+)\b`): a sign is part of the number whatever comes before
  it (`a-1` gives `a`, then `-1`), `1.5x` falls back to `1` (then `.` punctuation and `5x` a
  reference: no digit start), `1x` is no number.
- **References and symbols** take any character but whitespace and `` `'",.:;#/\()<>[]{} ``,
  so `foo?`, `a-b`, `bar!` are one reference (`=` is taken too, but `punctuation` cuts it out
  first). A digit can't start one.

## Planted bugs

Each was planted alone in a copy of `rip.ts`, the suite run, and the file restored from the copy
(`cp`):

| Bug                                                                     | Caught by                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------- |
| backtracking: the regex's `\s*` doesn't give back a line break          | `regex[0]`, random tokens (all three), real files |
| lookbehind edge: the opening `/` accepted at `from` (lookbehind before) | `regex[0]`, random tokens (all three)             |
| escape rule: a string's backslash takes U+2028/U+2029                   | `string[0]`, random tokens (all three)            |
| line terminator: a string stops at U+2028/U+2029 as at `\n`             | `string[0]`, random tokens (all three)            |
| a regex class takes `\r`                                                | `regex[0]`, random tokens (all three)             |
| both quote kinds share one memo                                         | random tokens (all three)                         |
| backtracking: `1.5x` doesn't fall back to `1`                           | `number[0]`, random tokens (all three)            |
| a char's `\B` ignored (``x`a`` a char)                                  | `char[0]`, random tokens (all three), real files  |

All were caught on the first run with the pieces as committed.

A review planted seven more (a char taking any non-ASCII character, `\s` ones included; the
number's sign only after a non-word character; `}` dropped from the regex lookahead; a comment
stopping only at `\r`/`\n`; a regex body's backslash taking `\r`, U+2028 and U+2029; `finally`
lost to a keyword length limit of 6; the regex lookahead's `\s*` skipping only ASCII spaces): all
caught. The regex escape one was caught only by "on random input": the pieces had no backslash
right before a line terminator in a regex body. With `/\` + U+2028 + `/`, `/\` + U+2029 + `/;`,
`/\` + `\r/;`, `/a\` + `\r\nb/;` and `/\` + `\n/` added, `regex[0]` and all three token tests
catch it.

## Growth

`check-language` growth search: 0 or 1 of 588 inputs above 8x, a different one each run, at 6 to
10 ms. Each measured by hand at 16k / 64k / 256k characters grows about 4x per 4x: `+1"s"`
(8.1x in one run) 2.1 / 6.3 / 41 ms; a long statement piece (9.4x) 0.9 / 3.6 ms at 16k / 64k;
``'#'`ab/[a\u2028]/`` (9.1x in one run) 2.8 / 9.9 / 59 ms (Prism 4.1 ms at 4k, 12 ms at
16k); `1./[` (8.5x in the last run) 1.4 / 7.4 / 55 ms (Prism 4.4 ms at 4k, 48 ms at 16k: an
unclosed class per `/`, as `/[` below). Noise at those timings.

After the char memo (591 inputs): 2 above 8x, `/\/\\\[\]/` (8.4x, 8 ms) and `/#/` + `\n`
(8.2x, 7 ms); measured by hand at 16k / 64k / 256k, 7.2 / 8.6 / 89 ms and 7.2 / 32 / 139 ms
(about 4x per 4x on a busy machine). Noise too.

Prism is quadratic on these and ours is linear (repeated to 4k / 16k / 64k characters, ours /
Prism, one process, best of three; in `test/parity/rip.test.ts` as `growth()` cases):

| Input       | 4k           | 16k          | 64k (ours) | Why in Prism                                        |
| ----------- | ------------ | ------------ | ---------- | --------------------------------------------------- |
| `"#"`       | 3.0 / 2.9 ms | 2.1 / 41 ms  | 17 ms      | each string swallows the comment to the end of line |
| `'#'`       | 13 / 11 ms   | 3.7 / 50 ms  | 13 ms      | the same                                            |
| `/"#"/`     | 1.4 / 4.8 ms | 2.4 / 32 ms  | 23 ms      | the same, between regex attempts                    |
| `` `a'#' `` | 1.0 / 2.4 ms | 4.2 / 23 ms  | 38 ms      | the same, after a char                              |
| `'/#/'`     | 1.7 / 3.5 ms | 1.7 / 30 ms  | 10 ms      | the same                                            |
| ``a"#"`a``  | see below    |              |            | the same, before a char far away                    |
| `"\`        | 3.5 / 12 ms  | 5.5 / 179 ms | 22 ms      | each `"` scans its escapes to the end of the line   |
| `/[`        | 0.5 / 5.4 ms | 1.5 / 81 ms  | 8.5 ms     | each `/` scans an unclosed class to the end of line |
| `/[\`       | 0.5 / 4.6 ms | 1.7 / 49 ms  | 7.2 ms     | the same                                            |

``a"#"`a`` and ``a'#'`a`` (repeated: every backtick but the last is followed by `a` and a
word character, so only the last is a char) were quadratic in ours and far slower than Prism:
each rematch searched `char` again, and the search walked every failing backtick up to the last
one. 16k / 64k characters: before 1,179 / 13,282 ms, Prism 54 / 680 ms (a busy machine; the
reviewer measured 185 / 3,567 ms ours, 34 / 407 ms Prism, and 63.6 s ours at 256k). ``"#"`aa``
or ``'#'` `` repeated, with `` `a`` at the end, are the same. Whether a backtick starts a char depends on
the backtick alone, so the next char from a position is now a `memoized` scan: after the fix
66 / 167 / 735 ms at 16k / 64k / 256k (same busy machine; Prism 53 / 738 ms at 16k / 64k).
Without a char at the end, the first search finds none and the engine stops asking, which is why
`` `a'#' `` was linear before. Both are `growth()` cases now (without the memo they measure 18x and
19x per 4x).

At 256k and 1M characters `` `a'#' `` takes 70 / 296 ms and `/"#"/` 73 / 314 ms: linear.

How: string bodies and regex bodies are `memoized` scans (one memo per quote kind, one for
regexes: the scan from an iteration's start doesn't depend on where it began), a regex class's
end is three lookups (`]`, `\n`, `\r`), and every greedy matcher finds its characters with
`nextOccurrence`, and the next char from a position is memoized too (one memo). The comment
cascade costs a lookup per rematch (`nextLineEnd`).

Also probed by hand and linear in both (or linear in ours where Prism isn't): unclosed strings of
either quote before the other quote or a comment (`"'#`, `'#"`, `"#'`), regex openers before
quotes and comments (`/"`, `"/`, `/#"`, `"/#`, `/[/]#`, `/a/"#\n`), regex bodies with escapes
(`/\\`, `/[]`, `/a/ `, `/a/ \n`), `"a/b"/`, ``"`a"``, `"#" "#" x`.

## Speed

From `check-language` (80 files, 349k characters; same process, alternating):
`{"coldMs":{"ours":31.4,"prism":19.2},"warmMs":{"ours":11.8,"prism":8},"warmRatio":1.47}` (other runs:
warm 15.4 / 9.9 ms, 1.56; 16.9 / 9.8 ms, 1.73).

The first version was 3.3x slower warm: the corpus is mostly RIPscrip graphics and crash logs
(long runs of hex words), where every non-greedy pattern scans every fragment. Date, time and
datetime now jump to their `-` or `:` (`indexOf`), `@` and `System` are found by `indexOf`,
`keyword` and `number` skip whole words (only a word's start can be a `\b`), and the name classes
are tables.

## For a reviewer

- Real Rip code is thin: RosettaCode has no Rip, nothing on this machine is `*.rip`, and of the
  68 GitHub files in `test/corpus/github.json` almost none are the Rip language (RIPscrip
  graphics, rip's `deps.rip` dependency lists, Riposte scripts, maXbox crash logs). They still
  test parity on varied text; Prism's 12 fixtures are the only real Rip. `test/corpus/rip.txt`
  only says so.
- Non-greedy matchers (`symbol`, `date`, `time`, `datetime`, `builtin`) use `indexOf` on the
  fragment, as Prism's regex scans it: one scan per fragment, no rematches.
