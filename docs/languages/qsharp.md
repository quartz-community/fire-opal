# Q#

`src/languages/qsharp.ts`: prism-qsharp.js, clike extended, with `interpolation-string` inserted
before `string` and `range` before `number`. Obsidian's effective grammar
(`npx tsx scripts/dump-grammar.ts qsharp 3`) has 11 token types; no other component changes it.
`boolean` and `function` are clike's matchers (Q#'s copies are clike's regexes); every other
pattern is Q#'s own. `qs` is an alias. The keyword lists are `KEYWORD_KINDS`, prism-qsharp.js's
strings word for word; a test rebuilds Prism's keyword regex from them and compares the source.

## How the patterns are reproduced

| Pattern                          | Regex (shortened)                                                      | Here                                                      |
| -------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------- |
| `comment`                        | `\/\/.*` (not greedy, unlike clike's)                                  | `//` by `indexOf`, the line end by lookup                 |
| `interpolation-string`           | `\$"(?:\\.\|INTERP\|[^\\"{])*"` (greedy)                               | `$"` by lookup, body memoized (`qsharp-istring`)          |
| `… > interpolation`              | `((?:^\|[^\\])(?:\\\\)*)INTERP`                                        | an even backslash run before the `{`                      |
| `… > interpolation > …`          | `^\{\|\}$`, `[\s\S]+` (Q# inside, `language-qsharp`)                   | the text's first `{`, last `}`; the rest                  |
| `string`                         | `(^\|[^$\\])"(?:\\.\|[^\\"])*"` (greedy)                               | `"` by lookup, body from `\` to `\` by lookup, memoized   |
| `class-name[0]`, `class-name[1]` | `(\b(?:as\|open)\s+)QN(?=\s*(?:;\|as\b))`, `namespace … (?=\s*\{)`     | `nameAfter`: keyword at a word start, then the chain      |
| `number`                         | `(?:\b0(?:x…\|b…\|o…)\|(?:\B\.\d+\|\b\d+(?:\.\d*)?)(?:e…)?)l?\b` (`i`) | `decimalEnd`, `exponentSuffixEnd`, `suffixEnd`            |
| `operator`                       | 15 alternatives, `\band=` … `[*\/+\-^=!%]=?`                           | `operatorLength`: the alternatives in order per character |

INTERP is `\{(?:[^"{}]|STRING|<<self>>)*\}` with `nested(…, 2)`: four levels of braces, the
fourth holding no `{` (`interpolationEnd`, memoized per level). Every element of the bodies
(string, interpolated string, interpolation) starts with a different character and none with the
closing one, so each body has exactly one way to end: an inner string or brace that doesn't close
leaves nothing that giving back could close. The class names' qualified name likewise has one
way to match per segment, and giving segments back can't help: after every segment but the last
comes `\s*\.`, where neither lookahead (`;`, `as`, `{`) holds (the planted "no give-back" bug
below is equivalent for that reason, and the give-back is not in the code).

## Prism's behaviour reproduced

- **Strings span lines**: `[^\\"]` takes line breaks, so `"a⏎b"` is one string; only a
  backslash followed by a line terminator (`\n`, `\r`, U+2028, U+2029: `\\.`) or the end ends one
  unclosed. The same holds for `$"…"` and the strings inside interpolations.
- **`$` before a quote**: `"…"` needs `^` or a character other than `$` and `\` before its quote
  (at the search start or later, as the pattern is greedy), so `$"a{` (an interpolated string
  that doesn't close) is no string at all, and `\"a"` neither (the second quote's string doesn't
  close).
- **Inside interpolations a backslash is an ordinary character** (`[^"{}]`): `$"{x\}"` closes
  the interpolation at `}`; `{` after an odd run of backslashes is no interpolation (`\{x}`),
  after an even one it is (`\\{x}`).
- **Interpolation braces** are `^\{|\}$` on fragments: in `$"{{a}}"` the second `{` is
  punctuation of the interpolation too (it starts the fragment left after the first one), and
  the expression is `a}`.
- **Five levels of braces** (`$"{{{{{a}}}}}"`) are no interpolation, so the whole `$"` fails
  (its braces are plain punctuation, and its closing `"` starts a string only if a later quote
  closes it).
- **Numbers**: `1.5x` is `1.` (the fraction gives its digits back until `.` meets a word
  character at a `\b`); `1.e5x` is `1.` too; `0x1g` is nothing; `0b12` is nothing (the radix
  alternative fails, and `0` is followed by a word character); `1l`, `0XaBL`, `1.5L` keep the
  suffix (`i` flag, ASCII folding only); `.5` needs no word character before it (`a.5` gives `5`).
- **Operators**: `w/` and `w/=` match inside words (`aw/` has the operator `w/`); `and`, `or`,
  `not` need a `\b` before and (except `and=`, `or=`) after; `|`, `&`, `~`, `<`, `>` alone are no
  operator.
- **`comment` is not greedy** in Q# (clike's two greedy comments are replaced by `\/\/.*`), so a
  later greedy string can swallow its start: `"//"` is a string, and `"$"//…` alternates.

## Planted bugs

One at a time, from a saved copy, restored with `cp` (`cmp` checked):

| Planted                                                                              | Caught by                                                                      |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Number: `1.5x` doesn't fall back to `1.` (backtracking)                              | `number[0]`, all four token comparisons                                        |
| String lookbehind accepts `$` (lookbehind edge)                                      | `string[0]`, token comparisons, three cascade cases                            |
| String lookbehind: quote at `from` accepted (lookbehind must start at `from`)        | `string[0]`, token comparisons, two cascade cases                              |
| String lookbehind accepts `\`                                                        | `string[0]`, token comparisons, a cascade case                                 |
| String: `\` + `\r`/U+2028 accepted (escape rule, line terminators; old and new scan) | `string[0]`, random, other-whitespace and long random inputs                   |
| String: `\` right before the closing quote ignored (escape rule)                     | `string[0]`, `interpolation-string[0]`, `interpolation[0]`, tokens, real files |
| Number suffix `l` lowercase only (case folding)                                      | `number[0]`, all token comparisons, real files                                 |
| Comment ends at `\n` only (line terminators)                                         | `comment[0]`, all four token comparisons                                       |
| Interpolations nest five levels                                                      | `interpolation-string[0]`, `interpolation[0]`, token comparisons               |
| Interpolation: any run of backslashes before `{` (pairs)                             | `interpolation[0]`, token comparisons                                          |
| Interpolation: no `^` at the fragment start                                          | `interpolation[0]`, token comparisons, real files                              |
| Class name: `as` in the lookahead without `\b`                                       | `class-name[0]`, token comparisons                                             |
| Class name: identifiers may start with a digit                                       | `class-name[0]`, `class-name[1]`, token comparisons                            |
| Class name: segments never given back                                                | not caught: equivalent (see above), and removed                                |
| String body shares the interpolated string's memo (`qsharp-istring`)                 | the two long-escape-run cases (it survived the suite before they were added)   |
| All four interpolation levels share one memo                                         | `on long random input`                                                         |
| The per-start memo of `$"` shares a body memo (`qsharp-istring`, `qsharp-string`)    | long-escape-run random input                                                   |

## Growth

`scripts/growth.ts qsharp 8 400` (645 inputs) flagged a dozen single inputs at 8x to 15x, each
at 5 to 8 ms, while the machine had a load average of 35 to 40; measured again at 16k, 64k, 256k
and 1M characters (`&`, `^^^`, `<<<`, `!`, `1.5lx `, `#1.5x`, `"a\\"`, `// c⏎*="\⏎"`, `H(q)`,
`namespace A.B⏎{`, …) every one of them grows 3x to 6x per 4x: noise. The one real finding
was ours alone: `H(q)` and every other text spent its time in `operator`, which made a closure
per character (fixed, and the operator now skips characters no alternative starts with).

The last run (`check-language`, load average 42) flagged 12 inputs at 10x to 26x, with Prism at
up to 23x on the same inputs (`^<-`, `iflet r = M(q);⏎`, `Intx1$"\{x}"`, `%'fail`, `$"{x$<<<`,
`Pauli$"{"}"}"|`, `open A.B.$"{"\"}"for`, `$"{{{{{a}}}}}"␍⏎`, …). Measured again in CPU time
(best of five) at 64k, 256k and 1M characters, each grows 3.9x to 4.8x from 256k to 1M
(`%'fail`: 61 → 315 → 1,204 ms at 256k, 1M, 4M): linear, the search's numbers were load.

Prism is quadratic (or worse) on the inputs below, ours linear (each is a `growth()` case in
`test/parity/qsharp.test.ts`; all are in `CASCADES`, which checks Prism's tokens). Timings
16k → 64k characters, machine under load:

| Repeated  | Prism           | Ours       | Why Prism grows                                                                                    |
| --------- | --------------- | ---------- | -------------------------------------------------------------------------------------------------- |
| `"$"//`   | 29 ms → 823 ms  | 5 → 40 ms  | the comment takes the rest of the line; each string swallows its start, the rest is searched again |
| `$"{"//`  | 478 ms → 10.3 s | 5 → 65 ms  | the same, with interpolations that rescan their bodies                                             |
| `"//$"{`  | 798 ms → 8.7 s  | 17 → 26 ms | the same                                                                                           |
| `$"{"//"` | 716 ms → 14.3 s | 11 → 45 ms | the same                                                                                           |

What keeps ours linear: the comment's end by line-end lookup (`nextLineEnd`; with a character
scan ours was quadratic too, 2 s at 64k for `"$"//`), the string body from backslash to backslash
by lookup and memoized, the interpolated string and interpolation bodies memoized (one memo per
level), and each `$"`'s result memoized by its position (`qsharp-istring-at`: a rematch searches
from every node it walks over, and most searches find the same `$"` again). Hand probes of other
mixes of greedy openers (`"$"`, `$"{"`, `$"{`, `"//`, `\"$"`, `$"{{{{{`, `"{$"`, `$"{'`, `$"{a`,
`$"{"a`, `"\a`, `$"{\"`, `open a.`, `as as `, …) at 4k to 1M characters found nothing
superlinear in ours, but these do not cover the class below.

**Quadratic in ours too** (found by a reviewer's exhaustive search over units of up to six atoms
from `$"`, `{`, `}`, `\`, `"`, `a`, `//`, line breaks: exactly these three cycles and their
rotations, each needing an escaped quote or a nested `$"` inside an interpolation). The plain
string that starts at the closing quote of an interpolation's inner string swallows the next
interpolated string, whose rematch starts the next such string, and so on: every rematch walks
the nodes up to its (growing) reach, so the number of matcher calls itself is quadratic (16k
characters of `$"{\""}`: 1.3M calls each of `comment` and `interpolation-string`). That is
Prism's algorithm, not a matcher; making it linear needs a single-pass stage that reproduces the
cascade's result (as for JSON's `/*/*"a`, AGENTS.md). Tokens equal Prism's (in `CASCADES`). CPU
time, best of three, load average ~12:

| Repeated     | Prism 4k → 16k  | Ours 4k → 16k | Ours before the per-start memo      |
| ------------ | --------------- | ------------- | ----------------------------------- |
| `$"{\""}`    | 207 ms → 3.96 s | 35 → 475 ms   | 50 → 759 ms (reviewer: 36 s at 64k) |
| `$"{$"{"}`   | 147 ms → 3.34 s | 36 → 495 ms   | 152 ms → 2.25 s (as Prism)          |
| `$"\"{"}`    | 163 ms → 2.92 s | 31 → 339 ms   | 38 → 665 ms                         |
| `$"{\"a"}\x` | 85 ms → 1.61 s  | 19 → 234 ms   | 21 → 377 ms (reviewer: 263 s, 256k) |

## Speed

`check-language` (load average ~12, after the per-start memo):
`{"language":"qsharp","files":106,"chars":1053091,"coldMs":{"ours":134.3,"prism":65.8},"warmMs":{"ours":58,"prism":36.4},"warmRatio":1.59}`
(1.5 and 1.57 on the runs before it, at load average ~42).
The first version was 3.7x: the string body was scanned a character at a time through
`memoized`, and closing quotes of `$"…"` strings start plain-string candidates whose bodies run
to the next quote (often thousands of characters later in real files), scanned again from each
fragment. The body now goes from one backslash to the next by `nextOccurrence`.

## For a reviewer

- The corpus is 106 files: 5 from RosettaCode, 94 from GitHub (`test/corpus/github.json`) and
  Prism's 7 fixtures. There are no Q# files on this machine (`test/corpus/qsharp.txt` only says
  so). The GitHub files are a few projects (Microsoft's Q# libraries and katas, elliptic-curve
  crypto, grover-blocks, qsharp-community): enough variety for parity, but interpolated strings
  with nested braces and odd escapes come mostly from the fuzz pieces.
- `interpolation` tries every `{` after a non-`\` character in the interpolated string token;
  inside a matched token every top-level interpolation closes, so it never scans past one.
- Memo collisions (two scans sharing one memo name) show only on texts of 256 characters or
  more whose scans run past 64 steps: `Q#: long escape runs in strings and interpolations` builds
  such texts from long `\x` runs mixed with `$"`, `{\"a"}`, unclosed `{"` and braces, and holds
  the reviewer's witness `$"{\"a"}` + `\x` × 300 + `{"` as a fixed case.
