# elm

`src/languages/elm.ts`: prism-elm.js as Obsidian loads it. No other component modifies it, and it
has no hook. The effective grammar (`scripts/dump-grammar.ts elm 3`) is prismjs 1.30.0's file.
Prism knows it only as `elm`. It requires no other language; its one inside grammar
(`import-statement`'s keywords) is its own. Greedy: `char`, `string[0]` (triple quotes) and
`string[1]`. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`--.*|\{-[\s\S]*?-\}`, not greedy, no lookbehind): any `--` starts a line comment
  (`x--y`, `--->`, `"--"` once the string is cut out: no symbol rule as in Haskell); `{-` is
  closed by the first `-}` after it (`{-}` is none, `{--}` is one, `{- {- -} -}` ends at the
  first `-}`). An unclosed `{-` is nothing, and neither is any later one (none of them has a
  `-}` after it), so the matcher looks only at the first `{-` and the first `--`, by lookup.
- `char` (greedy): `'` one character `'`, where the character is anything but `\`, `'`, `\r`
  and `\n` (U+2028 and U+2029 are fine: `[^\\'\r\n]`), or `'\` escape `'` with the escapes
  `[abfnrtv\\']`, `\d+`, `x[0-9a-fA-F]+`, `u\{[0-9a-fA-F]+\}`. No alias (unlike Haskell's `char`).
  `'\''` is a char, `'\'` alone isn't; `'\u{}'`, `'\x'` and `'\q'` are none.
- `string[0]` (greedy) `"""[\s\S]*?"""`: the first `"""` closed by the next `"""` at least three
  characters on (`""""""` is one string, `""""` is none). Unclosed, no later `"""` closes either.
- `string[1]` (greedy) `"(?:[^\\"\r\n]|\\.)*"`: a raw `\r` or `\n` ends it unclosed (fails), but a
  raw U+2028/U+2029 is fine; after a `\` any character but a line terminator (`.`: U+2028 and
  U+2029 included), so `"\` + U+2028 fails while `"` + U+2028 + `"` is a string. The scan has no
  choices, so it is memoized per position (`elm-string`) on the text a fragment is part of.
- `import-statement` (`m`, lookbehind `^[\t ]*`, not greedy): `import` at a line start (also
  after `\r`, U+2028, U+2029, and at a fragment's start) after tabs and spaces only (U+00A0
  before it: no import), `\s+` (any JavaScript whitespace, line breaks included), a module name
  `[A-Z]\w*(?:\.[A-Z]\w*)*` (a `.` not followed by an upper-case letter ends it), optional
  `\s+as\s+Name`, optional `\s+exposing\s+`. The last `\s+` takes every space after `exposing`,
  line breaks and the next line's indentation included. No `\b` after `import`, `as` or
  `exposing`: each needs whitespace after it (`import A asB`, `import A exposingX` stop after
  `A`; `import a` and `importA` are none). Inside, `as|exposing|import` are whole words.
- `keyword`, `builtin`: whole words. `in` fails at `infixl`, which then matches; `atan` fails at
  `atan2`. `e` is a builtin (`Basics.e`'s `e` too: the `.` is a `\b`, and `builtin` runs before
  `hvariable`, which then sees `Basics.` and fails — so `Basics` is a constant, `.` punctuation).
- `number` (`i`): `\b(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|0x[0-9a-f]+)\b`. The closing `\b`
  backtracks: `1.5x` gives `1` (the fraction is given back), `1.5e` gives `1`, `1e+` gives
  nothing, `0x1F` and `0X1f` come from the hex branch (ASCII folding), `12ab` and `0xg` give
  nothing. `.5` is punctuation and `5`.
- `operator` `\s\.\s|[OP]{2,}|[OP without .]` (OP is `+-/*=.$<>:&|^?%#@~!`): a `.` between two
  whitespace characters is the operator with both whitespace characters in it (`.`, `\t.\n`,
  U+00A0 `.` U+2028); a run of two or more operator characters (`..`, `|.`, `.+`) is one
  operator; a lone `.` is punctuation, a lone `|` an operator (`operator` runs before
  `punctuation`).
- `hvariable` `\b(?:[A-Z]\w*\.)*[a-z]\w*\b` and `constant` `\b(?:[A-Z]\w*\.)*[A-Z]\w*\b` (no
  inside grammar, unlike Haskell's): giving back a part of the chain leaves an upper-case letter
  where `[a-z]` is needed, so `hvariable` matches only after the whole chain (`Html.div`,
  `A.B.c`); `M._x` and `M.1` have none at `M`. `constant` takes the whole chain and an upper-case
  name after it, or gives the last part back: `M.A.` is the constant `M.A` and the punctuation
  `.`, `M.1` the constant `M`. `_x` is neither (`[a-z]` excludes `_`).

## Planted bugs

Each bug was planted alone in a copy of `elm.ts`, the suite (`test/parity/elm.test.ts`) run, and
the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                                | Caught by                                                |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------- |
| number: fraction kept when no `\b` follows it (`1.5x` → `1.5`; backtracking)       | `number[0]`, random tokens (all three kinds)             |
| import: any whitespace before `import` taken as the `^[\t ]*` lookbehind (U+00A0)  | `import-statement[0]`, random tokens (all three kinds)   |
| string: `\` before U+2028/U+2029 accepted (escape rule: `.` excludes them)         | `string[1]`, random tokens (all three kinds)             |
| char: U+2028 refused as the character (line-terminator rule: only `\r\n` excluded) | `char[0]`, random tokens (all three kinds)               |
| number: exponent `E` not folded to `e` (case folding)                              | `number[0]`, random tokens (all three kinds), real files |

All five were caught on the first run; no pieces had to be added.

A review planted ten more, one at a time (restored with `git checkout`). Nine were caught by
`test/parity/elm.test.ts`: `--` ending at `\n` only; the second whitespace of `\s\.\s` ASCII
only; the import's `^` after `\n` only (not `\r`, U+2028, U+2029); hex `0x` lower case only; the
closing `"""` searched from `q + 1`; `_` starting an `hvariable`; a char's `\d+` escape one digit
long; `as` without the `\s+` after it; an exponent sign `+` only.

The survivor is equivalent: it dropped the fragment bound in `stringEnd`
(`e <= offset + text.length`). `string[1]` is greedy, and the engine calls a greedy matcher with
the whole text being tokenized, never a fragment, so `located(text)` gives offset 0 and the text
itself, and every memoized end is inside it. Elm's string pattern is in no inside grammar and no
other language. The bound stays for the case where the matcher is called on a fragment (the
pattern made not greedy, or reused in an inside grammar), where it would decide.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`: the pieces and 400 random pairs and
triples, 673 units) reports one input, `'"` (17.5x in the final run; `"'` is the same input
shifted by one). On a busy machine it can also list units that only look superlinear: a review's
run listed 12 such units at 5 to 7 ms (`"{"`, `"'a"`, `"\""`, …), all linear when checked at 64k
characters, and missed `'"` (the search keeps nothing under 5 ms and times each size best of
three, so load decides near those limits). Prism is quadratic on it too (22.1x): it is a rematch
cascade in Prism's algorithm. `'"'` is a char, which leaves the `"` after it as text; the string
from that `"` runs over the next char token (`"'"`), swallowing it, and its leftover `'` starts a
char that swallows the next one, and so on to the end of the text; each step retries the patterns
over the rest of the token list. The profile of ours is the engine's `matchGrammar` and the
calls it makes (the matchers themselves are O(1) per call here), so it is recorded, not fixed:

| Unit | Prism 4k / 16k / 64k    | Ours 4k / 16k / 64k     |
| ---- | ----------------------- | ----------------------- |
| `'"` | 52.8 / 1243.8 / 20636.6 | 63.0 / 1157.3 / 20482.4 |
| `"'` | 51.1 / 883.2 / 23348.5  | 59.1 / 1063.2 / 19478.6 |

A second family, found by a review (a random search over units of pieces, wider than
`check-language`'s), mixes triple quotes with `"…"` strings kept open by an escaped quote. The
triple-quote strings (`string[0]`, tried first) are matched across the text; then a `"…"` string
(`string[1]`) runs over the start of one of them and swallows it. The triple-quote strings
retried after it start a few characters later than before, and each swallows the next one, to
the end of the text; the next `"` does it all again. Each step retries the patterns before
`string[1]` (`comment`, `char`, `string[0]`) over the rest of the token list: at 4k characters of
`"\""` the engine calls `comment` and `string[0]` 250,000 times each, against 15,500 at 1k (16x),
while each call is a lookup. So it is the engine's cascade, as for `'"`, and is recorded, not
fixed. Ours is quadratic (about 17x per 4x) where Prism is worse (about 50x: each of its steps
rescans with regexes too). Tokens equal Prism's at 1, 2, 3, 5, 8, 40 and 300 repetitions. Times in
ms (best of three; ours from `dist`; Prism's 64k not run: minutes):

| Unit                     | Prism 4k / 16k  | Ours 4k / 16k / 64k     |
| ------------------------ | --------------- | ----------------------- |
| `"\""`                   | 200.8 / 10280.7 | 68.9 / 1219.6 / 28776.3 |
| `""" " ` (a final space) | 87.7 / 4491.5   | 28.6 / 497.4 / 9681.5   |
| `"\"""`                  | 48.5 / 3115.1   | 25.9 / 319.6 / 6547.6   |
| `"""'"A. `               | 52.6 / 2962.7   | 15.4 / 272.2 / 5891.4   |
| `""""\`                  | 45.3 / 2624.9   | 15.7 / 304.2 / 4879.7   |
| `"""\"`                  | 41.9 / 2342.1   | 13.6 / 260.2 / 4487.5   |
| `"A.x\"""`               | 18.0 / 913.6    | 5.8 / 101.6 / 1786.7    |
| `-}"\"""x`               | 16.6 / 813.0    | 5.4 / 96.0 / 1662.4     |

The review's search found 13 such units, all of this kind (a `"` whose string runs over a triple
quote, an escaped `"` keeping it open).

Probed by hand (units mixing openers of different kinds: char quote, string quote, triple quote,
block and line comment, escapes, chains; repeated to 4k / 16k / 64k characters, tokens compared
with Prism's at 1, 2, 3, 7 and 300 repetitions: all identical; this probe missed the family above,
as none of its units mixing triple quotes had a `\"`). Where Prism is quadratic and ours
linear, the unit is in `test/parity/elm.test.ts` (`growth`). Times in ms (ours from `dist`, best
of three):

| Unit        | Prism 4k / 16k / 64k  | Ours 4k / 16k / 64k |
| ----------- | --------------------- | ------------------- |
| `A.A.`      | 10.6 / 140.2 / 3468.6 | 0.4 / 0.5 / 1.7     |
| `"\`        | 5.2 / 79.8 / 1308.1   | 1.6 / 4.8 / 18.6    |
| `{-'`       | 2.3 / 37.8 / 519.2    | 1.2 / 6.2 / 22.3    |
| `"{-`       | 2.2 / 20.8 / 271.9    | 0.6 / 1.7 / 7.2     |
| `{-"`       | 1.2 / 16.7 / 257.2    | 0.4 / 1.2 / 7.9     |
| `'{-`       | 1.3 / 18.0 / 272.9    | 0.4 / 1.5 / 6.9     |
| U+2028 `{-` | 1.6 / 19.3 / 281.2    | 0.8 / 3.1 / 10.9    |
| `""""'`     | 2.6 / 17.4 / 242.3    | 5.9 / 4.1 / 27.9    |
| `"'"""`     | 1.5 / 16.5 / 229.7    | 0.8 / 4.8 / 25.5    |
| `{-"'`      | 0.7 / 7.8 / 125.1     | 0.4 / 1.6 / 12.5    |
| `"""{-`     | 2.0 / 6.6 / 117.4     | 1.9 / 2.8 / 6.5     |
| `"""'"`     | 1.6 / 7.8 / 117.0     | 1.3 / 2.1 / 10.8    |
| `A.b{-`     | 0.6 / 6.3 / 108.9     | 0.3 / 1.0 / 4.6     |
| `"--x\n{-`  | 0.6 / 5.3 / 81.0      | 0.5 / 2.1 / 10.0    |

The causes: an unclosed `{-` makes Prism's lazy `[\s\S]*?` scan to the end of the text at each
`{-` (ours looks `-}` up: `nextOccurrence`, and only the first `{-` is tried); a qualified chain
with no name after it makes `hvariable` and `constant` rescan the rest of the chain from every
part (ours: a failed chain fails at every later start in it, so the search jumps past it); an
unclosed string whose quotes are escaped makes the greedy string scan to the end from each `"`
(ours: memoized on the whole text); and an unclosed `"""` (or `""""`) scans to the end at each
(ours: by lookup). No chain walk needs a memo: Elm's names have no `'`, so no match starts inside
a chain, and every walk stays inside its fragment (each position walked once per pass).

Linear in both, ours slower in absolute terms on inputs of tiny tokens: `'x"` and `"x'` at 1M
characters, ours 400 / 380 ms, Prism 260 / 325 ms (the 16k → 64k step looks superlinear for
ours, 1.7 → 19.9 ms, but 64k → 256k → 1M is 4x each: garbage collection).

## Speed

From `check-language` (371 corpus files, 2.41M characters), the final run: warm ours 100.9 ms,
Prism 62.2 ms (1.62x); cold ours 152.1 ms, Prism 91.0 ms. Earlier runs: warm 100.3 / 60.1 ms
(1.67x), 102.9 / 67.2 ms (1.53x). The growth search's final run reported `'"` only (ours 17.5x,
1593 ms at 16k; Prism 19.7x, 1018 ms).

## For a reviewer

- The real code on this machine is thin: two distinct `.elm` files in the nix store (editor
  plugin test samples; their duplicates in other store paths left out). The corpus is carried by
  RosettaCode (59 files) and GitHub (300 files from `test/corpus/github.json`), 371 in all with
  Prism's fixtures.
- Two families stay quadratic (see Growth), both Prism's own rematch cascades: `'"` repeated
  (ours as slow as Prism, ~20 s at 64k characters for both), and triple quotes mixed with `"…"`
  strings kept open by an escaped quote (`"\""`, `"""\"`, …: ours 1.7 to 29 s at 64k; Prism 3x
  slower at 4k, 8x at 16k, and worse than quadratic). Making them linear would need an engine
  change (or a single-pass first stage for Elm's char and string patterns that reproduces the
  cascades' results), not a matcher change.
