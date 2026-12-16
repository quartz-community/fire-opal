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
  `B''`, `z'g'` and `Z'1"` are nothing. Its alias is `number`. In a long text its starts are
  listed once, on the whole text (`located`), and looked up by binary search: a rematch fragment
  runs to the end of the text, and searching it again each time is quadratic (see Growth).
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
  - The scan runs on the whole text (`located`), stopping at the fragment's end as if the text
    ended there, and long scans (from the 65th step, every 16th position: a later scan that
    joins the path meets one within 16 steps) are memoized there per quote kind
    (`fortran-string-'`, `fortran-string-"`): for each position, the close or the last place to
    close on (`-(position + 2)`; one before the reading position is the reader's own business:
    the `-v - 2 >= k` check), and how far the scan read (`…-reach`). An entry holds for a reader
    whose fragment contains every character the scan read; a scan that read up to its fragment's
    end holds only for a fragment with the same end. The character after a lone closing quote
    doesn't count as read (any character but the quote closes it as the end of the text does), so
    a rematch fragment that ends at that quote reads the entry.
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
| string memo: a stored fallback before the reading position used (no `-v - 2 >= k` check) | caught (3 tests)           |
| string memo per fragment, not on the whole text (the fix for the cascade reverted)       | caught (5 growth tests)    |
| quoted-number list per fragment, not on the whole text                                   | caught (5 growth tests)    |
| quoted-number lookup: binary search skips a start at `from`                              | caught (3 tests)           |
| string memo: a stored close read as `close + 1`                                          | survived: equivalent (see) |
| string memo: the read extent not checked (`w <= limit`, or same fragment end)            | survived: equivalent (see) |
| quoted-number lookup: a match past the fragment's end accepted                           | survived: equivalent (see) |

A reviewer's eight further plants (the string comment's `\s*`, U+2028 after a comment line, `\B`
before `.5`, a line terminator as `operator[1]`'s lookbehind, a doubled quote's fallback,
`IMPLICIT(?: NONE)?` order, the boolean's `_\w`, `(?!\1).` at U+2028/U+2029) were all caught.

The equivalent ones, each also run against 3,000 to 4,000 targeted inputs (260 to 1,500
characters, cascade units repeated up to 60 times) without a difference:

- A memo entry is read again only from a rematch fragment: the remainder of a string the greedy
  comment swallowed, which ends at that string's end. When the entry's scan made that string, its
  outcome is that end (a close, or the last `&`/doubled quote + 1), so a reader gets the
  fragment's end either way; a stored close read as `close + 1` lies past the fragment, and the
  engine cuts a match at the fragment's end (`str.slice`), as the right one does. When the entry's
  scan was itself in such a fragment, the reader's fragment has the same end. So the extent check
  never rejects an entry whose outcome would differ; it is kept as the guard that makes the memo
  correct whatever the fragments are.
- A quoted number crossing a fragment's end: fragments end where a later token starts. In the
  first pass (quoted-number is the first pattern, on the whole text) every candidate in plain text
  is found leftmost, so one that reaches into a later token would have been that token. A rematch
  fragment ends at a string's closing quote or `&`, and a candidate reaching past it would need
  its hex digits to run over that character. The check is kept as a guard.

## Growth

`scripts/growth.ts` (via `check-language`): 0 or 1 of 655 inputs grow faster than 8x (the
last run: `(/)//interface`, 12.0x, 5 ms; before it `_'q'`, 9.2x, 6 ms, and none). Runs on a
loaded machine (a load average of 8 to 20) flag inputs that take a few milliseconds, a different
one each time: `.5` (9.7x, 5 ms),
`double precision` (9.7x, 6 ms), and in one run twelve others at 5 to 9 ms (`'`, `'a&\n  b'`,
`'a&\n  ! c\n  &b'`, `&\r'1e+`, `&\n\n!`, `-`, `<`, `>=`, `=`, `==`, `/`,
`a = (/ 1, 2, 3 /)\nforall&`). All are linear at sizes where the timer doesn't decide (ms, ours /
Prism, best of three, on the same loaded machine):

