# magma

`src/languages/magma.ts`: prism-magma.js as Obsidian loads it. No other component changes it
and it requires none (`scripts/dump-grammar.ts magma 3`), no hook, no inside grammars. Prism
knows it only as `magma`. Token types: `output` (greedy, lookbehind, `m`), `comment` (greedy),
`string` (greedy, lookbehind), `keyword`, `boolean`, `generator` (alias `class-name`, `i`),
`function` (`i`), `number` (lookbehind), `operator`, `punctuation`. No shared file changed apart
from `registry.ts` (generated).

## Prism quirks reproduced

- **Output** (`^(>.*NL)(?!>)(?:.+|NL(?!>).*)(?:NL(?!>).*)*`, `m`, NL = `\r\n`, `\r` or `\n`):
  the lines after a `>` line at a line start, up to the next line that starts with `>`; the `>`
  line itself is the lookbehind (no token). `^` holds after any line terminator (also between
  `\r` and `\n`, and after U+2028/U+2029), but `.*` stops at U+2028 and NL doesn't take it: a
  `>` line ending in U+2028 has no output, and an output ends at a U+2028. The first output line
  may be empty only if it is followed by a line break whose next character isn't `>`
  (`>a\n\n>` has none: the regex needs `.+` or `NL(?!>)` there); `>a\n` at the end of the text
  has none either. `\r\n>` ends the output before the `\r` (`\r` alone can't be taken before a
  `\n`). No quantifier has a choice that matters.
- **Strings** (`(^|[^\\"])"(?:[^\r\n\\"]|\\.)*"`): one line, but U+2028 is part of a string
  (only `\r` and `\n` end it); a backslash takes any character but a line terminator (`\` before
  U+2028 or a line break leaves it unclosed). Not after `"` or `\` (`""` is no string, `"""a"`
  starts at the third quote). Greedy: the lookbehind character must lie at the fragment's start
  or later, and `^` is the text's start only.
- **Comments**: `//` to the line end, `/*` lazily to the first `*/` (`/*/` is no comment); an
  unclosed `/*` is no comment.
- **Keywords** are case-sensitive, `\b` on both sides, in the regex's order (`assert2` is one
  keyword: `assert` fails its `\b`). `_` alone is a keyword.
- **Generators and functions** (`\b[a-z_]\w*(?=\s*<)`, `…(?=\s*\()`, `i` without `u`): ASCII
  letters of either case or `_` at a word start, the whole word, any `\s` (U+00A0, U+2028, …)
  before `<` / `(`. Keywords and booleans come first (`if(` is a keyword).
