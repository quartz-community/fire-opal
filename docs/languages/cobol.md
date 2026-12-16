# COBOL

`src/languages/cobol.ts`, from `prism-cobol.js` (no other component changes it, no hook; the
keyword list is in `src/languages/cobol-keywords.ts`, generated from Prism's regex). Token
types in Obsidian's order: `comment`, `string`, `level` (alias `number`), `class-name` (inside:
`number`, `punctuation`), `keyword`, `boolean`, `number`, `operator` (symbols, then words),
`punctuation`. `comment`, `string` and `level` are greedy; the others run on the text between
the tokens found so far.

## Prism quirks reproduced

- **Comments**: `\*>.*|(^[ \t]*)\*.*` (m flag). Either way the token runs from a `*` to the end
  of the line, so the matcher looks for the first `*` that is `*>` or has only spaces and tabs
  back to a line start (`^` after `\n`, `\r`, U+2028, U+2029). The line start must be at `from`
  or later: a `*` after spaces that begin before `from` is no comment there (the regex can't
  start its `^` inside the space run). `*` in the middle of a line is no comment, `**` at a line
  start is.
- **Strings never close on a doubled quote**: `"(?:[^\r\n"]|"")*"(?!")`. Giving back a `""`
  leaves a quote followed by a quote, which `(?!")` refuses, so without a single closing quote
  before `\r`, `\n` or the end there is no string at that quote: `'''` is `'` then the string
  `''` (from the second quote, the third closes), `''''` one string, `'''''` `'` then `''''`. U+2028/U+2029 are string characters. A later quote on the
  same line can still start a string (`"a""b` + newline: no string at the first `"`, but `""`
  at the second), so each quote's scan is memoized (one memo per quote kind).
- **String prefixes** `[xzgn]` (ASCII folding: `X'0A'`, `N"…"`) are part of the token when the
  letter is at `from` or later; `ax'b'` takes `x` too (no `\b`).
- **`level`** (`(^[ \t]*)\d+\b`): the digits must be followed by a non-word character (`01a` is
  none; a shorter digit run is followed by a digit, so no backtracking helps). Line starts are
  every line terminator's next position (`\r\n` gives two).
- **`class-name`** (`(\bpic(?:ture)?\s+)` + picture): `picture` with no space after it does not
  fall back to `pic` (`t` is no space). `\s+` takes any JavaScript whitespace (U+00A0 too). A
  `.` belongs to the picture only when followed by a non-space character, and `$` there is the
  fragment's end (no m flag): `PIC 9.` ends before the `.`; `PIC 9.9` keeps it. `(\d+)` is
  taken only when complete (`X(5` is `X` then `(` punctuation outside).
- **Keywords, booleans, word operators**: `(^|[^\w-])(?:…)(?![\w-])` with every word made of
  `[\w-]`, so a match is exactly a whole `[\w-]` run equal (ASCII case-insensitively) to a word:
  `ALPHABETIC` is the keyword `ALPHABETIC` although `ALPHABET` comes first, `END-IF` one keyword,
  `x-move` none. `^` (no m flag) is only the fragment's start, so a run starting right at
  `from > 0` has no lookbehind character and is skipped.
- **Numbers**: `[+-]?` sign, digit runs taken whole, and the only backtracked choice is the
  fraction: ` 1.5x` and ` 1.5e5x` are the number `1` (then `.` punctuation; at a line start the
  `1` is a `level`). `,` is a decimal
  separator too (`1,5`, `,5`). `zero` (any case, with a sign) is a number; `zeros` a keyword.
  The lookbehind `[^\w-]` takes `+`, `.`, `,`: in `++5` the first `+` is the lookbehind
  character of the number `+5` (and then an operator).
- `<>` is one operator, tried before `<=`/`<`; `-` is an operator only as a whole `[\w-]` run.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                       | Caught by                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------- |
| number: the fraction is never given back (`1.5x` no number)               | `number[0]`, random input (all three kinds)     |
| comment: line start allowed before `from` (lookbehind edge)               | `comment[0]`                                    |
| string: U+2028 ends a string (line-terminator rule)                       | `string[0]`, random input (all three kinds)     |
| string: a doubled quote at the end of the text closes (escape rule)       | `string[0]`, random input (all three kinds)     |
| string prefix: lower case only (case folding)                             | `string[0]`, random input, real files           |
| level: `^` only after `\n` (line-terminator rule)                         | `level[0]`, random input (all three kinds)      |
| picture: `.` accepted at the fragment's end (`$` rule)                    | `class-name[0]`, random input (all three kinds) |
| keyword/boolean/word operator: a run through `from` accepted (lookbehind) | `keyword[0]`, `boolean[0]`, `operator[1]`       |
| `pic` followed only by U+0020 spaces (`\s` rule)                          | `class-name[0]`, random input, real files       |
| one memo shared by both quote kinds                                       | not caught: equivalent (see below)              |
| `startsWithI` folding with `toLowerCase()` (Unicode, not ASCII)           | `İ`/`pİc`/`PİCTURE` pieces (all three kinds)    |
| comment memo bounded by the step start (`commentAt(text, s, k)`)          | not caught: equivalent (see below)              |