| Unit                         | 16k       | 64k         | 256k          |
| ---------------------------- | --------- | ----------- | ------------- |
| `double precision`           | 3.3 / 0.3 | 12.7 / 1.3  | 52.9 / 5.1    |
| `.5`                         | 3.0 / 1.6 | 15.8 / 14.0 | 95.0 / 139.9  |
| `_'q'`                       | 8.4 / 2.4 | 26.7 / 26.0 | 128.6 / 63.7  |
| `(/)//interface`             | 3.3 / 1.4 | 5.4 / 2.4   | 27.2 / 23.9   |
| `-`                          | 4.9 / 4.5 | 20.0 / 16.1 | 144.6 / 133.0 |
| `'a&\n  ! c\n  &b'`          | 6.0 / 2.8 | 28.9 / 2.2  | 61.6 / 6.8    |
| `'` (before / after)         | 1.2 / 0.5 | 4.8 / 0.6   | 21.5 / 2.6    |
| `'a&\n  b'` (before / after) | 4.0 / 1.8 | 8.5 / 1.6   | 41.4 / 7.4    |

The last two rows are ours before and after recording every 16th position of a long string scan
instead of every one (a map entry per character made one long scan cost ~80 ns a character).

### Rematch cascades (quadratic in Prism, linear here)

The string from each `"` (or `'`) continues over `&` + line break and `!…` comment lines (which
the string skips whole) to the end of the text, where it closes on its last `&`. The greedy
comment `!"&` that starts one character earlier swallows it, and the patterns before `comment`
run again on the rest, a new fragment that runs to the end of the text: a string scan from the
next `"` to the end again, and the quoted-number search to the end again. Prism is quadratic;
ours was too (about 2x Prism) until both were looked up on the whole text: the string scan
memoized there (see `string` above), quoted numbers listed once. A per-fragment memo died with
each fragment, and a plain quoted-number search scanned to the end every time.

ms, ours / Prism, best of three (Prism at 64k from the review: `'&\n!"&\n` 3,105 ms):

| Unit         | 4k         | 16k        | 64k (ours) | 256k (ours) |
| ------------ | ---------- | ---------- | ---------- | ----------- |
| `&\n!"&\n`   | 4.0 / 29.3 | 20.2 / 366 | 88         | 329         |
| `'&\n!"&\n`  | 2.6 / 9.1  | 9.3 / 146  | 43         | 162         |
| `&\n  !'&\n` | 3.3 / 15.3 | 14.8 / 229 | 59         | 249         |
| `!z'1&\n&\n` | 3.0 / 14.0 | 14.1 / 226 | 56         | 241         |
| `&\r\n&\n!"` | 3.7 / 16.2 | 17.7 / 274 | 72         | 311         |

They are the `growth()` block in `test/parity/fortran.test.ts`; long copies of them are fuzz
pieces, so the memo's reads (closes and fallbacks) run in the parity tests. Other units probed by
hand, linear in both before and after (4k / 16k, ours / Prism, before the change):

| Unit            | 4k        | 16k       |
| --------------- | --------- | --------- |
| `!'&\n`         | 4.0 / 2.2 | 3.1 / 4.2 |
| `'&\n!`         | 0.7 / 3.0 | 3.2 / 4.4 |
| `'&\n!\n`       | 0.5 / 0.3 | 2.1 / 1.4 |
| `!"&\n  !'\n`   | 1.8 / 1.8 | 2.6 / 2.1 |
| `'&\r\n! c\r\n` | 1.0 / 0.6 | 1.5 / 0.8 |
| `"'!&\n`        | 1.2 / 0.4 | 2.8 / 0.8 |
| `'a`, `'&`      | 1.8 / 0.3 | 1.6 / 1.7 |
| `''`            | 0.2 / 0.0 | 1.0 / 0.0 |

## Speed

`check-language` on 330 files (993,717 characters):
`{"coldMs":{"ours":154,"prism":73.4},"warmMs":{"ours":59.6,"prism":40.7},"warmRatio":1.46}`
(before the cascade fix: warm 59.2 / 38.3 ms, ratio 1.55). Looking quoted numbers up costs
nothing extra in ordinary code: the list is built in one pass, as the plain search scanned the
text once; a memoized search per position (an earlier attempt) cost a map entry per character
and doubled the warm time.

## For a reviewer

- The string loop's reduction to one path with "back off to the last fallback" (`stringEnd`) is
  the one non-obvious step; the planted bugs above exercise it.
- The string memo and the quoted-number list live on the whole text, not the fragment, for the
  rematch cascades (Growth); the memo's entries say how far their scan read, so that a fragment
  that ends earlier doesn't take an outcome that depended on characters it doesn't have.
- The corpus: RosettaCode's solutions (256 after sampling), Prism's 7 fixtures, and 63 local files (67 listed, 4 of them absent in this checkout's store)
  (numpy's f2py tests, FFTW's Fortran interfaces, CMake's Fortran probes). No GitHub files are
  listed for Fortran in `test/corpus/github.json`.
