# perl

`src/languages/perl.ts` is prism-perl.js as Obsidian loads it. No other component modifies it,
it requires no other language, has no inside grammars and no hook. The effective grammar
(`scripts/dump-grammar.ts perl 3`) is prismjs 1.30.0's file: `comment` (POD, `#`), `string`
(quote-like `q qq qw qx`, `"`/`` ` ``, `'`), `regex` (`m qr`, `s tr y`, `/…/`), six `variable`
patterns, `filehandle` (alias `symbol`), `v-string` (alias `string`), `function`, `keyword`,
`number`, `operator`, `punctuation`. Every `comment`, `string` and `regex` pattern is greedy; the
rest are not. No regex flags other than `m` on POD (no `i`: nothing to case-fold). Prism knows it
only as `perl`. No shared file changed apart from `registry.ts` (generated).

## The grammar's data

prism-perl.js builds its three quote-like regexes from a list of delimiter alternatives (a free
delimiter, an alphanumeric one, and the `brackets` source: `()`, `{}`, `[]`, `<>`). `perl.ts`
keeps them as data (`QUOTE_LIKE`: operator names, number of delimited parts, modifier letters;
`BRACKETS`; `KEYWORDS`, `WORD_OPERATORS`, `SLASH_REGEX_FOLLOWERS`, `FILE_TESTS`), and the matchers
are built from it. `test/parity/perl.test.ts` ("the grammar's data is Obsidian's") rebuilds each
regex source from that data the way prism-perl.js does and compares it with the oracle's, so a
change in the data or in Prism shows up there.

## Prism quirks reproduced

- **POD** (`(^\s*)=\w[\s\S]*?=cut.*`, `m`, greedy, lookbehind): the group is a line start and any
  whitespace, line breaks included (`\n\n =head1` qualifies; `^` also after `\r`, U+2028 and
  U+2029), and it is not part of the token: the comment starts at the `=`. The line start must
  be at the search's start or later. The body ends at the first `=cut` anywhere (not only at a
  line start: `=a=cut` is a comment, `=cutx` closes too) and runs to the end of that line. Without
  a `=cut` after it, nothing is a POD comment; a later `=\w` can't find one either.
- **`#` comments** (`(^|[^\\$])#.*`): not after `\` or `$` (`$#a`, `\#`); `^` is the text's start
  only (no `m`), and the lookbehind character must be at the search's start or later.