A review planted 12 more, all caught: level/comment `[ \t]*` without tabs, no `\b` before
`pic`, `\r` not ending a string, a prefix letter before `from`, the string memo skipping 2
characters after a failed quote, `zero` without `(?![\w-])`, the picture `.` before U+00A0,
`(\d+` without `)`, `<>` as two tokens, exponent `+` only, level `\b` ignored. The Unicode-fold
plant first survived: U+0130 (`İ`) lower-cases to `i` + U+0307, so its first code unit is `i`,
and `pİc x` became a picture; the pieces now include `İ`, `pİc` and `PİCTURE` (ſ and the Kelvin
sign fold only to letters outside `pic`, `picture`, `zero`). The same plant inside the keyword
matcher is equivalent: its runs hold only ASCII `[\w-]`.

The shared memo is equivalent: a string scan records only positions right after its own kind of
quote (its start, after a doubled quote), so the two kinds never share a key. They keep separate
names anyway.

The comment memo bound is equivalent: every step of the memoized search starts right after a
`*`, so the walk back over spaces and tabs stops at that step start (`k`) whether the bound is
`k` or `0`.

## Growth

`check-language`'s growth search: 0 of 581 inputs grow faster than 8x.

Probed by hand (rematch cascades mixing openers), ms, best of 3:

| Unit       | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| ---------- | --------------------- | ---------------------- |
| `'*>'"`    | 1.6 / 8.9 / 42.9      | 13.6 / 182 / 2,909     |
| `n"*>"'`   | 4.1 / 7.7 / 35.3      | 13.9 / 166 / 2,566     |
| `\n*"`     | 3.6 / 18.3 / 87.8     | 1.4 / 7.0 / 41.3       |
| `\n1"`     | 7.1 / 12.1 / 57.4     | 1.5 / 6.5 / 48.6       |
| `a*b`      | 4.6 / 9.3 / 46.2      | 0.8 / 4.1 / 23.0       |
| `'\n*>`    | 2.6 / 12.4 / 57.0     | 0.9 / 4.1 / 26.6       |
| `"*>"'\n1` | 3.1 / 16.6 / 82.3     | 2.5 / 10.0 / 62.4      |
| `pic `     | 3.6 / 5.8 / 44.7      | 1.2 / 5.5 / 46.2       |
| `\n\n`     | 0.7 / 2.4 / 9.7       | 0.1 / 0.5 / 1.7        |
| `a b`      | 0.7 / 2.6 / 10.0      | 0.2 / 0.6 / 2.4        |
| `'`        | 1.9 / 6.0 / 21.0      | 0.0 / 0.1 / 0.3        |
| `"`        | 0.7 / 4.1 / 20.9      | 0.0 / 0.1 / 0.3        |
| `x"*>'"`   | 6.5 / 8.0 / 45.7      | 15.9 / 192 / -         |

A lone quote repeated is linear in Prism (each quote fails at once; the string regex sees the
next quote and stops) and grows 3.5-5x per 4x in ours (each failed quote's scan records a memo
entry; the reviewer measured 1M at 132 ms): below the 8x gate, slightly superlinear from the
Map. `x"*>'"` is in the same family as `n"*>"'` (quadratic in Prism). The first two of the
table are quadratic in Prism (on one line, each string swallows the comment that starts
inside it, which ran to the end of the line, and the rematch finds the next `*>`'s comment, again
to the end of the line); ours is linear on them (the comment search and each quote's string are
memoized, the line end is a lookup). They are `growth` cases in `cobol.test.ts`, with a check that
the cascade's tokens are Prism's. Also probed at 4k/16k/64k, linear for both: `"*>`,
`"a *> b"`, `'"*>`, `x"'`, `"` + newline, `'a` + newline, `"""'`, `*> "`, `'''"`, `pic x(`,
`PIC 9.`, `\n *'"*>'`, `" *> '" '`, `'*>''`, `"*>""`, `1.5x `, `-`.

An earlier `level` memoized its line-by-line search; `\n\n` was then 50 ms at 256k (a map entry per
line). `level` is never searched again in a rematch (no greedy pattern follows it, and its digits
can't overlap a comment or string token), so it is now a plain scan.

## Speed

From `check-language` (274 corpus files, 632,625 characters):
`warmMs {"ours":39.5,"prism":26.6}`, ratio 1.48; cold 90.3 ms against 54.2 ms (earlier runs:
1.41, 31.5 against 22.4 ms). Linear everywhere, within 2x of Prism warm; not profiled further.

## For a reviewer

- `comment` checks the first `*` after `from` with `from` as the lookbehind's bound; past it the
  spaces before any later `*` start after an earlier `*` (at `from` or later), so whether a `*`
  starts a comment no longer depends on `from` and that search is memoized on the text.
- `string`'s "first quote at or after k whose string ends" is memoized too; only the prefix
  letter depends on `from`.
- The corpus is RosettaCode's COBOL solutions (530, every other one taken), Prism's fixtures and
  one local file (gnucobol's `hello.cbl` in `/nix/store`); `test/corpus/github.json` has no COBOL
  files and no other COBOL sources exist on this machine. Real-world mainframe code (fixed-format
  sequence numbers in columns 1-6, `*` indicators in column 7, copybooks) is only what
  RosettaCode has.