- **Numbers** (`(^|[^\w.]|\.\.)(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?:_[a-z]?)?(?=$|[^\w.]|\.\.)`):
  not after a word character or a single `.` (but after `..`: `[1..10]` has two numbers); `1.`
  is a number (the fraction's digits are optional) unless a single `.` or a word character
  follows, and backtracking drops the fraction when it must: `1..5` is `1`, `..`, `5`, while
  `1...` is `1.` then `..`. The suffix is `_` with one optional lower-case letter (`1_a` is a
  number, `1_A` and `1_ab` are not); `$` and `^` are the fragment's ends. Every digit run is
  taken whole (a shorter one leaves a digit, which nothing after it takes), so the matcher tries
  only the optional parts, in the regex's order.
- **Operators**: `->` before `-`, `:=` and `..`; `<` and `>` are punctuation, as is `:` alone.

## Planted bugs

Each bug was planted alone in a copy of `magma.ts`, the suite (`test/parity/magma.test.ts`)
run, and the file restored from the copy (`cp`):

| Bug                                                                                    | Caught by                                                            |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| backtracking: a number with a fraction never falls back to the mantissa alone (`1..5`) | `number[0]`, random tokens (all three), real files                   |
| lookbehind edge: a string's lookbehind character may lie before the fragment's start   | `string[0]`, random tokens (all three)                               |
| escape rule: a backslash takes U+2028 / U+2029 in a string                             | `string[0]`, random tokens (all three)                               |
| line terminator: an output's line break also takes U+2028                              | `output[0]`, random tokens (all three)                               |
| case folding: names start with lower-case letters only (no `i`)                        | `generator[0]`, `function[0]`, random tokens (all three), real files |
| number suffix letter of either case (`1_A`)                                            | `number[0]`, random tokens (all three)                               |
| block comment close searched from the `/*` itself (`/*/` a comment)                    | `comment[0]`, random tokens (all three)                              |
| output whose next line starts with `>` accepted                                        | `output[0]`, random tokens (all three)                               |
| long texts: the output list looked up by the token's start instead of its `>` line     | random tokens, long random input                                     |

One more plant survived and is equivalent: looking the output list up from `from - 1` instead
of `from` differs only when a fragment starts right after a `>` at a line start, and no token
ends with `>` (outputs end at a line break, strings with `"`, comments at a line end or `*/`).

## Growth

`check-language` growth search: 0 of 635 inputs above 8x in the latest run; an earlier one
flagged `\t1` (8.4x and 8.9x at 5 ms in two runs). Measured again at 4k / 16k / 64k / 256k characters (ours / Prism): 1.8 / 0.6, 1.7 / 1.2, 15.1 / 10.2,
72.5 / 51.5 ms: linear, as Prism, noise at the small sizes (this machine's load was 20 to 35).
An earlier run flagged twelve output inputs (`\n>a\n\n>`, `\n>a\nb`, …) at 8 to 11x with 5 to
9 ms; at 256k characters they grow linearly, but they showed the output memo was costly (a map
entry per line start); outputs are now listed once per long text instead (below).

Rematch cascades probed by hand (repeated at 4k, 16k and 64k characters, ours / Prism, ms):

| Input        | 4k        | 16k        | 64k          |
| ------------ | --------- | ---------- | ------------ |
| `"/*`        | 0.7 / 2.3 | 0.9 / 12.3 | 4.3 / 207.3  |
| `/*"`        | 0.2 / 1.0 | 1.0 / 12.3 | 5.1 / 190.4  |
| `"/*"`       | 0.4 / 0.8 | 2.1 / 9.2  | 9.5 / 138.6  |
| `\n>/*`      | 0.3 / 0.7 | 1.9 / 10.8 | 9.1 / 153.3  |
| `/*\n>a\n`   | 0.8 / 1.0 | 3.2 / 9.6  | 13.1 / 94.7  |
| `\n>a\n"/*`  | 0.4 / 0.5 | 2.0 / 5.1  | 11.0 / 92.5  |
| `\n>a\nb/*"` | 0.4 / 0.4 | 2.0 / 4.6  | 10.4 / 70.4  |
| `\n>a\n/*`   | 0.8 / 1.6 | 3.5 / 21.1 | 17.6 / 311.9 |
| `/*\n>a\nb`  | 0.7 / 1.1 | 3.0 / 12.6 | 15.2 / 192.3 |

Prism is quadratic on all of them, ours linear: these are the `growth()` cases in
`test/parity/magma.test.ts` (all nine). Also linear in both (no case): `"//`, `//"\n`, `"//"`, `/*"*/`,
`\n>"`, `"a\n>b\nc`, `\n>a "x" /*\nb\n*/`, `\"`, `"\`, `"a` + U+2028, `1..`, `1e`, `_1_`, `Q<`,
`f  `, `"*/`, `*/"/*`.

**Known quadratic input**: `"/*//` repeated on one line (and its rotation `/*//"`), found by a
reviewer (the growth search, which repeats pieces and pairs of pieces, doesn't build it). Tokens
equal Prism's. CPU ms, ours / Prism: 4k 19.6 / 37.7, 16k 267 / 1,879, 32k – / 17,191, 64k
5,589 / – (Prism about 7x per doubling, ours 3.7 to 4.5x: both superlinear, ours 7x faster at 16k).
It is Prism's own cascade, which the engine replays step for step: `/*//` holds a `*/` one
character after its `/*`, so each block comment closes inside the next unit; each string then
swallows the comment it overlaps, and the rematch re-forms every later comment at a new phase,
to the end of the text (a line comment there too: the text is one line). Every one of those
matches is a real new token (855k comment matches at 16k characters, about 0.4 µs each), so no
matcher index helps; the final stream repeats `string`, `comment` `/*//"/*/`, `/` every three
units. Making it linear needs a single-pass stage that computes the cascade's result, as JSON's
`/*/*"a` would. Close variants are linear in both: `"/*/`, `"//`, `"/* //`, `"/**//`, and
`"/*//` + `\n` (the line comment then ends at the line break). Not a `growth()` case (it would
fail); recorded here, as AGENTS.md's known cases are.

What keeps it linear:

- The string body scan is memoized (`magma-string`): an unclosed string runs to the line end,
  and every later quote on the line would scan it again.
- Comments: an unclosed `/*` means no later `/*` closes either, so after one failure only `//`
  is looked for; `//`, `/*`, `*/` and `"` are found by lookup (`nextOccurrence`).
- Output is greedy and searched again from before every comment that swallows an output, to the
  end of the text when there is no later output. In a text of 256+ characters, every output
  (its `>` line and end) is listed once in the text's memo (`magma-output`) and found by binary
  search; shorter texts are scanned line by line.

## Speed

From `check-language` (109 files, 1.49M characters; same process, alternating):
`{"coldMs":{"ours":119.4,"prism":86},"warmMs":{"ours":81.4,"prism":60.3},"warmRatio":1.35}`.

## For a reviewer

- Real code: no Magma files on this machine (`*.mag`, `*.magma` under `/nix/store`,
  `/usr/share`, `~`; `*.m` is MATLAB / Objective-C here) and `test/corpus/rosetta.json` has no
  Magma mapping (RosettaCode does have a Magma category), so the corpus is the 100 GitHub files
  of `test/corpus/github.json` and Prism's 9 fixtures; `test/corpus/magma.txt` only says so.
- Texts without tokens (`x ` or `f  ` repeated) are 4 to 7x slower than Prism (6 ms against
  1 ms at 64k characters): every matcher walks the text in JavaScript where Prism's regexes run
  natively. Linear, and real code is at 1.35x.
