# CIL

`src/languages/cil.ts`, from `prism-cil.js` (.NET Common Intermediate Language; no other
component changes it, no hook). Token types in Obsidian's order: `comment`, `string` (the only
greedy one), `directive` (alias `class-name`), `variable`, `keyword`, `function`, `boolean`,
`number`, `punctuation`. No inside grammars.

## Prism quirks reproduced

- **Strings end only at `\n` and `\r`** (`[^\\\r\n]`): U+2028 and U+2029 stay inside a string.
  A backslash escapes any one character, and `\r\n` as a pair (`"a\` + CRLF + `b"` is one
  string). A backslash at the end of the text leaves the string unclosed. Both quote kinds, no
  doubling.
- **`directive`** is `(^|\W)\.[a-z]+(?=\s)`: lower case only (no `i` flag), so `.Method ` is
  no directive; a word character before the `.` blocks it (`x.method `), and a `.` before it
  doesn't (`..ver ` gives `.ver`). Any `\s` follows, U+00A0 and U+2028 included. `.entrypoint`
  at the end of a code block (nothing after it) is no directive.
- **`keyword`**: every alternative is word characters between two `\b`, so a keyword is a whole
  word from the expanded list (`int8`…`uint64`, `final`/`finally`, `native`/`nativeType` with a
  capital T, `object`/`objectref`, `value`/`valuetype`). `int128` and `uintx` are none.
- **`function`** (opcodes): the alternatives are spelled out in the regex's order (`seq`, `alt`,
  `opt` in the module build the list once; `\.\d+` stays a marker), and the first one followed
  by `\b` wins. A `\b` holds before a `.`, so backtracking gives shorter matches: `ldc.i4.12a`
  is `ldc.i4` (the `\d+` alternative fails at `a`), `conv.x` is no opcode but `stelem.x` is
  `stelem.` (`stelem\.?` then nothing, and `\b` between `.` and `x`), `br.x` is `br`. A prefix
  (`tail.`, `volatile.`, …) is tried first; when the opcode after it fails, the regex tries an
  opcode at the prefix's start, which never matches (no opcode starts with a prefix's word and
  a `.`), so that fallback is kept only for form.
- **`number`**: `\b-?`: a `-` is taken only after a word character (`a-1` gives `-1`; ` -1`
  gives `1`). `i` flag: `0X1f` and hex fractions (`1.ff`, `0x1.ab`). The fraction is taken only
  when a `\b` follows it; otherwise the integer alone (`1.5g` gives `1`, since a `\b` lies
  before the `.`). `0xg` is no number (`0` then `x`: no `\b`).
- **`punctuation`**: `IL_` labels have no `\b` (`xIL_1` contains one) and stop at `_`
  (`[0-9A-Za-z]`).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                             | Caught by                                               |
