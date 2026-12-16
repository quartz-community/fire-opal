# fortran

`src/languages/fortran.ts`: prism-fortran.js as Obsidian loads it. No other component modifies
it and it has no hook; the effective grammar (`scripts/dump-grammar.ts fortran 3`) is prismjs
1.30.0's file. Prism knows it only as `fortran`. It requires no other language; its one inside
grammar (`string` → `comment`) is its own. No shared file changed apart from `registry.ts`
(generated).

Only `comment` is greedy: every other pattern runs on the text between tokens (a fragment), so
`\b`, lookbehinds and lookaheads stop at a fragment's edges.

## Prism quirks reproduced

- `quoted-number` (`[BOZ](['"])[A-F0-9]+\1`, `i`): one hex digit or more and the same quote;
  `B''`, `z'g'` and `Z'1"` are nothing. Its alias is `number`.
- `string` (not greedy) `(?:\b\w+_)?(['"])(?:\1\1|&(?:\r\n?|\n)(?:[ \t]*!.*(?:\r\n?|\n)|(?![ \t]*!))|(?!\1).)*(?:\1|&)`:
  - The loop's alternatives exclude each other (or the other one dies at once: `\r` without its
    `\n`, `.` taking the `&` before a line break), so it follows one path. Where it gets stuck
    (a line break that no `&` continues, the end of the text) short of a lone quote, the regex
    backs off to the **last** doubled quote or `&` on the way and closes on it: `'a''b` (end of
    line) is `'a'`, `'a&b` is `'a&`, `'a&b''c` is `'a&b'`. An `&` always gives a string.
  - `&` then a line break continues the string on the next line; if that line is `[ \t]*!…`
    (only spaces and tabs, not `\s`) the whole line is skipped and so is its line break, which
    has to be `\r`, `\n` or `\r\n` (`.*` ending at U+2028 or the end of the text fails that
    branch, and the string closes on the `&`).
  - A kind prefix `\b\w+_` belongs to the string only as a whole word ending in `_` with at least
    one character before the `_` (`kind_'x'`, `a_b_'z'`, `1_'n'`; `_'q'` is just the string),
    and only if it starts at the fragment's start or later.
  - The scan is memoized per quote kind (`fortran-string-'`, `fortran-string-"`), storing either
    the close or the last place to close on, as SQL's quoted texts do.
  - Inside, `comment` `(&(?:\r\n?|\n)\s*)!.*` uses `\s*` (line breaks and U+00A0 included), unlike
    the string's own `[ \t]*`.
- `comment` `!.*` (greedy): it swallows strings that start after the `!` on its line (tokens
  already found), then strings are tried again on what is left of a swallowed multi-line string.
