# GameMaker Language

`src/languages/gml.ts`, from `prism-gml.js` as Obsidian loads it (`gml`, alias
`gamemakerlanguage`): clike extended, no other component changes it, no hook. Token types in
Obsidian's order (`scripts/dump-grammar.ts gml 3`): clike's two comments (greedy) and string
(greedy), clike's `class-name` (with its inner punctuation), GML's `keyword`, clike's `boolean`
and `function`, GML's `number` and `operator`, clike's `punctuation`, then GML's `constant` and
`variable`. Those two are new keys, so `extend` appends them **after** `punctuation`: every
earlier type has had its turn first (`pi(` is a `function`, `room_speed` after `class ` a class name).

The comment, string, boolean, function and punctuation regexes are clike's exactly, so they are
clike's matchers (`clikeMatchers`); `class-name` is clike's grammar object (Prism's copy, made by
`extend`, is alike). No shared file changed apart from `registry.ts` (generated).

`src/languages/gml-words.ts` holds `constant`'s 586 and `variable`'s 198 fixed words, expanded
from the two regexes (every alternative spelled out). The alternatives with `\d` and `\w+` are
rules in `gml.ts`.

## Prism quirks reproduced

- **`number`** (`(?:\b0x[\da-f]+|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?)[ulf]{0,4}`, `i`):
  unlike clike's, no closing `\b`. `0x1fg` is `0x1f`, `12ab` is `12`, `0xG` is `0`, `1lulf2` is
  `1lulf` (`[ulf]` takes at most four, case-insensitively: `1UL`, `0XaBu`), `1.e5f` is one
  number. A number starts only at a digit that starts a word run (`a1`, `_1` are none) or at a
  `.` with no word character before it (`a.5` has none; `1.5.3` is `1.5`, `.`, `3`, as the second
  `.` follows `5`). `$FF` (GML's hex) is `$` and nothing: only `0x` is hex here.
- **`operator`**: `--`/`++` are tried before `-=`/`+=` (`--=` is `--` then `=`), `===` is `==`
  then `=`, `!` alone is no operator (only `!=`), `**=` and `<>` are one token, `<<=` and `>>=`
  are two (`<<`/`>>` then `=`), `^^` and `^` are operators, `?` is none. `and at not or with xor`
  are operators as whole words only (`andx`, `xand`, `at1`, `AND` are not; `with` is an operator,
  not a keyword: `keyword` doesn't list it).
- **`constant`** and **`variable`**: whole words, case-sensitive (`c_Red`, `Obj_player`,
  `Argument0` are none; `ugc_list_Favorited` is, `ugc_list_favorited` isn't). `ev_user\d`,
  `vk_f\d`, `vk_numpad\d`, `gp_face\d`, `vertex_type_float\d` and `argument\d` take exactly one
  digit (`vk_f12`, `argument10` are none). `(?:obj|rm|scr|spr)\w+` is any word starting with one
  of those and at least one more character (`objx`, `rm1`, `sprite_index`: `sprite_index` is a
  constant, not the variable, because `constant` comes first; `obj`, `rm` alone are none).
  `global`, `local`, `other`, `self`, `undefined`, `pointer_invalid`, `pointer_null` are in both
  lists: always `constant`.
- A word run that reaches a fragment's start from before (a greedy token cut it) has no `\b`
  there: the keyword, number, word-operator, constant and variable matchers skip it.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                              | Caught by                                       |
| -------------------------------------------------------------------------------- | ----------------------------------------------- |
| `[ulf]{0,4}` taking five (backtracking/quantifier bound)                         | `number[0]`, random input (all kinds)           |
| `\B\.\d+`: the `\B` before `.` not checked (lookbehind edge)                     | `number[0]`, random input (all kinds), corpus   |
| `[ulf]` lowercase only (case folding)                                            | `number[0]`, random input (all kinds), corpus   |
| a word run reaching `from` counted as starting there (`\b` at the fragment edge) | `constant[0]`, `variable[0]`                    |
| `rm\w+` requiring two more characters (edge of the `\w+`)                        | `constant[0]`, random input (all kinds)         |
| `!` alone taken as an operator (alternative rule)                                | `operator[0]`, random input (all kinds), corpus |
| hex closed by `\b` as in clike (`0x1fg` falling back to `0`)                     | `number[0]`, random input (all kinds), corpus   |
| `vk_f\d`, `argument\d` and the like taking two digits                            | `constant[0]`, `variable[0]`, random input      |

All were caught by the first pieces; no piece had to be added. GML's own patterns have no line
terminator rule (no `.`, `\s` or line anchors); the line-terminator rules are clike's comment and
string matchers, tested in clike's suite and again here on random input with other whitespace.

## Growth

`check-language`'s growth search flags 12 of ~650 inputs (`^=`, `|`, `a or b`, `(for<`,
`&&and(at1`, …) at 10x to 25x from 4k to 16k characters, all at ~0.5 ms → 12 ms, with Prism at
4x to 18x on the same inputs. Measured again at larger sizes (built package, best of 3, ms) they
are linear, as is Prism: the 4k run is under a millisecond and the ratio is noise (JIT, GC):

| Unit              | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| ----------------- | --------------------- | ---------------------- |
| `^=`              | 7.2 / 11.5 / 42.4     | 7.3 / 12.8 / 56.3      |
| `\|`              | 0.7 / 3.5 / 31.8      | 1.1 / 4.8 / 35.9       |
| `a or b`          | 1.9 / 7.7 / 26.4      | 1.0 / 4.0 / 13.8       |
| `(for<`           | 2.0 / 4.7 / 36.9      | 2.0 / 6.4 / 39.9       |
| `global.1ulful&=` | 4.0 / 2.9 / 19.6      | 2.0 / 2.5 / 24.8       |
| `^=-=`            | 1.5 / 6.0 / 39.5      | 1.0 / 13.7 / 49.8      |
| `&&and(at1`       | 1.2 / 3.8 / 30.3      | 0.7 / 2.8 / 28.3       |
| `exit&=}`         | 1.1 / 4.5 / 37.6      | 0.8 / 4.8 / 33.8       |

A second run flagged a different 12 (`.5`, `""`, `é(`, `\//`, `[pi2`, `^^~x`, …) at 8x to 13x,
all at ~6 ms for 16k characters; at 16k / 64k / 256k they are linear too (`.5`: ours 14.9 / 27.1
/ 113.8, Prism 17.6 / 22.3 / 181.1; `""`: ours 28.3 / 17.7 / 79.5, Prism 15.0 / 11.7 / 81.4;
`é(`: ours 2.2 / 17.8 / 82.3, Prism 18.6 / 26.4 / 151.3). The flagged set changes from run to
run: it is the timer and the machine's load, not the input.

Repeat units probed by hand (built package, best of 3, ms):

Prism quadratic, ours linear (clike's matchers: memoized string bodies, `nextBlockClose`), in
`test/parity/gml.test.ts` as `growth` cases:

| Unit           | Ours 4k / 16k | Prism 4k / 16k |
| -------------- | ------------- | -------------- |
| `"/*`          | 4.9 / 1.4     | 3.6 / 33.9     |
| `'/*`          | 0.8 / 2.2     | 4.4 / 32.2     |
| `"//"` LF      | 3.6 / 2.0     | 1.5 / 17.1     |
| `/*"*/"`       | 0.9 / 1.6     | 1.1 / 14.8     |
| `'\"`          | 1.0 / 2.7     | 4.8 / 85.8     |
| `"'//`         | 0.5 / 2.3     | 3.6 / 26.7     |
| `'"/*`         | 0.3 / 2.2     | 2.3 / 65.1     |
| `"\` (escaped) | 2.0 / 8.0     | 19.3 / 194.5   |

Prism's own rematch cascades (clike's families, as in Processing, Solidity and the other clike
languages): a greedy match swallows tokens and the earlier greedy patterns are tried again on
what changed. The engine runs Prism's algorithm step for step, so these are quadratic in both;
the suite checks their tokens (no timing test):

| Unit       | Ours 4k / 16k | Prism 4k / 16k |
| ---------- | ------------- | -------------- |
| `"/*/"`    | 27.3 / 494.8  | 26.6 / 531.9   |
| `*/*"`     | 13.6 / 262.0  | 13.7 / 237.8   |
| `"*/*`     | 14.4 / 259.9  | 14.8 / 230.2   |
| `/*"*`     | 12.9 / 260.7  | 14.5 / 231.6   |
| `/*/*"`    | 9.0 / 163.7   | 9.4 / 157.9    |
| `'//*/` LF | 23.5 / 344.4  | 19.8 / 294.0   |
| `//*/"` LF | 18.0 / 341.3  | 17.7 / 303.1   |

GML's own patterns are not greedy and scan forward only (whole word runs, one character of
lookahead for operators and numbers): `0x1f`, `obj_a(`, `a1lulf` repeated are linear.

## Speed

`check-language` (182 files, 264k characters): warm 24.0 ms ours, 16.2 ms Prism (ratio 1.48);
cold 258.8 / 57.8 ms. An earlier run on a busier machine: warm 147.3 / 94.9 ms (1.55). The word
lists are `Set` lookups behind a first-character table and a length bound, so most words are
never sliced.

## Corpus

No `.gml` files on this machine: `test/corpus/gml.txt` lists none (a comment says so). The real
GML code is RosettaCode's 46 solutions and 131 files from GitHub (Scribble, Input, SnowState,
NoteBlockStudio, Mine-imator, Undertale decompilations, …), plus Prism's fixtures. One GitHub
entry (`LuwuDynamics/xgoduck_hardware`, `ArduinoUnoQV1.1.GML`) is a Gerber file, not GameMaker:
it still tests parity, but tests less.