| --------------------------------------------------------------- | ------------------------------------------------------- |
| `number` doesn't back off from a failed fraction (backtracking) | `number[0]`, random input, real files                   |
| `ldc.i4.\d+` / `ldloc.\d+` don't back off when no `\b` follows  | `function[0]`, random input (all kinds)                 |
| `directive`'s lookbehind character allowed before `from`        | `directive[0]`                                          |
| `\` + CRLF taken as two characters (escape rule)                | `string[0]`, random input (all kinds)                   |
| hex digit `F` not folded (case folding)                         | `number[0]`, random input, real files                   |
| `nativeType` lower case (case)                                  | `keyword[0]`, random input (all kinds)                  |
| U+2028 ends a string (line-terminator rule)                     | `string[0]`, random input (all kinds)                   |
| U+2028 doesn't end a comment (line-terminator rule)             | `comment[0]`, random input (all kinds)                  |
| `-` taken after a non-word character (`\b`)                     | `number[0]`, random input (all kinds)                   |
| word matchers start inside a word at `from`                     | `function[0]`                                           |
| comments over 256 characters cut (the short-scan cap)           | long random input                                       |
| prefix's fallback (opcode at the prefix's start) dropped        | survives: equivalent (see `function` above)             |
| `^` at 0 accepted with `from > 0` in `directive`                | survives: unreachable (the `.` search starts at `from`) |

The lookbehind plant shows only in the matcher test: in a tokenize, a non-greedy pattern runs on
its fragment from 0.

## Growth

Final growth search: 0 of 718 inputs grow faster than 8x. Before the word scans were made
faster, the search reported inputs at 8x to 13x, all at 5 to 10 ms for 16k characters (its best
of three at 4k and 16k is noisy at that size). Measured again at
16k, 64k, 256k and 1M characters (best of five, after a warm-up), every one is linear, e.g.
(ms, ours/Prism at 16k and 64k; ours at 256k and 1M):

| Unit              | 16k       | 64k       | 256k | 1M  |
| ----------------- | --------- | --------- | ---- | --- |
| `" leave"`        | 2.3 / 1.4 | 3.1 / 1.8 | 16   | 78  |
| `1.5`             | 1.1 / 0.3 | 2.1 / 1.4 | 12   | 70  |
| `:'\` CRLF `'` CR | 0.8 / 0.6 | 3.2 / 2.7 | 20   | 108 |
| `1-2`             | 1.3 / 0.6 | 3.4 / 2.8 | 22   | 129 |
| `"` `.`           | 1.2 / 1.1 | 4.8 / 4.3 | 30   | 131 |

Prism is quadratic on three inputs where ours is linear (in `test/parity/cil.test.ts`):

| Unit        | Prism 16k | Prism 64k | ours 64k | ours 1M | Why                                                         |
| ----------- | --------- | --------- | -------- | ------- | ----------------------------------------------------------- |
| `"\`        | 167 ms    | 3,312 ms  | 16 ms    | 327 ms  | every later quote escaped: each string scanned to line end  |
| `'\"`       | 76 ms     | 1,067 ms  | 16 ms    | 288 ms  | the same, single quotes                                     |
| `-.a1 '//'` | 7 ms      | 117 ms    | 10 ms    | 185 ms  | rematch cascade: each string swallows the comment inside it |

The string body is scanned with `memoized` (one memo per quote kind), so an unclosed string's
scan is shared by every later quote on its line; quotes are found with `nextOccurrence`.
Other cascades probed by hand (string openers then comment openers, unclosed strings of both
kinds on alternating lines, a comment holding both quotes then a quote): `"//`, `"'//`,
`'"//` + LF, `"a` LF `'b` LF, `// "'` LF `"`: all linear, Prism linear too.

## Speed

Corpus: 120 files (111 from GitHub, Prism's fixtures; RosettaCode has no CIL, and no `.il`
files were found on this machine, so `test/corpus/cil.txt` lists none). `compare-speed`
(warm): about 1.7x to 2.0x Prism. Prism's regexes
for `keyword`, `function` and `boolean` are a single native pass each; ours scan word by word
with a `\w` table and look a word up by first character and length (no string made), and an
opcode's first word (the text before its first `.`) selects the few opcodes to try.

Final check-language (all 9 gates PASS):

```
PASS   growth
       0 of 718 inputs grow faster than 8x for 4x the text:
PASS   speed
       {"language":"cil","files":120,"chars":1089326,"coldMs":{"ours":58.7,"prism":32.9},"warmMs":{"ours":25.6,"prism":14.9},"warmRatio":1.72}
```

The ratio varied between 1.72 and 1.99 over runs on a loaded machine: close to the 2x line.

## For a reviewer

- `OPCODES` is the regex's alternation expanded in order (a few hundred strings). If prism-cil.js
  changes, rebuild it from the regex; the order matters only where one alternative is a prefix
  of another before a `.` (`stelem.` vs `stelem.i4`, `ldc.i4` vs `ldc.i4.5`).
- Only `string` is greedy, so rematch cascades are limited to strings swallowing comments.