- `boolean` `\.(?:FALSE|TRUE)\.(?:_\w+)?`: the kind suffix needs a word character after `_`.
- `number` `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[ED][+-]?\d+)?(?:_\w+)?`:
  - `1.eq.` gives `1.` (the dot is the number's), so no `.eq.` operator follows.
  - An exponent needs a digit (`1e+` gives `1`); a sign without a digit is given back.
  - Digits inside a word (`x1`) are nothing; `.5` needs no word character before the dot.
- `keyword` (four patterns, `i`, ASCII-only folding: `ſtop` and `Kind` with the Kelvin sign are
  not keywords):
  - ` ?` in `DOUBLE ?PRECISION`, `BLOCK ?DATA`, `GO ?TO`, `END ?` is exactly one U+0020;
    `end  do` gives `do` (keyword 1) and `end` (keyword 2).
  - `(?:END ?)?(…)`: `end do`, `enddo`, `END IF` are one token; `end` alone is left to the
    statements pattern.
  - `MODULE(?! PROCEDURE)` (the lookahead folds case too): `module procedure` is the statements
    pattern's `MODULE PROCEDURE`. `module procedures` is no keyword at all: the lookahead fails
    keyword 1 and `\b` fails `MODULE PROCEDURE` in keyword 2.
  - `IMPLICIT(?: NONE)?`: `implicit nonex` gives `implicit`. `ELSE` is tried before `ELSEIF`.
- `operator[0]`: `**`, `//`, `=>`, `==`, `/=`, `<=`/`>=`, `::` before the single characters;
  `.[A-Z]+.` (ASCII letters only: `.a1.` is nothing).
- `operator[1]` `(^|(?!\().)\/(?!\))` (lookbehind): a `/` at a fragment's start, or after a
  character that isn't `(` or a line break, and not before `)`. `(/` and `/)` are punctuation.

## Planted bugs

Each bug was planted alone in a copy of `fortran.ts`, `test/parity/fortran.test.ts` run, and the
file restored from the copy (`cp`):

| Bug                                                                                      | Result                     |
| ---------------------------------------------------------------------------------------- | -------------------------- |
| string: close on the first doubled quote on the way instead of the last (backtracking)   | caught (4 tests)           |
| string: a doubled quote closes the string (escape rule)                                  | caught (5 tests)           |
| string: `\r` alone not a line break after `&` (line terminators)                         | caught (5 tests)           |
| string: `\s*` instead of `[ \t]*` before a continued line's `!`                          | caught (4 tests)           |
| string: kind prefix of one character (`_'x'`)                                            | caught (4 tests)           |
| `operator[1]`: lookbehind character before `from` accepted (lookbehind edge)             | caught (1 test)            |
| keywords: Unicode case folding (`toLowerCase`) instead of ASCII                          | caught (1 test)            |
| keyword 1: `MODULE(?! PROCEDURE)` lookahead dropped                                      | caught (5 tests)           |
| number: exponent sign without digits kept                                                | caught (4 tests)           |
| string memo: a stored fallback before the reading position used (no `-v - 2 >= k` check) | survived: equivalent (see) |

The last one: a scan that fails has no fallback on its way (a doubled quote or `&` gives a match),
and a scan that succeeds ends the matcher call; the memo lives as long as its fragment, so no scan
reads a fallback another scan stored behind its own start. The check is kept as a guard.

## Growth

`scripts/growth.ts` (via `check-language`): 0 of 646 inputs grow faster than 8x. Rematch cascades
probed by hand (each unit repeated, ms, ours / Prism, best of three):

| Unit            | 4k        | 16k       | 64k (ours) |
| --------------- | --------- | --------- | ---------- |
| `!'&\n`         | 4.0 / 2.2 | 3.1 / 4.2 | 14.6       |
| `'&\n!`         | 0.7 / 3.0 | 3.2 / 4.4 | 16.9       |
| `'&\n!\n`       | 0.5 / 0.3 | 2.1 / 1.4 | 10.9       |
| `!"&\n  !'\n`   | 1.8 / 1.8 | 2.6 / 2.1 | 12.7       |
| `'&\r\n! c\r\n` | 1.0 / 0.6 | 1.5 / 0.8 | 5.4        |
| `"'!&\n`        | 1.2 / 0.4 | 2.8 / 0.8 | 6.7        |
| `'a`, `'&`      | 1.8 / 0.3 | 1.6 / 1.7 | 10.7       |
| `''`            | 0.2 / 0.0 | 1.0 / 0.0 | 2.4        |

All linear; no superlinear input was found, so there is no `growth()` block. A failing string
scan has no `&` and no quote of its kind on its way, so it stays on one line, and each line fails
at most once per quote kind; a succeeding one ends at its last fallback, after which nothing on
the line is rescanned.

## Speed

`check-language` on 330 files (993,717 characters):
`{"coldMs":{"ours":151.4,"prism":95},"warmMs":{"ours":59.2,"prism":38.3},"warmRatio":1.55}`
(an earlier run: warm 66.1 / 44.8 ms, ratio 1.48).

## For a reviewer

- The string loop's reduction to one path with "back off to the last fallback" (`stringEnd`) is
  the one non-obvious step; the planted bugs above exercise it.
- The corpus: RosettaCode's solutions (256 after sampling), Prism's 7 fixtures, and 63 local files (67 listed, 4 of them absent in this checkout's store)
  (numpy's f2py tests, FFTW's Fortran interfaces, CMake's Fortran probes). No GitHub files are
  listed for Fortran in `test/corpus/github.json`.