- **Quote-like operators** (`q qq qw qx`, `m qr`, `s tr y`):
  - The name needs `\b` before it and no `[a-zA-Z0-9]` after it (`q_x_`, `s_a_b_` are fine:
    `_` is a delimiter). `\s*` may separate it from the delimiter (U+00A0, U+2028 too), and must
    before an alphanumeric delimiter (`s xaxbx`, `q a…a`). In English text, `it's a bad day` gives the regex token
    `s a bad da` (delimiter `a`, parts ` b` and `d d`).
  - The free delimiter is any character but ASCII letters and digits, whitespace and the
    openers `{([<`: closers (`)`, `]`, `}`, `>`), quotes, `#`, `=`, `_` and non-ASCII characters
    are delimiters. A backslash takes the next character; the first unescaped delimiter closes.
    `s`/`tr`/`y` take two parts with the same delimiter (`s/a/b/`).
  - **Brackets don't nest** (one level, unlike Ruby's): `q(a(b))` is no string (an opener inside
    fails it), `q(a\)b)` is. `s{a} {b}` and `s(a)[b]` take any bracket pair second, with
    whitespace between.
  - **A backslash as the delimiter** (`q\a\`): the loop takes everything but a backslash, and a
    backslash with any character, so it runs to the end of the text and gives back units until a
    backslash is next: the string ends after the _last_ backslash it can reach as a unit start
    (`lastBackslashBoundary`: the last run of backslashes, every second one from its start). For
    `s\…\…\`, the first part is the last such backslash that still has a backslash after it, the
    second part ends at the last one again.
  - Modifiers: `[msixpodualngc]*` after `m`/`qr`, `[msixpodualngcer]*` after `s`/`tr`/`y`, none
    after `q`. `s`/`tr`/`y` need `(^|[^-])` before (`-s/a/b/` is the file test `-s`).
- **`"…"` and `` `…` ``**: multi-line, a backslash takes any character; unclosed, the search moves
  to the next quote. **`'…'`**: CR and LF end it as a failure, a backslash takes any character but
  a line terminator (`\.`), U+2028 and U+2029 alone are fine (`[^'\\\r\n]`).
- **`/…/`**: one line (CR/LF fail it; a backslash before a line terminator too), modifiers
  `[msixpodualngc]*`, then the lookahead: whitespace and the end of the text, a CR or LF anywhere
  in that whitespace, one of `,.;})&|-+*~<>!?^`, or a word `and cmp eq ge gt le lt ne not or x
xor` with `\b`. When it fails, the modifiers give back letters one at a time: `/a/or` is the
  regex `/a/` followed by the operator `or`, and `/a/xor 1` is `/a/x` (the modifiers `xo`
  give back the `o`, and `or` follows).
- **Variables**: `${^POSTMATCH}`, `$^W` (`[A-Z_]`), `$#{`/`${` (sigil only, before `{`), names
  with `::` and `'` package separators (`$a'b`, `$::a`, trailing `::` kept: `$a::`; `$a:::b` is
  `$a::`), `$$` and `$a$b` as one name (`[\w$]`), `$1`, and the punctuation variables
  (`$_ @- $/ $\ %!`, but not `%=`, which stays an operator).
- **Filehandles**: `<…>` with no whitespace inside and not starting `<<` or `<=` (`<a<b>` is one
  filehandle), and `_` alone between non-word characters.
- **v-strings**: no `\b`: `abcv1` contains `v1`; `1.2.3` needs two dotted parts (`1.2` is a
  number).
- **`function`**: `sub` with `\b` before (not after: `sub` then spaces/tabs, not line breaks),
  then a word.
- **Numbers**: `0x`/`0b` with single `_` between digits and `\b` after; a decimal tries
  `digits.digits` first, then plain digits (`1.e5` is `1`, `1.5x` is nothing at the `1`, `1e5x`
  nothing); a number may start with `.` only after a word character (`a.5` has `.5`, ` .5` has
  `5`).
- **Operators**: file tests `-[rwxoRWXOezsfdlpSbctugkTBMAC]\b` (`-e $f`, not `-ex`), `x`/`x=`
  with `\b` before, the word operators with `\b` on both sides, and the symbol operators by
  first character (`<=>`, `<<=`, `**=`, `//=`, `...`).

## Planted bugs

Each bug was planted alone in a copy of `perl.ts`, the suite (`test/parity/perl.test.ts`) run,
and the file restored from the copy (`cp`, checked with `cmp`):

| Bug                                                                                        | Caught by                                                         |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `/…/` modifiers don't give back letters when the lookahead fails (backtracking)            | `regex[2]`, random tokens (all three kinds), memoized searches    |
| `s`/`tr`/`y`: the lookbehind character may sit before the search's start (lookbehind edge) | `regex[1]`, random tokens (all three kinds), memoized searches    |
| POD line start only after `\n` (not `\r`, U+2028, U+2029: `m`'s `^`)                       | `comment[0]`, random tokens (all three kinds)                     |
| backslash delimiter: last backslash without the run's parity                               | `string[0]`, `regex[0]`, `regex[1]`, random tokens                |
| `/…/` lookahead: U+2028 in the whitespace counted like CR/LF (line terminator rule)        | `regex[2]`, random tokens (all three kinds)                       |
| `'…'`: a backslash before U+2028/U+2029 continues the string (escape rule)                 | `string[2]`, random tokens (all three kinds)                      |
| decimal: no fallback to plain digits after `digits.digits` fails (backtracking)            | `number[0]`, random tokens (all three kinds)                      |
| one memo shared by all bracket pairs                                                       | memoized searches ("an unclosed scan…"), long random input        |
| `variable[0–2]`: sigil before `from` accepted (lookbehind edge of the lookup)              | `variable[0]`, `variable[1]`, `variable[2]`                       |
| `filehandle` scan not memoized on the whole text (the first version)                       | growth ("filehandle starts and lone underscores")                 |
| `$#` name: no retry without the `#`                                                        | not caught: equivalent (a `#` starts no name, so the retry fails) |
| POD: `=cut` looked for from `e + 1` instead of `e + 2`                                     | not caught: equivalent (`e + 1` is the `\w`, never a `=`)         |

There is no case folding in this grammar (no `i` flag), so no folding bug to plant.

## Growth

The growth search (`scripts/growth.ts perl 8 400`, via `check-language`) reports 3 or 4 of 1163
inputs. Three are Prism's own rematch cascades (below), where Prism grows faster than ours (Prism
~50–55x for 4x the text, ours ~16–18x). The fourth, in the last run only, `m{a}{b}er` (8.9x at
6 ms), is timer noise: re-timed it is linear (ours 2.0 / 2.5 / 8.8 / 45.4 / 192.5 ms at 4k / 16k
/ 64k / 256k / 1M characters).

Fixed (Prism quadratic, ours linear; in `test/parity/perl.test.ts`, `growth`). Times in ms at
4k / 16k / 64k characters:

| Unit     | Prism              | Ours                                                        |
| -------- | ------------------ | ----------------------------------------------------------- |
| `\n=x`   | 2.4 / 9.2 / 123.3  | 3.7 / 3.2 / 9.2                                             |
| ` \n =a` | 0.5 / 6.2 / 94.3   | 0.8 / 1.0 / 3.6                                             |
| `<a`     | 2.3 / 35.5 / 550.8 | 0.8 / 1.3 / 5.7                                             |
| `<a<`    | 1.7 / 24.4 / 361.2 | 0.6 / 1.5 / 4.7                                             |
| `<_`     | 2.5 / 34.5 / 550.5 | 5.4 / 7.9 / 26.1 (256k: 161.5); first version 2168.7 at 64k |

The POD search stops at the first `=\w` with a line start before it when no `=cut` follows
(Prism retries at every line start). `<_` was quadratic in the first version: each `<` scanned
to the end of its non-space run for a `>` and a `_` match right after it cut a new fragment, so
the next `<` scanned again. The stop (`>` or whitespace) is now memoized on the whole text
(`filehandleStop`, `located`).

**Prism's rematch cascades** (quadratic for us too, as the engine runs Prism's algorithm; tokens
compared at 1, 2, 3, 7 and 300 repetitions in `perl.test.ts`, no timing test). Two greedy
patterns whose matches overlap alternately: each greedy match swallows a token of another
greedy pattern that reaches into the next unit, and the rematch of what it swallowed finds a
token reaching into the unit after. Times in ms at 2k / 8k characters:

| Unit               | Prism          | Ours         |
| ------------------ | -------------- | ------------ |
| `"'`               | 94.9 / 5428.1  | 29.5 / 377.1 |
| `'"`               | 110.6 / 5306.6 | 22.2 / 472.1 |
| `` `' ``           | 99.9 / 5361.3  | 20.9 / 359.4 |
| `/'/;`             | 99.9 / 5203.4  | 15.9 / 269.1 |
| `'/"/;`            | 65.4 / 3387.7  | 17.1 / 396.2 |
| `"#'`              | 45.6 / 2244.4  | 15.7 / 259.3 |
| `"'q{`             | 80.0 / 4560.3  | 5.6 / 89.6   |
| `q!"`              | 31.3 / 1555.4  | 9.4 / 148.3  |
| `q a"`             | 20.5 / 1037.9  | 5.3 / 88.4   |
| `m a'`             | 35.8 / 1892.7  | 5.2 / 86.3   |
| `s{"}{'}`          | 17.1 / 851.4   | 4.8 / 101.3  |
| `qx/a/b/a/s\n=\n`  | 10.2 / 479.7   | 4.9 / 74.8   |
| `'\s\|a\|tr xaxbx` | 3.3 / 139.4    | 0.7 / 8.0    |

(also `'"/a/;`, `` '` ``, `"q!`, `"q a`, `qr'"`, `` `#' ``, `/'#/;`, `'"#`, `'"q{`, `"/'/;`, `/"/;`: same
shape.) The profile of `'"` at 16k characters is the engine (`matchGrammar`) and the garbage
collector; the matchers' share is small (their scans are memoized). At 16k characters Prism
needs about 40 s for `'"` repeated, ours 2 s.

Probed by hand and linear for us (4k / 16k, compared with Prism where it mattered): unclosed
`q(`, `q{a\}`, `s{a}`, `s{a}{`, `s/a/`, `s xa`, `q a`, `"`, `"\"`, `'\'`, `/a`, `/a/b`, `/\/`,
`q\a`, `s\a\`, `q\\`, `-s/a`, `$#`, `\#`, `a#`, `x=`, `1.2`, `v1`, `$a::`, and openers followed
by comment openers (`"#`, `'#`, `` `# ``, `q{#`, `q/#`, `#'\n'`, `/#'/;`, `"'#`, `'#"`).

## Speed

From `check-language` (210 corpus files, 2.92M characters), the final run: warm ours 228.4 ms,
Prism 133.3 ms (1.71x); cold 279.6 / 154.4 ms. Earlier runs: 1.72x, 1.74x and 1.84x (busier
machine). Perl code is
dense in short tokens (sigils, punctuation), and the engine's own work is about a third of our
time. Tried and dropped: a per-text table of the positions where `q`/`m`/`s`/`tr`/`y` stand alone
(instead of stepping through every `s` by occurrence): no faster (1.83x). Kept: `variable[0–2]`
found by their `{^`, `^` and `{` (lookups) instead of a scan for sigils per fragment.

## For the reviewer

- The quote-like operators are the bulk of the module; the backslash-delimiter case
  (`lastBackslashBoundary`, two-part `s\…\…\`) was derived by hand from the regex's backtracking
  and is checked by the matcher comparison (pieces `q\a\`, `s\a\b\`, `\\`, `\\\`, …) and the
  planted parity bug.
- The greedy searches are memoized per text (`firstMatch`, `perl-*-first`, `perl-pod`), with
  validity made independent of `from` by handling the start (`from === 0`, the whitespace run at
  `from` for POD) before the memoized part.
- `docs` numbers are from this machine under load from other sessions; ratios, not absolute
  times, are what matter.
