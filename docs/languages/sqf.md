# sqf

`src/languages/sqf.ts` is prism-sqf.js as Obsidian loads it. It extends clike, replaces
`string`, `keyword`, `boolean`, `function`, `number` and `operator`, adds `magic-variable` and
`constant` at the end, inserts `macro` before `string`, and deletes `class-name`. No other
component modifies it, and it has no hook. Prism knows it only as `sqf`. The effective grammar
(`scripts/dump-grammar.ts sqf 3`) is prism-sqf.js as written.

## Reused from clike

`comment[0]`, `comment[1]` and `punctuation[0]` are clike's regexes unchanged: `sqf.ts` uses
`clikeMatchers` for them. `macro`'s inside `comment` is the same array object as SQF's own
`comment` (`Prism.languages.sqf.comment`, the copy `extend` made), and so it is in `sqf.ts`. No
other file changed apart from `registry.ts` (generated).

## Words

`keyword` (34 words), `function` (2,196), `magic-variable` (12), `boolean` and the word part of
`operator` (`and|mod|not|or`) are `\b(?:…)\b` with the `i` flag over plain words, so a match is a
whole run of `\w` whose lower case is in the list. `scripts/sqf-words.ts` extracts the lists from
the oracle's grammar into `src/languages/sqf-words.ts`, checking each expansion against the regex
(both cases, prefixes, extensions). The matchers look each word up in a `Set` (one `slice` and
`toLowerCase` per word of the right length), never scanning the alternation. Words are ASCII (`\w`
without `u`), so `toLowerCase` is exactly the regex's folding.

## Prism quirks reproduced

- **`macro`** (greedy, `im`, lookbehind `^[ \t]*`): a `#` and an ASCII letter with only spaces and
  tabs before it on its line; `^` holds after `\r`, `\n`, U+2028 and U+2029, and also at `from`
  only if the character before is one of them. The body runs to `\r` or `\n` (U+2028 doesn't end
  it); a backslash takes the next character, `\r\n` as one, so `\` + line break continues the
  macro. A backslash as the last character of the text is left out. `#1` and `##` are no
  macros. The token starts at the `#` (the indentation is the lookbehind).
- **`directive`** (inside `macro`): `#` and letters followed by no word character: `#if1` and
  `#a_b` have none at the first `#`.
- **`string`** (greedy): `"…"` doubles quotes inside, and the regex has no real choices: at a
  quote, `""` + a non-quote continues and `"(?!")` closes. `"""` anywhere (and `""` at the end of
  the text) fails the string at that opening quote, so `"a"""` is no string from its first quote
  (the search moves on to the next quote). Strings span lines. `'…'` has no escapes and runs to
  the next apostrophe.
