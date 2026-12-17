# j

`src/languages/j.ts`: prism-j.js as Obsidian loads it. No other component modifies it, it has no
hook and no `inside` grammars, and it is built on no other language. The effective grammar
(`scripts/dump-grammar.ts j 3`) is prismjs 1.30.0's file. Prism knows it only as `j`.

Only `comment` and `string` are greedy; the other seven patterns run on the fragments between
tokens. None of the patterns has a lookbehind group, a flag or an alias besides `verb` →
`keyword`, `adverb` → `builtin`, `conjunction` → `variable`.

## Prism quirks reproduced

- **Comments** (`\bNB\..*`): `NB.` needs a `\b` before it, so `aNB.` and `1NB.` and `_NB.` are
  no comments (`NB.` after a non-word character, at the start, after `'` or `+`, is). The `.*`
  stops at every line terminator, U+2028 and U+2029 included. Case-sensitive (`nb.` isn't one).
- **Strings** (`'(?:''|[^'\r\n])*'`): only `\r` and `\n` end a string unclosed; U+2028 is an
  ordinary character inside. The loop takes doubled quotes, so an unclosed string after a doubled
  quote (`'a''b` to the line end) gives the last doubled quote back and closes on its first half
  (`'a'`), leaving `'b`. Without a doubled quote there is no match from that quote, and the next
  quote is past the line end, so the search jumps to it.
- **Keywords**: the `\b` after the first group (`CR`, `def`, `define`, …) makes `CRLF`, `verbs`
  plain names, while the control words end in `.` without a `\b` check after it. `for_\w+.`,
  `goto_\w+.`, `label_\w+.` take the whole run of word characters (so `for_.` is no keyword, and
  no other control word shares their prefix). `catch[dt]?.`, `elseif.` after `else` fails.
- **Verbs, adverbs, conjunctions, operators** have no `\b`: they match inside names (`ix:` has
  the verb `x:`, `abc` has no match, `Ab.` has none but `b.` is an adverb at the next position).
  The verb's negative lookahead `(?!\^:|;\.|[=!][.:])` blocks every alternative at that position
  (`=:` is no `=` verb; it is left for `operator`; `^:` and `;.` for `conjunction`).
- **Numbers**: `\b_?` then a numeral or `_\b(?!\.)`. `_?` is tried with the underscore first:
  `__` is one number, `_.` is none (`operator`), `_:` is left to the verb, `_5:` (verb first) too.
  `(?!\d:)` only looks at the first digit (`12:` is a number `1` after the verb `2:` took `2:`).
  Everything after the first digits is optional, so each part takes what it can: exponent-like
  parts `ad|ar|[ejpx]` with `_?\d+(?:\.\d+)?` (`1a`, `1e`, `1e_` stay `1`), then a base part
  `b_?[\da-z]+(?:\.[\da-z]+)?` (lower case only: `16bF` is `16`). No `\b` at the end.

## Planted bugs

Each bug was planted alone in a copy of `j.ts`, the suite (`test/parity/j.test.ts`) run, and the
file restored from the copy (`cp`):

| Bug                                                                       | Caught by                                                      |
| ------------------------------------------------------------------------- | -------------------------------------------------------------- |
| backtracking: an unclosed string doesn't give back its last doubled quote | `string[0]`, random tokens (plain, other whitespace, long)     |
| `\b` edge: `NB.` accepted after a word character                          | `comment[0]`, random tokens (all three)                        |
| line terminator: U+2028 ends a string (only `\r` `\n` do)                 | `string[0]`, random tokens (all three)                         |
| lookahead: `(?!\d:)` dropped from numbers                                 | `number[0]` (tokens can't show it: the verb `\d:` comes first) |
| lookahead: the verb's `(?!…)` blocks `=.` `=:` but not `!.` `!:`          | `verb[0]`, random tokens (all three), real files               |
| keyword's `\b` after `CR`, `def`, … dropped (`CRLF`, `define` as `def`)   | `keyword[0]`, random tokens (all three), real files            |
| case folding: the base part takes upper-case letters (`16bF`)             | `number[0]`, random tokens (all three)                         |
| a fraction `.` taken without a digit after it (`1.` as a number)          | `number[0]`, random tokens (all three), real files             |

Two further plants turned out equivalent, not missed: returning "no keyword" instead of trying
the next control word after an empty `for_\w+` (no later control word starts with `for_`,
`goto_` or `label_`), and taking the base part's `_` without a `[\da-z]` after it (then
`[\da-z]+` fails either way).

## Growth

The growth search finds nothing on a quiet machine (0 of 997 inputs grow faster than 8x for 4x
the text). One run reported `\::u:.` at 8.4x (8 ms, noise at that size), and one run under a
load average of 42 on 16 cores reported a dozen 10 ms inputs at 9x to 15x, Prism alike; by hand
they are linear (`\::u:.` 16k / 64k / 256k: ours 30 / 26 / 105 ms, Prism 20 / 30 / 100 ms).
The final run reported `;::o.:` at 8.1x (6 ms): by hand at 16k / 64k / 256k / 1M ours 4.1 / 11.2 /
44.7 / 224 ms, Prism 4.4 / 6.6 / 48.4 ms (1M not run).
The run after it reported `|.C.` at 8.4x (6 ms, Prism 4.2x): ours 4.0 / 6.7 / 46.4 / 187 ms,
Prism 3.0 / 5.5 / 30.5 ms. Each run of the search flags at most one or two different repetitions
of two or three primitives at 6 to 10 ms, just over 8x: the timer's and the machine's noise at
that size (other sessions run heavy jobs here), not a superlinear scan.
`test/parity/j.test.ts` has `growth()` cases for `\::u:.` and `;::o.:`, for token-dense `+/ % # ` and for a string
over a comment opener (`' NB. ''\n`).

Probed by hand for rematch cascades (a string swallowing a comment that starts inside it,
comments over string openers, unclosed strings, doubled quotes, `\r` and U+2028 line ends),
repeated to 4k, 16k and 64k characters: all linear, e.g. `' NB. ''\n` 0.9 / 2.2 / 8.0 ms,
`'a''\n` 0.3 / 1.5 / 10.0 ms, `NB. '\n'` 1.5 / 2.6 / 9.5 ms (Prism at 4k / 16k: 0.4 / 1.0,
0.4 / 0.9, 1.1 / 2.6 ms). A string that swallows a comment ends on its own line, and the rematch
only retries the comment on the string's line tail, so a swallow never spreads. The string body
scan is memoized per position (`j-string`), as SQL's is, for long runs of doubled quotes.

## Speed

`check-language` (load average 11): 292 files (RosettaCode and Prism's fixtures), 77,130
characters, warm: ours 6.2 to 7.7 ms, Prism 4.9 ms (1.26x to 1.56x over two runs); cold: 22 to 25
ms against 16 to 20 ms. Without the first-character table in the one-, two- and three-character
patterns it measured 1.62x (another run, other load). J is token-dense (nearly every character is a primitive), so the seven patterns that
aren't greedy run on very short fragments, where a call per pattern per fragment dominates.

## Real code

No J files exist on this machine (`test/corpus/j.txt` lists none), and `test/corpus/github.json`
has no `j` entry: the corpus is 300 of RosettaCode's 3,397 J solutions (every nth) and Prism's
fixtures.
