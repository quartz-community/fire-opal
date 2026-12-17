# cue

`src/languages/cue.ts`: prism-cue.js as Obsidian loads it. No other component modifies it, and it
has no hook. The effective grammar (`scripts/dump-grammar.ts cue 3`) is prismjs 1.30.0's file.
Prism knows it only as `cue`, and it requires no other language. Its inside grammars are the
`string-literal`'s `{ escape, interpolation, string }` and the interpolation's
`{ punctuation, expression }`, whose `expression` holds CUE itself (as in Prism:
`…interpolation.inside.expression.inside = Prism.languages.cue`). Greedy: `comment`,
`string-literal`, and inside a string `escape` and `interpolation`. No shared file changed apart
from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (greedy) `\/\/.*`: to the next line terminator (`\r`, U+2028, U+2029 too). It runs
  before `string-literal`, so a string holding `//` first loses its rest to a comment and then
  swallows it again (rematch; see Growth).
- `string-literal` (greedy, lookbehind)
  `(^|[^#"'\\])(#*)(?:"""…"""|'''…'''|"…"|'…')(?!["'])\2`, with the escape
  `\\(?:(?!\2)|\2(?:[^()\r\n]|\([^()]*\)))`:
  - The hashes are the whole run of `#` before the quote (the lookbehind character can't be a
    `#`), and the character before them must be neither a quote nor `\`, or they start the text.
    So `\"a"`, `""a"` and `'"a"` have no string at the second quote, and `x\#"a"#` none at all.
  - At each position at most one unit of a string's loop applies (a character, a quote that
    doesn't close, an escape; with hashes, a `\` not followed by all of them is an escape of its
    own, a `\` followed by them needs one more character or a `(…)`), so the loop runs to where
    none applies, and giving units back never reaches another close. The consequences:
    - Without hashes, a close followed by a quote of either kind fails the whole string:
      `"a""` is no string at its first `"` (`""` at the second is), `"""a""""` and `"""a"""'`
      are none.
    - Single-quoted forms stop at `\r` and `\n` only: U+2028 and U+2029 are ordinary
      characters inside `"…"` and `'…'`.
    - An escape `\` (with the string's hashes) followed by `(`…`)` spans lines (`[^()]*`), also in
      a single-line string; one followed by `)`, `\r`, `\n`, the end, or a `(` whose next paren
      is `(` fails the string. `#"\(a)"#` is fine (the `\` is a one-character escape there).
    - A multi-line string's `"` (`'`) is a character unless `""` + the hashes follow:
      `#"""a"""b"""#` is one string.
  - A tripled quote tries the triple form first, then the single one (`"""` without a close is
    `""` and a `"` that opens a later string, when the third quote can start one).
- `escape` (greedy, alias `string`) and `interpolation` (greedy) start with
  `(?=[\s\S]*["'](#*)$)`: it captures the hashes after the token's last quote (the string's
  closing hashes), so `\#n` is an escape only in a `#"…"#` string, and holds up to that quote. Its
  `[\s\S]*` scans to the end of the string at every try, which makes Prism quadratic in a long
  string with many escapes (ours looks the closing hashes up once per search: see Growth).
  `escape`'s forms are tried in order: `U` + 1–8 hex digits, `u` + 1–4, `x` + 1–2, 2–3 digits,
  any character but `(`. So `\U`, `\u`, `\x` without hex digits and a single digit are the
  one-character form, and `\0000` is `\000` and `0`.
- `interpolation` `\\\1\([^()]*\)`: no parentheses inside. Its `punctuation` `^\\#*\(|\)$` is
  not greedy: `^` is the start of the fragment the pattern runs on.
- `keyword`, `boolean`, `builtin` `(^|[^\w$])(?:…)(?![\w$])`: every alternative is made of
  `[\w$]`, so a match is a whole run of `[\w$]` that is one of the words (`float16`, `int12`,
  `$int`, `x$int` are none; `é` is no word character, so `éint` has `int`).
