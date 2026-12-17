# dataweave

`src/languages/dataweave.ts`: prism-dataweave.js as Obsidian loads it. No other component
modifies it, it requires no other language and it has no hook; the effective grammar
(`scripts/dump-grammar.ts dataweave 3`) is prismjs 1.30.0's file. No inside grammars, no
aliases. Greedy: `property`, `string`, `date`, both `comment` patterns, `regex`. No shared file
changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `url` `\b[A-Za-z]+:\/\/[\w/:.?=&-]+|\burn:[\w:.?=&-]+`: the scheme is the whole run of letters
  before the `:` and must start at a `\b` (`ab1http://x` has none: the run before `:` is `http`,
  after a digit). `urn://x` is a URL by the first alternative. Not greedy, so it runs on the text
  between tokens: `"x" http://a` is a URL, a URL inside a property name or string is not.
- `property` (greedy) `(?:\b\w+#)?(?:"(?:\\.|[^\\"\r\n])*"|\b\w+)(?=\s*[:@])`: a namespace
  prefix `ns#` is the whole run before `#`; when what follows it is no name, the run alone fails
  too (a `#` follows it), so `a#b#c:` is the property `b#c`. The quoted form ends at `\r`/`\n`
  but takes U+2028/U+2029 as characters, while an escape `\` + U+2028 fails it (`.`). A name is a whole `\w`
  run, digits included (`1:` is a property), before `:` or `@` after any `\s` (U+00A0 too).
- `string` (greedy) `(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1`: spans lines; a trailing `\` fails it.
- `mime-type` `\b(?:application|…|video)\/[\w+-]+`: no `\b` after the word, but the `/` gives one.
- `date` (greedy) `\|[\w:+-]+\|`: `||` is no date and spaces end it.
- `comment[0]` (greedy) `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)`: no `m` flag, so an unclosed block
  comment runs to the end of the text; `/*/` doesn't close itself. `comment[1]`
  `(^|[^\\:])\/\/.*`: no line comment after `:` (`http://`) or `\`. Being greedy, the
  lookbehind character must lie at the search position or later: a `//` right at the start of a
  fragment that isn't the text's start is skipped (`"a"//x` has no comment at that `//`).
- `regex` (greedy) `\/(?:[^\\\/\r\n]|\\[^\r\n])+\/`: one line (`\r`/`\n` only: U+2028 is a
  character, also after `\`), at least one character, so `//` is none at its first `/`. It comes
  after the comments and swallows any it overlaps (see Growth).
- `function` `\b[A-Z_]\w*(?=\s*\()` (`i` without `u`): ASCII letters or `_` first; the whole word
  (a shorter one leaves a `\w` before the lookahead). `1f(` is none.
- `number` `-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (`i`): a fraction or exponent that leaves no `\b`
  is given back whole and the integer before the `.` stands: `1.5x` and `1.5e` are `1`; `1e5x`,
  `1ex` are none. `-` belongs to the number only before a digit (`-1`, also `a-1`).
- `operator`: alternatives in order (`->` before `--?-?`, `<<` before `<=?`), so `-->` is `--`
  and `>`; `---` is one operator.

## Planted bugs

Each bug was planted alone in a copy of `dataweave.ts` (`cp` before, restored from the copy,
compared with `cmp`), and `test/parity/dataweave.test.ts` run:

| Bug                                                                                 | Caught by                                                  |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| number: no fall-back to the integer when the fraction leaves no `\b` (backtracking) | `number[0]`, random input (all three kinds)                |
| line comment: lookbehind character before the search position accepted              | `comment[1]`, random input (all three kinds)               |
| property string: `\\.` accepts U+2028/U+2029 (escape rule)                          | `property[0]`, random input (all three kinds)              |
| regex: stops at U+2028 (line-terminator rule)                                       | `regex[0]`, random input (all three kinds)                 |
| number: exponent `e` lower case only (case folding)                                 | `number[0]`, random input (all three kinds), real files    |
| one string memo for all three quote kinds                                           | random input (all three kinds), real files                 |
| url: the scheme's run of letters looked for before `from`                           | `url[0]` (matchers only: not greedy, fragments start at 0) |
| no memo for `string`'s body scan                                                    | growth: `"\` and `'\` repeated                             |
| no memo for `regex`'s body scan                                                     | growth: `/\` repeated                                      |
| no memo for `property`'s quoted-name scan                                           | growth: `"\` repeated                                      |
| property: quoted name ended by `\n` only, not `\r` (line-terminator rule)           | `property[0]`, random input (all three kinds)              |
| string: the direct scan of a short body doesn't skip the character after `\`        | `string[0]`, random input (all three kinds), real files    |
| mime-type: the direct search skips words starting with `t` (`text`)                 | `mime-type[0]`, random input (all three kinds), real files |

The `\r` bug was at first caught only by the random input with other whitespace (`\r` in place
of a space); the pieces `"a\rb":`, `"k\r":`, `"a\r\nb":` and an escaped `\r` (`"k\` + `\r` + `":`) now make `property[0]`
catch it. A review planted ten more (url: urn takes `/`; regex: `\` escapes `\r`; block comment:
`/*/` closes itself; number: exponent sign `+` only, `-` only without a word character before
it; function: lookahead skips ASCII spaces only; mime-type: no leading `\b`, `[\w+-]` as `\w`
after the `/`; date: `||` accepted): all caught.

## Growth

**Fixed** (now in `test/parity/dataweave.test.ts`, `growth`): `/a/` repeated (one line). Each
regex swallows the line comment that starts at its closing `/` (`a//…`), and the rematch reruns
the patterns before `regex` over the rest of the line, among them `url` and `mime-type`, which
scanned it character by character: 16k characters ours 946 ms, Prism 502 ms (both ~16x per 4x).
`url` now jumps from `:` to `:` and `mime-type` from one of its words to the next (by lookup):
ours 7 ms at 16k, linear; Prism stays quadratic. Also in `growth`: the memoized body scans
(`"\`, `'\`, `/\` repeated: one unclosed construct, every later opener escaped), linear in ours.

**Quadratic as in Prism** (its rematch cascades, not fixed). The growth search and hand probes
find units where a greedy match swallows a token and the rematch re-tokenizes the rest of the
line or text at every step. Ours runs Prism's algorithm and is quadratic there too; Prism is
quadratic or worse (its regexes rescan the rest at each step, so most of these are cubic).
Times in ms, ours (built package) / Prism, same process, best of two, busy machine; Prism at 16k
only where it finishes in reasonable time (the rows from `'/"` on, found in review and in the growth search after it, best of three
after the `string` and `mime-type` speed-up below; the rows above them before it):

| Unit repeated                    | 4k          | 16k             |
| -------------------------------- | ----------- | --------------- |
| `/*/`                            | 54 / 52     | 544 / 719       |
| `/**/`                           | 25 / 33     | 430 / 575       |
| `/* c */`                        | 12 / 16     | 167 / 291       |
| `"//`                            | 184 / 3,998 | 3,010 / 221,870 |
| `'//`                            | 165 / 1,797 | 2,874 / 130,132 |
| `"/*`                            | 68 / 4,332  | 1,076 / 106,945 |
| `"a"'//`                         | 59 / 1,649  | 976 / 76,676    |
| `` `/ ``                         | 106 / —     | 1,773 / 82,028  |
| `/"`                             | 109 / 4,085 | 1,691 / —       |
| `"/`                             | 108 / 3,945 | 1,773 / —       |
| `/'`                             | 103 / 1,432 | 1,828 / —       |
| `/a"/`                           | 102 / 3,253 | 1,573 / —       |
| `//"` + line break               | 82 / 1,823  | 1,297 / —       |
| `"/*/*`                          | 110 / 2,053 | 1,705 / —       |
| `/*a"/*`                         | 85 / 1,323  | 1,241 / —       |
| `/'/`                            | 173 / 2,123 | 2,773 / —       |
| ``/`/``                          | 166 / 1,880 | 2,867 / —       |
| `/\/a\/b/*`                      | 22 / —      | 359 / 27,179    |
| ``==/*/` ``                      | 14 / —      | 217 / 10,121    |
| `/*/*"a`                         | 14 / 379    | 211 / —         |
| `'/"`                            | 22 / 1,676  | 397 / —         |
| `"//'`                           | 73 / 2,967  | 1,309 / —       |
| `'"//`                           | 69 / 2,259  | 1,376 / —       |
| `` `'/ ``                        | 21 / 445    | 414 / —         |
| `text/"`                         | 22 / 664    | 284 / 30,267    |
| `application/"`                  | 6 / 96      | 51 / 5,505      |
| `*/"\// c`                       | 42 / 998    | 498 / 37,931    |
| `texts/x/*/x..y`                 | 11 / 137    | 144 / 8,941     |
| `"a"//`                          | 36 / 54     | 763 / 1,038     |
| `a:"/`                           | 43 / 41     | 710 / 811       |
| `http://"`                       | 43 / 31     | 699 / 653       |
| `"http://`                       | 41 / 33     | 635 / 842       |
| `/\|a\|/`                        | 61 / 75     | 871 / 915       |
| `/* c */\|a/a\/b/`               | 12 / 17     | 175 / 274       |
| `ab1http://x'/*` + 40 `c\n` `*/` | 11 / 8      | 66 / 76         |

The mechanism in most of them: `regex` (after the comments) and `string` (before them) overlap
tokens of the other kind. A regex `/…/` closes on the next `/` across a string or comment that
starts inside it; a line comment `//` swallows the block comments after it (`/*/` repeated: the
`*//*` junction is a `//` with `*` before it). After each swallow Prism retries every earlier
pattern on the rest, which re-matches the whole rest (every string or block comment again) and
swallows again one unit further on. Ours does the same work per step with lookups instead of
rescans, so it is quadratic where Prism is cubic. The block comment chains (`/*/`, `/**/`,
`/* c */`, where Prism is only quadratic) were 1.4x to 2.5x slower than Prism at first (each
step re-creates a token per unit of the rest, and each search went through the occurrence
lookup); the comment, regex, date and string searches now look at the next 16 characters
directly before looking up, which made them faster than Prism (table).

The rows from `"a"//` on (found in review and in the growth search after it) are quadratic in
Prism too, not cubic: there the swallow re-pairs the rest instead of rescanning it. In `"a"//`
repeated, each `//` has a `"` before it, so the line comment from the second `//` on runs to the
end of the line and swallows every string; the regex `/"a"/` (from the first `//`'s second `/`)
then overlaps that comment, the comment's rest becomes text again, the rematch matches every
string in it and the next comment swallows them again, one unit further on. `/|a|/` is the same
with dates in place of strings (as is `|2020-…|//1.5E-2`), `a:"/` with properties (`a` before
`:`) and strings, `http://"`, `"http://` and `ab1http://x'/*…*/` with strings whose quotes pair
the other way round after each regex. Ours was 1.4x to 2.2x slower than Prism on these at first
(each step matches every string of the rest again: `string` searched the three quotes by lookup
and scanned each body through `memoized`, `mime-type` searched its six words by lookup); `string`
now looks at the next 16 characters for a quote and scans a body of up to 64 characters
directly, and `mime-type` looks at the next 16 characters for its words' first letters, which
made ours as fast as Prism or faster at 16k (`"a"//` was 117 / 72 at 4k and 2,805 / 1,676 at
16k). The rest of our time is the engine's walk over the token list, as in Prism. At 64k,
`ab1http://x'/*…*/` is still 1.6x slower than Prism (947 / 598 ms): there `property` scans each
unit's words for a `:` after them at every step (Prism's regex does the same natively).

Real DataWeave rarely has a long line of these (regex literals next to strings that hold
slashes, or `/*/` chains).

Probed by hand and linear in ours (4k / 16k): `"\`, `/\`, `/a`, `"a":`, `a:`, `a#"b":`, `"|`,
`|"`, `|a|/`, `"a\n`, `'a\n/`, `x:/`, `http://`, `urn:a`, `text/a`, `/*"`, `/*//`, `|/*|`,
`'"`, `"'`, `` `" ``, `a#"b`, `"a"#`, `|'|`, `"|a|`.

## Speed

`check-language` (final run): 100 real files (57,891 characters), warm: ours 4.8 ms, Prism 2.8 ms
(ratio 1.7); cold 22.5 ms against 9.9 ms. The growth search's REVIEW (it varies a little from run to
run: units near 8x come and go) lists cascades from the table above (``/` `` is the table's `` `/ ``
from its other end, ours 1,143 ms at 16k against Prism's 62,943 ms on a busy machine; `/*/`, `/**/`,
`/* c */`, `*/"\// c`, `/* c */|a/a\/b/`, `texts/x/*/x..y`, `application/"`, `ab1http://x'/*…*/`;
Prism's 16k time for `application/"` is the growth search's), two more of the same kind that are
small at 16k and quadratic when measured larger (ours, 16k / 64k / 256k: `ns ns0
http://x.com/ns/*…*/`+backtick 16 / 216 / —, Prism 6.4x per 4x; `/` + 40 `\/` + backtick 44 / 544 /
6,119, Prism 57x per 4x: regex/string), and units that take 5 ms at 16k, whose ratio is timer noise
(linear when measured larger: `|T23:57:59|"k\"x":"k"@` 11 / 18 / 60 ms, `e1emultipart/form-data` 5 /
11 / 31 ms, and `]`, `!`, `[` repeated: 6 / 7 / 46, 1 / 5 / 42, 1 / 6 / 37 ms).
`|2020-01-01T…|//1.5E-2` (11 / 158 / 2,414 ms) is the date cascade above.

## Corpus

Thin: RosettaCode has 3 DataWeave solutions, `test/corpus/github.json` lists 86 DataWeave files
(`*.dwl` from GitHub), plus Prism's fixtures: 100 files, about 58k characters. No `.dwl`/`.dw`
files exist on this machine (searched `/nix/store`, `/usr/share`, `~` and the whole root
filesystem), so `test/corpus/dataweave.txt` is not added.

## For a reviewer

- The quadratic cascades above are recorded, not fixed: ours is quadratic where Prism is
  quadratic (block comment chains; the string, date and property mixes found in review, where
  the swallow re-pairs the rest: as fast as Prism or faster) or cubic (regex/string/comment
  mixes that rescan the rest, 10x to 100x faster than Prism). None is in `growth` (they aren't
  linear). Fixing them needs the engine (shared) to avoid Prism's rematch of the whole rest.
- `find`, `nextQuote` and `nextMimeWord` in `dataweave.ts` scan the next 16 characters before
  `nextOccurrence`, and `stringClose` scans up to 64 characters before `memoized`: constant
  factors for the cascades, not a complexity change.
- `property`'s `\b` reads the character before `from` (a greedy pattern searches the whole
  text), as the regex does.
