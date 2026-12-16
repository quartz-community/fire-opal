# d

`src/languages/d.ts`: prism-d.js as Obsidian loads it. It extends clike, replaces `comment`,
`string`, `keyword`, `number` and `operator`, and inserts `char` (before `string`), `property`
(before `keyword`) and `register` (before `function`, alias `variable`). No other component
modifies it, and it has no hook. The effective grammar (`scripts/dump-grammar.ts d 3`) is
prismjs 1.30.0's file. Prism knows it only as `d`.

## Reused from clike

`class-name[0]` (with its inside grammar), `boolean[0]`, `function[0]` and `punctuation[0]` are
clike's (`extend` copies them unchanged), so `d.ts` uses `clikeMatchers` and clike's `class-name`
pattern object; the suite confirms Prism's copy of the inside grammar is clike's
(`class-name[0]: inside, Prism has clike's class-name[0]`). D's comments are not clike's (a block
comment needs its `*/`, the line comment's lookbehind allows `:`, and there are nested comments),
nor are its strings. No file outside D's own changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment[0]` (`^\s*#!.+`, greedy, no `m`): a shebang only at the start of the text, leading
  whitespace (line breaks too) included in the token; `#!` with nothing after it on its line is
  none.
- `comment[1]`, nested comments `/+ … +/`, "one level of nesting": after `/+`, the first `+/`
  closes it unless a `/+` comes first, which skips to the first `+/` after that `/+` (so a
  second level closes early: `/+ a /+ b /+ c +/ +/ +/` ends at the second `+/`). A `/+` whose
  `+/` never comes fails the comment where it starts (neither of the regex's units takes it), and
  the search moves on: `/+ /+ in +/` is a comment from the second `/+`. `/+/` doesn't close
  itself (the inner close is searched after its `/+`); `/++/` is a comment. The lookbehind is
  `[^\\]` (a `:` is fine, unlike clike), and a block comment needs its `*/` (clike's runs to the
  end).
- `char` (`'(?:\\(?:\W|\w+)|[^\\])'`, not greedy): `'''` is a char (any one character but a
  backslash), `'\''` too; after a backslash one non-word character (a line break too) or a whole
  run of word characters (`'\quot'`, `'é'`), with no giving back.
- `string[0]` (greedy, `m`): five alternatives tried at each start, all but the last at a letter
  that starts a word, right before a `"`. So a `"` at `d` is tried as `r"`, `x"` or `q"` at
  `d - 1` first (only with no word character before the letter: `br"x"` is the string `"x"`),
  then as a plain string at `d`.
  - `r"…"` and `x"…"` take backslash escapes like `"…"` (Prism's regex does, D doesn't), and all
    three take a `[cwd]` suffix.
  - `q"[…]"` (and `()`, `<>`, `{}`): the first closer followed by `"`, no nesting.
  - `q"IDENT … IDENT"`: the identifier is the whole word run (it can't start with a digit) and
    must end at a line terminator (`$`); the closing `IDENT"` must be at a line start (after any
    of `\n`, `\r`, U+2028, U+2029: between `\r` and `\n` is one too). At the end of the text
    there is no line start after it.
  - `q"(.)…\2"`: any character but a line terminator is a delimiter, up to the first time it is
    followed by `"`. This is tried after the two above fail: an unclosed `q"[…` ends at the first
    `["`, and an unclosed `q"EOS` at the first `E"`. `q"""` is a string (delimiter `"`).
- `string[1]` (`\bq\{(?:\{[^{}]*\}|[^{}])*\}`, greedy, alias `token-string`): one level of inner
  braces; a `{` whose next brace is another `{` (or none) fails it (`q{{{a}}}` is none).
- `property` is `\B@\w*`: a lone `@` is a property, `a@b` has none.
- `keyword` is `\$|\b(?:…)\b`: a `$` alone is a keyword. `foreach_reverse` comes after `foreach`
  in the list (the `\b` sends it on); `__TIMESTAMP__` before `__TIME__`.
- `register` (case-sensitive): whole words only (every alternative is word characters), so
  `EAXX`, `eax`, `XMM16` and `R16` are none; `ST(0)` to `ST(7)` are one token, `ST(8)` gives `ST`.
- `number`, with `i` (ASCII-only folding):
  - hex: `0x` and an optional `.` need a hex digit next (`0x.` and `0x` are none here); the
    fraction is refused before `..` (`0x1..2` is `0x1`); the exponent is `p` with hex digits
    (`0xAP+_` is one number); then up to four of `ulfi`. No final `\b`: `0x1g` gives `0x1`.
  - decimal: `((?:\.\.)?)` is a lookbehind group, tried first at each start, so `..5` gives `5`
    and `...5` gives `.5`, while a fragment that starts at the second `.` of `..5` gives `.5`.
    `0b` with an optional `.` needs a digit next (any digit: `0b29` is one number); otherwise
    `\b` and the `0` alone (`0bx` gives `0`). No final `\b`: `1abc` gives `1`, `1ulfiu` gives
    `1ulfi`.
- `operator`: `!in` and `!is` need a non-word character after them (`!ins` is `!`); `in` and `is`
  as words are operators (the keyword `in` doesn't exist in D's list); `.` alone is punctuation,
  `..` and `...` operators; `^^=`, `>>>=`, `!<>=` are one operator each.

## Planted bugs

Each bug was planted alone in a copy of `d.ts`, the suite (`test/parity/d.test.ts`) run, and the
file restored from the copy (`cp`):

| Bug                                                                       | Caught by                                     |
| ------------------------------------------------------------------------- | --------------------------------------------- |
| `0b.` / `0bx`: no fallback to the number `0` (backtracking)               | `number[1]`, random tokens (all three kinds)  |
| comment: the lookbehind character may lie before `from` (lookbehind edge) | `comment[1]`, random tokens (all three kinds) |
| char: a backslash doesn't take a line terminator (escape rule)            | `char[0]`, random tokens (all three kinds)    |
| `q"IDENT`: only `\n` ends the identifier's line (line terminator)         | `string[0]`, random tokens (all three kinds)  |
| hex exponent: only a lower-case `p` (case folding)                        | `number[0]`, random tokens (all three kinds)  |
| nested comment: the inner close searched from the `+` of `/+` (`/+/`)     | `comment[1]`, random tokens (all three kinds) |
| decimal: the `..` lookbehind may start before `from` (lookbehind edge)    | `number[1]`                                   |
| memo: `"` and backtick bodies share one memo                              | long random input                             |
| closing lines: only `\n` ends a line                                      | random tokens, long random input              |
| closing lines: a line-start word not followed by `"` is listed            | long random input                             |
| closing lines: searched from the second line start (`e + 2`)              | random tokens, long random input, growth test |
| closing lines: a trailing `_` dropped from the listed word                | long random input (`q"A_`, `\nA_"` pieces)    |

A plant that shared one memo between all `q"IDENT` identifiers (when each identifier had its
own) survived at first: the random inputs never had a failing `q"A` scan of more than 64 lines
followed by a `q"B` crossing the same lines. `d.test.ts` has a deterministic test for it
(`q"A\n"q"B\n`, many lines, a `B"` mid-line, then one at a line start); the identifiers are now
looked up in a table instead (see Growth), and the test stays.

A review planted these too, all caught: the `q"(.)` delimiter refusing only LF, the shebang's
`.+` refusing only LF, hex exponent digits decimal only, `ST(n)` without its `)`, a char escape
taking one word character, the `[ulfi]` suffix capped at 3, `!in`'s `\b` checked with `isDigit`,
a `q"IDENT` starting with a digit, the `"` and backtick memos shared, the `\b` before `r`/`x`/`q`
not looked at when the letter is at `from`, a `q"IDENT` ending only at LF or CR, the token string
without its `\b`, a decimal exponent starting with `_`, and a line comment ending only at LF.

One survived and is equivalent: the token-string body memo (`d-token-string`) renamed to the
nested comment's (`d-nested-comment`), so both scans share one map. `memoized` records only the
positions a scan reaches after its 64th step, that is positions a step returned: the nested
comment's steps return positions right after a `+/` (the character before is `/`), the token
string's right after an inner `}` (the character before is `}`). No position is in both sets,
so neither scan can find the other's entry, and the shared map gives the same results.

## Growth

The first growth search flagged `$` and `a$` repeated (ours 16x to 20x, Prism linear): the
keyword matcher searched keywords first and then `$` before the keyword, so with no keyword
left every search scanned to the end. It is now one pass that stops at either; `a$`, `$` and
`foreach_$ int ` are `growth("d", …)` cases.

A review found `q"IDENT` strings with a different identifier each (`q"I0` LF `q"I1` LF …,
`q"a` LF `q"b` LF …), unclosed, quadratic in Prism and in ours, ours 4 to 7 times slower: each
identifier had its own memo (`d-delimited-IDENT"`), so each scanned every line after it and
recorded every line start in a new map (16k to 64k characters: ours 193 ms to 3.1 s, Prism
35 ms to 464 ms). The closing lines are now one table per text, made on the first `q"IDENT`: one
pass over the line terminators lists each line start whose word is followed by a `"`, by word.
An identifier is a binary search in its list (16k to 64k characters: 3.9 ms to 5.4 ms; with an
`x` line between: 1.5 ms to 4.7 ms). `d.test.ts` checks the growth (four generated inputs, one
with CR LF and closing lines) and the tokens.

`check-language.ts` then flags one of 770 inputs, a cascade of Prism's own (below). Probes by
hand (units mixing openers of different greedy kinds, 4k to 16k characters, tokens equal at 1, 2,
5, 7 and 300 repetitions) and a review's triples search (tokens equal at 1, 2, 3, 5, 17 and 120
repetitions) found these, all Prism's own rematch cascades (ours, then Prism, 4k to 16k
characters):

| Family                                                               | Unit repeated  | Ours          | Prism         |
| -------------------------------------------------------------------- | -------------- | ------------- | ------------- |
| a token string swallows a string that closes in the next unit        | `q{"}`         | 17.2x, 1.33 s | 47.1x, 10.3 s |
|                                                                      | `q{x"}`        | 18.9x, 1.98 s | 21.9x, 6.5 s  |
|                                                                      | `q{q{"}}`      | 10.7x, 1.15 s | 45.7x, 6.8 s  |
|                                                                      | `q{"}` LF      | 17.3x, 864 ms | 44.2x, 6.2 s  |
|                                                                      | ``q{`}``       | 17.4x, 1.30 s | 46.9x, 9.9 s  |
|                                                                      | `q{"}q{`       | 17.1x, 620 ms | 44.0x, 4.5 s  |
|                                                                      | `q{/"}`        | 16.1x, 974 ms | 46.8x, 8.5 s  |
|                                                                      | `r"}q{`        | 18.1x, 1.08 s | 43.4x, 6.7 s  |
|                                                                      | `q{'"}`        | 15.6x, 1.01 s | 43.6x, 6.7 s  |
|                                                                      | `q{"'}`        | 16.1x, 1.07 s | 37.6x, 5.9 s  |
|                                                                      | ``q{`"}``      | 17.4x, 1.20 s | 44.0x, 7.7 s  |
|                                                                      | ``q{"`}``      | 16.0x, 1.18 s | 44.2x, 8.1 s  |
|                                                                      | ``q{x`}``      | 16.6x, 791 ms | 45.4x, 6.0 s  |
|                                                                      | `q{r"}`        | 16.2x, 794 ms | 45.6x, 6.0 s  |
| a string swallows a nested comment that ends in the next unit        | `+/+E"`        | 18.1x, 306 ms | 15.9x, 184 ms |
|                                                                      | `` +/+E` ``    | 19.2x, 304 ms | 17.2x, 196 ms |
| a token string, a string and a comment (nested or block) overlapping | `q{"/+}+/`     | 19.3x, 1.94 s | 18.2x, 1.30 s |
|                                                                      | `q{"/*}*/`     | 15.7x, 1.54 s | 18.4x, 921 ms |
|                                                                      | ``q{`/+}+/``   | 23.4x, 1.45 s | 19.2x, 615 ms |
| a string or q-string and a block comment overlapping across units    | `x"*/*/`       | 19.9x, 231 ms | 18.1x, 165 ms |
|                                                                      | `*/q"q"/`      | 18.3x, 383 ms | 16.6x, 367 ms |
|                                                                      | `q"/*/]"`      | 18.6x, 395 ms | 16.6x, 390 ms |
|                                                                      | `/*/+q"EOS` LF | 15.7x, 72 ms  | 19.2x, 84 ms  |

In `q{"}q{"}…` the string pattern runs first and finds `"}q{"` (two units' quotes), then the
token string `q{"}` overlaps that string and swallows it; the rematch runs `string[0]` over the
swallowed string's rest, which finds a string reaching into the next unit, which the next token
string swallows, and so on to the end of the text, once per unit. The engine follows Prism's
algorithm step for step, so these stay quadratic. Where Prism grows faster than quadratically
(about 45x) ours is 4 to 9 times faster; in the families with nested comments ours is 1.5 to 2.4 times
slower than Prism (about a third of the time is the engine's node walk, the rest the matchers'
lookups, `nextOccurrence`'s binary search where Prism's regex finds the next `/` a few characters
on; in the block-comment family ours is 1.0 to 1.4 times Prism's time). Fixing them needs a single-pass stage that reproduces the cascades' result, as for clike,
SQL and JSON. `CASCADES` in `test/parity/d.test.ts` checks the tokens at 1, 2, 3, 5, 17 and
300 repetitions, with no timing test.

Prism is quadratic and ours is linear for these (4k to 16k characters, ours, then Prism, Prism's
time at 16k); they are `growth("d", …)` cases:

- `"/+`: 2.5x / 14.2x (88 ms); `/+"`: 4.1x / 15.7x (95 ms); `` `/+ ``: 4.1x / 13.5x (91 ms)
- `"/*"`: 4.0x / 11.1x (14 ms); `q{/+}`: 4.3x / 16.9x (115 ms); `/+ /+`: 4.4x / 15.5x (153 ms)
- `q"EOS` LF: 4.7x / 20.0x (79 ms); `q"[`: 4.2x / 15.5x (114 ms); `q"/`: 4.2x / 15.9x (91 ms)
- `q"EOS` LF `EOS"/+`: 4.0x / 13.2x (45 ms); `` `//` ``: 4.4x / 12.6x (32 ms); `"'`: 4.2x /
  11.4x (25 ms)

Every far scan is a lookup or memoized: comments by `nextOccurrence` (`/`, `+/`, `/+`, `*/`) and
`nextLineEnd`; the nested comment body (`d-nested-comment`), the `"` and backtick bodies
(`d-string-dq`, `d-string-bt`; `r"` and `x"` share the `"` one), the token string body
(`d-token-string`, brace to brace by lookup) are memoized; a `q"IDENT` closes by lookup in the
text's table of closing lines (kept beside the `d-delimited-lines` memo, so it lives as long as
the text's index); `q"[…]"` and `q"(.)…"` close by `nextOccurrence`. A char is
at most a word long and needs no memo.

## Speed

From `scripts/check-language.ts d`, on 287 corpus files (407 k characters):
`{"coldMs":{"ours":73,"prism":35.2},"warmMs":{"ours":27.5,"prism":17.6},"warmRatio":1.57}`.
A profile shows the engine (`matchGrammar`, `tokenizeText`) first, then `keyword`, `register`
and `operator`, which run over every word; the register matcher checks the first letter and
length before looking a word up.

## For a reviewer

- Real D code is thin outside RosettaCode: `test/corpus/github.json` has no `d` entry, and this
  machine has only five real D files (`test/corpus/d.txt`: rainbow-delimiters' and
  nvim-treesitter-context's D samples, nixpkgs' gtkd `paths.d`, bison's `lalr1.d` skeleton).
  The 287 files are those, 273 RosettaCode solutions (every fifth of 1,362) and Prism's 9 fixtures. GitHub files
  (Phobos, dub, vibe.d) would add D's newer syntax: `q{}` token strings and `q"EOS` strings
  hardly occur in RosettaCode.
- `string[0]`'s order per start (letter at `d - 1` before the quote at `d`, and B, C, D for
  `q"`) is the least obvious part, together with the fallback from `q"[`/`q"IDENT` to the
  single-character delimiter.