- **`number`**: `$ff` (no `\b` before the `$`) and `0x1F` need a non-word character after the hex
  run (`$ff_`, `0x1g` are not hex numbers; `0x1g` isn't a number at all). `1.5x` is the number
  `1`: the fraction and exponent give themselves back and `\b` holds before the `.`. `1e5x` is
  nothing (the `e` is no boundary). `.5` needs a non-word character before the `.` (`\B`).
- **`operator`**: `&` and `|` alone are no operators (only doubled); `>>`, `##`, `#` are.
- **`constant`**: `DIK` then `_`-led groups of letters and digits, the whole word: `DIK__A`,
  `DIK_A_` and `DIK` are none (they fall to nothing, being in no list).
- **Order**: `keyword` before `function` before `magic-variable` (`this` is a magic variable,
  `_this` too); `punctuation` comes before `magic-variable` and `constant` (clike's position).

## Planted bugs

Each run of `test/parity/sqf.test.ts` with one change, restored from a copy afterwards:

| Plant                                                                                       | Caught by                                                                               |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `number`: no fallback to the integer when the fraction's tail fails (`1.5x` backtracking)   | `number[0]` matcher test, random-token tests                                            |
| `macro` body: `\` + `\r\n` takes only the `\r` (escape rule)                                | `macro[0]`, random-token tests                                                          |
| `macro`: `^` only after `\r` and `\n`, not U+2028/U+2029 (line terminator rule)             | `macro[0]`, random-token tests                                                          |
| `constant`: `D` of `DIK` matched case-sensitively (case folding)                            | `constant[0]`, random-token tests                                                       |
| `string`: `"""` closes at the first quote instead of failing                                | `string[0]`, random-token tests                                                         |
| `number`: `$` + hex accepted with a word character after the hex run (`\b`)                 | `number[0]`, random-token tests                                                         |
| `number`: `x` of `0x` matched case-sensitively, so `0X1F` is not a number (review)          | `number[0]`, random-token tests (pieces `0X1F`, `0XFF;`, `X`)                           |
| `string`: `""` at the very end of the text continues the loop instead of failing (survived) | equivalent: the next step finds no quote past the end and fails the string the same way |

## Growth

`scripts/growth.ts sqf 8 400`: 0 of 581 inputs grow faster than 8x. Rematch cascades probed by
hand (4k and 16k characters, then 64k and 256k), all linear here; Prism is quadratic on those
where a greedy string swallows a comment opened inside it:

| Unit (repeated)                 | Ours, 64k → 256k | Prism, 64k → 256k     |
| ------------------------------- | ---------------- | --------------------- |
| `"/*`                           | 8.8 → 48 ms      | 827 ms → 12.4 s (15x) |
| `\n#a/*`                        | 17 → 70 ms       | 667 ms → 10.4 s (16x) |
| `"a"""\n#b`                     | 11 → 39 ms       | 251 ms → 3.6 s (14x)  |
| `'//`, `"//`, `'"/*` (4k → 16k) | 2–4x             | 11–14x                |

A review probed more units of the same family between 256k and 1M characters, all linear here
(3.7–4.6x) with token parity at 4k, Prism quadratic (10–18x from 4k to 16k): `'//`, `"//'`,
`"""\n#a/*`, `\n#a"/*`, `\n#a/*'`, `"a"""\n#b'`, `"/*'`, `\n#a'//`, `\n#a//"`, `"""'/*`,
`\n\t#A\\\n"/*`; e.g. `"'//` 9.1 ms (64k) → 62.7 ms (256k) → 282.8 ms (1M).

The six units in the table are `growth()` cases in `test/parity/sqf.test.ts`. Other probed units (`"""'`, `'"`,
`"a""`, `\n#a\`, `\n#a"`, `\n#a'`, `"\n#a`, `$ff`, `1.5x`, `DIK_A_ `, `abs `, …) are linear in
both. The `"` string body is memoized (`sqf-dq`), as is the macro body (`sqf-macro-body`); every
quote and `#` is found with `nextOccurrence`.

The growth search is noisy at its sizes (4k → 16k, 5–9 ms) on a loaded machine: a first run of
`check-language` reported 0 of 576 inputs, a second (cold timings 4x higher) 11, all at 5–9 ms
(`\/*` 12.2x, `#` 10.6x, `#/* block\ncomment */""x` 20x, `if (_a >= 2 && {_b != 3})
exitWith {false};` 11.8x, `False.5`, `{nota`, `||x1`, `0:/if`, `\n#a_b `, `\/*%`, the
`DIK_ESCAPE` statement). Measured again by CPU time, best of five, all are linear: e.g.
`if (_a >= 2 && {_b != 3}) exitWith {false};` 201 → 774 ms (3.9x) and `#` 146 → 610 ms (4.2x)
from 500k to 2M characters, `#/* block\ncomment */""x` 59 → 266 ms (4.5x), `\/*%` 46 → 169 ms
(3.7x, 128k → 512k), `{nota` 18 → 89 ms (5.0x). Between 128k and 512k some reach 6–9x (garbage
collection of the token arrays); none is quadratic at the next size up.

## Speed

`check-language`: `{"language":"sqf","files":160,"chars":586866,"coldMs":{"ours":79,"prism":112.3},"warmMs":{"ours":29.6,"prism":30.1},"warmRatio":0.98}`

## Corpus

No RosettaCode language for SQF, and no `.sqf` files on this machine (`/nix/store`,
`/usr/share`, `~`): `test/corpus/sqf.txt` is empty. The corpus is the 150 GitHub files of
`test/corpus/github.json` and Prism's fixtures (160 files in all).
