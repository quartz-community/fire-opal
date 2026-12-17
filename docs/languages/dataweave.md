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
only where it finishes in reasonable time:

| Unit repeated      | 4k          | 16k             |
| ------------------ | ----------- | --------------- |
| `/*/`              | 54 / 52     | 544 / 719       |
| `/**/`             | 25 / 33     | 430 / 575       |
| `/* c */`          | 12 / 16     | 167 / 291       |
| `"//`              | 184 / 3,998 | 3,010 / 221,870 |
| `'//`              | 165 / 1,797 | 2,874 / 130,132 |
| `"/*`              | 68 / 4,332  | 1,076 / 106,945 |
| `"a"'//`           | 59 / 1,649  | 976 / 76,676    |
| `` `/ ``           | 106 / —     | 1,773 / 82,028  |
| `/"`               | 109 / 4,085 | 1,691 / —       |
| `"/`               | 108 / 3,945 | 1,773 / —       |
| `/'`               | 103 / 1,432 | 1,828 / —       |
| `/a"/`             | 102 / 3,253 | 1,573 / —       |
| `//"` + line break | 82 / 1,823  | 1,297 / —       |
| `"/*/*`            | 110 / 2,053 | 1,705 / —       |
| `/*a"/*`           | 85 / 1,323  | 1,241 / —       |
| `/'/`              | 173 / 2,123 | 2,773 / —       |
| ``/`/``            | 166 / 1,880 | 2,867 / —       |
| `/\/a\/b/*`        | 22 / —      | 359 / 27,179    |
| ``==/*/` ``        | 14 / —      | 217 / 10,121    |
| `/*/*"a`           | 14 / 379    | 211 / —         |

The mechanism in all of them: `regex` (after the comments) and `string` (before them) overlap
tokens of the other kind. A regex `/…/` closes on the next `/` across a string or comment that
starts inside it; a line comment `//` swallows the block comments after it (`/*/` repeated: the
`*//*` junction is a `//` with `*` before it). After each swallow Prism retries every earlier
pattern on the rest, which re-matches the whole rest (every string or block comment again) and
swallows again one unit further on. Ours does the same work per step with lookups instead of
rescans, so it is quadratic where Prism is cubic. The block comment chains (`/*/`, `/**/`,
`/* c */`, where Prism is only quadratic) were 1.4x to 2.5x slower than Prism at first (each
step re-creates a token per unit of the rest, and each search went through the occurrence
lookup); the comment, regex, date and string searches now look at the next 16 characters
directly before looking up, which made them faster than Prism (table). Real DataWeave rarely has
a long line of these (regex literals next to strings that hold slashes, or `/*/` chains).

Probed by hand and linear in ours (4k / 16k): `"\`, `/\`, `/a`, `"a":`, `a:`, `a#"b":`, `"|`,
`|"`, `|a|/`, `"a\n`, `'a\n/`, `x:/`, `http://`, `urn:a`, `text/a`, `/*"`, `/*//`, `|/*|`,
`'"`, `"'`, `` `" ``, `a#"b`, `"a"#`, `|'|`, `"|a|`.

## Speed

`check-language` (final run): 100 real files (57,891 characters), warm: ours 4.5 ms, Prism
2.9 ms (ratio 1.55); cold 22.7 ms against 10.2 ms. The growth search's REVIEW lists five
cascades from the table above (`/*/`, `/**/`, `/\/a\/b/*`, ``==/*/` ``, `/* c */`).

## Corpus

Thin: RosettaCode has 3 DataWeave solutions, `test/corpus/github.json` lists 86 DataWeave files
(`*.dwl` from GitHub), plus Prism's fixtures: 100 files, about 58k characters. No `.dwl`/`.dw`
files exist on this machine (searched `/nix/store`, `/usr/share`, `~` and the whole root
filesystem), so `test/corpus/dataweave.txt` is not added.

## For a reviewer

- The quadratic cascades above are recorded, not fixed: ours is quadratic where Prism is
  quadratic (block comment chains, now faster than Prism) or cubic (regex/string/comment
  mixes, 10x to 70x faster than Prism). None is in `growth` (they aren't linear).
- `find` in `dataweave.ts` scans the next 16 characters before `nextOccurrence`: a constant
  factor for the cascades, not a complexity change.
- `property`'s `\b` reads the character before `from` (a greedy pattern searches the whole
  text), as the regex does.
