# Atmel AVR assembly (asmatmel)

`src/languages/asmatmel.ts`, from `prism-asmatmel.js` (no other component changes it, no hook,
no inside grammars; the effective grammar from `scripts/dump-grammar.ts asmatmel 3` is the
file's). Token types in Obsidian's order: `comment` (`;.*`, greedy), `string`
(`(["'`])(?:\\.|(?!\1)[^\\\r\n])*\1`, greedy), `constant`, `directive` (`\.\w+(?= )`, alias
`property`), `r-register`(alias`variable`), `op-code`(alias`keyword`), `hex-number`
(`#?\$[\da-f]{2,4}\b`, `i`), `binary-number` (`#?%[01]+\b`), `decimal-number` (`#?\b\d+\b`), all
three alias `number`, `register` (`\b[acznvshtixy]\b`, `i`, alias `variable`), `operator`,
`punctuation` (`[(),:]`).

## Prism quirks reproduced

- **Whole words.** `constant`, `r-register`, `op-code` and `register` are `\b(?:…)\b` over
  alternatives made of word characters only, so a match is always a whole word: the order of the
  alternatives never matters, and the matchers test whole words (`wholeWord`, `wholeWordAt`).
  `PORTA1`, `DDRAB`, `r01`, `r32`, `LDxy`, `ld_` are no tokens of these types.