- `attribute` `@[\w$]+(?=\s*\()` and `function` `(^|[^\w$])[a-z_$][\w$]*(?=\s*\()` (`i` without
  `u`: ASCII letters only): whole runs of `[\w$]` (giving a character back leaves a `[\w$]` where
  `\s*\(` needs a space or `(`); a run starting with a digit is no function.
- `number` (lookbehind `[^\w$.]`): every part of it but the `.` is made of word characters, so
  the greedy parse is the only one that can be followed by `(?![\w$])`, except that giving the
  fraction back (with its exponent and suffix) leaves the integer before its `.`, which can:
  `1.5x`, `1.5e`, `1.x`, `1.5Kx` are the number `1`; `1e5x`, `0b12`, `0o8` are none; `1..5` is
  `1.` (and `.5` is then at a fragment's start). `0b`, `0o` are lower case only; `0x`/`0X` both.
- `operator`: `_|_` (bottom) needs both underscores; a lone `_` or `.`/`..` is none (`.` is
  punctuation).

## Planted bugs

Each bug was planted alone in a copy of `cue.ts` (`cp` before, restored from the copy, compared
with `cmp`), and `test/parity/cue.test.ts` run:

| Bug                                                                           | Caught by                                                    |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| number: no fall-back to the integer before a `.` (backtracking)               | `number[0]`, random tokens (all three kinds)                 |
| string-literal: `\` accepted before the hashes (lookbehind edge)              | `string-literal[0]`, random tokens (all three kinds)         |
| string escape: `\` + too few hashes fails instead of being an escape (escape) | `string-literal[0]`, random tokens (all kinds), real files   |
| single-line strings end at U+2028 too (line-terminator rule)                  | `string-literal[0]`, random tokens (all three kinds)         |
| function: `[a-z_$]` without the `i` flag's upper case (case folding)          | `function[0]`, random tokens (all kinds), real files         |
| one memo for every number of hashes                                           | random tokens, long random input                             |
| triple close without `(?!["'])` (backtracking: `"""a""""`)                    | `string-literal[0]`, random tokens (all three kinds)         |
| escape: `\d{2,4}` instead of `\d{2,3}`                                        | `escape[0]`, random tokens (all three kinds)                 |
| keyword/boolean/builtin: lookbehind character before `from` accepted          | `keyword[0]`, `boolean[0]`, `builtin[0]` (matchers only)     |
| interpolation punctuation: `^` matched at `from > 0`                          | `interpolation[0] > punctuation[0]` (matchers only)          |
| no memo for a string's body scan                                              | growth: unclosed raw strings holding `//` (`#"//`, `#"""//`) |

Equivalent, not caught: `isNameStart` as `/[a-z_$]/iu` (Unicode case folding, which adds `ſ`
U+017F and the Kelvin sign U+212A). `function` only tries starts that are `[\w$]` characters
(ASCII), and on ASCII `/iu` and `/i` agree, so those two characters never reach it.

The keyword and punctuation plants are caught only by the matcher comparison: those patterns
aren't greedy, so the engine calls them at a fragment's start, where `from - 1` and `from > 0`
don't arise.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) flags nothing that holds: under
load it can report a few REVIEW entries at 5 to 30 ms, which are timer and garbage-collector
noise (re-measured at 256k to 1M characters they grow 3.3x to 4.8x per 4x).

Probed by hand: units mixing openers (`"`, `'`, `"""`, `'''`, `#"`, `#"""`, `//`, `\(`, `\`,
unclosed and with a close followed by a quote), at 4k / 16k / 64k characters, tokens compared
with Prism's at 1, 2, 3, 7 and 50 repetitions (all identical), and long strings with many
escapes and interpolations. Ours is linear on every one. Where Prism is quadratic, the unit is in
`test/parity/cue.test.ts` (`growth`), or (one long string, which a repeated unit can't give)
compared in the whole-string test. Times in ms (Prism and ours from source via tsx, best of
three):

| Unit                                         | Prism 4k / 16k / 64k  | Ours 4k / 16k / 64k |
| -------------------------------------------- | --------------------- | ------------------- |
| `"//"; `                                     | 6.7 / 14.1 / 207.1    | 5.7 / 3.8 / 21.9    |
| `'//'; `                                     | 1.3 / 13.1 / 168.3    | 2.4 / 3.7 / 15.3    |
| `#"//"#; `                                   | 2.1 / 10.1 / 141.7    | 0.8 / 2.9 / 10.4    |
| `"""//"""; `                                 | 1.8 / 7.4 / 104.4     | 3.7 / 3.1 / 6.9     |
| `"\(//)"; `                                  | 2.4 / 11.0 / 126.6    | 1.3 / 5.1 / 17.9    |
| `"\("//")"`                                  | 1.0 / 9.7 / 125.7     | 2.7 / 3.1 / 21.0    |
| `#"//` (unclosed)                            | 7.9 / 132.1 / 2076.0  | 2.3 / 4.7 / 13.7    |
| `#"""//` (unclosed)                          | 12.0 / 182.2 / 2853.0 | 1.5 / 6.6 / 27.5    |
| `"a"'//`                                     | 3.7 / 17.0 / 212.8    | 3.5 / 2.8 / 13.2    |
| `"""` + `\n` repeated + `"""`                | 6.2 / 101.6 / 1611.0  | 0.8 / 1.9 / 8.6     |
| `"""` + `\(a)` + line break repeated + `"""` | 6.9 / 89.7 / 1579.6   | 1.6 / 5.3 / 30.5    |
| `#"""` + `\#(a)\(b)` repeated + `"""#`       | 6.9 / 113.4 / 1609.9  | 0.8 / 3.7 / 17.6    |
| `"` + `\("a")` repeated + `"`                | 5.3 / 77.5 / 1107.5   | 1.0 / 4.4 / 29.0    |

The causes: a string holding `//` loses its rest to the (earlier, greedy) comment and swallows
it back, and each swallow makes Prism try the patterns again over the rest of the line or text
(a rematch cascade, as JavaScript's `"//"; `); in a long string, `escape`'s and
`interpolation`'s lookahead `[\s\S]*["'](#*)$` scans to the end of the string at every `\`.
Ours: the closing hashes are found once per search (by walking back over the trailing `#`), and
a string body's scan is memoized per quote kind, form and number of hashes.

The unclosed units (`#"//`, `#"""//`; `"a"'//` leaves an unclosed `'//…`) need that memo: each
string starts after a swallowed comment and scans its body to the end of the text, so without
the memo (planted: `memoized(() => undefined, …)`) `#"//` takes 2.6 s at 64k characters. Their
`growth` cases catch it; the closed units don't (each body scan stops at its own close).

Linear but slower than Prism on two degenerate inputs: `#'''"` repeated (one long unclosed
triple scan and one long unclosed single scan, recorded in the memo at every quote: 1M
characters, Prism 19 ms, ours 394 ms) and `"""` repeated (6 ms and 58 ms). Prism fails those in
one regex pass; ours pays for the memo entries. Real code never has a string scan that long.

## Speed

`check-language`: 151 real files (574,849 characters), warm: ours 17.4 ms, Prism 1083.7 ms
(ratio 0.02); cold 63.2 ms against 1100.6 ms.

## Corpus

No RosettaCode language for CUE. GitHub: 138 files (`test/corpus/github.json`, 15 repositories:
Timoni, Flux, KubeVela, Holos, cue-by-example, cuetorials, …; many are `cue get go` output from
Kubernetes types). Local: 3 distinct files (`nixos/.../bootspec.cue` and two Neovim plugin test
samples). Plus Prism's fixtures.