- **Pins** are `DD` or `P`, an upper-case letter and `\d|[0-2]\d|3[01]`: `PB0`-`PB9`,
  `PB00`-`PB29`, `PB30`, `PB31` (`PA32`, `PB123` aren't). `PINB` isn't a constant.
- **Op-codes are case-sensitive** (upper or lower case, `Mov` neither), and the three-character
  forms differ by case: `LD[A-Za-z0-9]`, `ST[A-Z0-9]`, `ld[a-z0-9]`, `st[a-zA-Z0-9]` (`STx` and
  `ldX` aren't op-codes; `stX` and `LDx` are).
- **`register` and `hex-number` fold case** with `i` but no `u`: ASCII letters only.
- **Numbers' runs are whole**: `$12345` has no hex number (four digits then `\b` fails, and
  backing off leaves a hex digit next), `%012` no binary number, `12a` no decimal. A `#` right
  before the number starts the token (`#$12`, `#%01`, `#12`) when it is at `from` or later.
- **Directives need a space** (U+0020 only: a tab, U+00A0 or a line break after `.org` gives no
  directive), and the fragment must hold it: a directive right before a string or comment isn't
  one.
- **Strings**: three quote kinds, a backslash escapes any character but a line terminator (`.`),
  and `\r`/`\n` end the string unclosed, while U+2028 and U+2029 don't (`[^\\\r\n]` takes them,
  `\\.` doesn't). The loop's alternatives are disjoint and nothing it takes is a quote, so
  backtracking never closes a string elsewhere; an unclosed quote is no match and the search
  goes on at the next quote of any kind.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                     | Caught by                                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------- |
| a hex run longer than 4 matches its first 4 digits (backtracking)       | `hex-number[0]`, random input (all kinds), real files |
| the `#` before a hex number may lie one before `from` (`\b`/start edge) | `hex-number[0]`, `binary-number[0]`                   |
| a backslash escapes U+2028 (escape rule: `\\.`)                         | `string[0]`, random input (all three kinds)           |
| `register` lower case only (case folding)                               | `register[0]`, random input, real files               |
| U+2028 ends a string (line-terminator rule)                             | `string[0]`, random input (all three kinds)           |
| hex digits lower case only (case folding)                               | `hex-number[0]`, random input, real files             |
| a word that started before `from` counts as a word start                | `op-code[0]`, `register[0]`                           |
| pin number `32` accepted (`3[01]`)                                      | `constant[0]`, random input (all three kinds)         |
| the three quote kinds share one memo name                               | long random input                                     |
| the string scan not memoized                                            | the three `growth()` cases                            |

## Growth

`check-language`'s growth search (662 inputs) flags one short unit per run, a different one
each time, at a few milliseconds: `''y` (8.1x at 5 ms; Prism 0.7x) on the first run, `'it`
(11.1x at 6 ms; Prism 0.5x) on the last. Timer and GC noise: measured further (best of 5, CPU
ms, ours), both grow ~4x per 4x from 64k on:

| Unit  | 16k | 64k  | 256k  | 1M    |
| ----- | --- | ---- | ----- | ----- |
| `''y` | 5.6 | 34.0 | 158.3 | 552.6 |
| `'it` | 1.8 | 10.9 | 45.8  | 197.1 |

(`'it` against Prism, best of 3 ms: 4k 4.0 / 1.0, 16k 4.9 / 1.1, 64k 12.5 / 3.4: both linear,
Prism faster by a constant factor.)

Probed by hand: all 1,872 units of two and three characters out of `"` `'` `` ` `` `;` `\` ⏎
`a` space `P` `.` `#` `$`, repeated to 16k and 64k (and 256k where flagged): none superlinear.
Rematch cascades (best of 3, ms, ours / Prism):

| Unit      | 4k          | 16k          | 64k           |
| --------- | ----------- | ------------ | ------------- |
| `"'\`     | 11.7 / 12.2 | 10.6 / 115.8 | 51.2 / 1969.1 |
| `'"\`     | 2.0 / 13.3  | 15.2 / 126.2 | 49.0 / 2006.6 |
| `` `'\ `` | 2.0 / 8.0   | 8.4 / 102.5  | 44.5 / 1968.8 |
| `"\\`     | 0.8 / 0.3   | 3.2 / 1.2    | 21.8 / 5.8    |
| `"` ⏎     | 1.1 / 0.3   | 4.7 / 2.1    | 23.1 / 5.5    |
| `.a`      | 4.5 / 1.7   | 5.8 / 1.7    | 14.7 / 13.8   |
| `PB1 `    | 5.3 / 0.4   | 4.5 / 1.4    | 23.3 / 9.5    |
| `''y`     | 1.5 / 0.8   | 7.3 / 2.4    | 46.0 / 15.1   |

Prism is quadratic on the first three (each quote's string runs, escaped, to the end of the
line, and fails); ours is linear: the string scan is memoized per quote kind
(`asmatmel-string-<quote>`), and quotes, `;`, `D`/`P` and `r` are found by lookup
(`nextOccurrence`). Those three are in `growth()` in `test/parity/asmatmel.test.ts`; with the
memo removed they fail. On the others both are linear, Prism faster by a constant factor.
Larger, ours (ms): `"'\` 256k 148, 1M 677; `` `'\ `` 256k 140, 1M 581.

## Speed

`check-language` (264 files, 1.88M characters): see the speed line below (`compare-speed`, same
process). Separate runs of `compare-speed.ts` gave warm ratios of 1.38, 1.51 and 1.84 on a busy
machine. The first version (a word scan per pattern, `Set` lookups on sliced words, string
compares in `operator`) was 2.36x; tables (`WORD`, `OPERATOR`, first characters per pattern) and
lookup jumps for `constant` and `r-register` brought it down. What remains is mostly the engine
(`matchGrammar`): asmatmel code gives many small tokens.

The final `check-language` run:
`{"language":"asmatmel","files":264,"chars":1876916,"coldMs":{"ours":234.8,"prism":135.1},"warmMs":{"ours":104.5,"prism":64.1},"warmRatio":1.63}`

## For reviewers

- **Corpus**: no AVR assembly on this machine (no avr-libc, simavr or avra sources in
  `/nix/store`; only their Nix expressions). `test/corpus/asmatmel.txt` lists 156 other
  assembly files (Go's runtime/math/crypto/syscall `.s` in Plan 9 syntax, Rust compiler-builtins'
  Hexagon `.s`, Zig's libc/libtsan `.S`/`.s`, greenlet and Nim `.S`): parity holds on any input,
  and they exercise comments, strings, numbers, directives and operators heavily, but few AVR
  op-codes, pins or `rN` registers. RosettaCode has no asmatmel. The 100 GitHub files of
  `github.json` are generic `.asm`/`.inc` (mixed dialects: 6502/65816, x86, Forth), plus
  Prism's fixtures. Real AVR code is thin; the pieces cover AVR forms.
