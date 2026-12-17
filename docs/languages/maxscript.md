# MAXScript

`src/languages/maxscript.ts`, from `prism-maxscript.js` as Obsidian loads it (`maxscript`): no
other component changes it, it requires none, no hook. Token types in Obsidian's order
(`scripts/dump-grammar.ts maxscript 3`): `comment`, `string`, `path` (alias `string`) and
`function-call` (alias `function`), all four greedy; then `function-definition` (alias
`function`), `argument` (alias `attr-name`), `keyword`, `boolean`, `time` (alias `number`), two
`number` patterns, `constant`, `color` (alias `constant`), `operator`, `punctuation`. No inside
grammars. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`\/\*[\s\S]*?(?:\*\/|$)|--.*`, greedy, no `m`): an unclosed `/*` runs to the end
  of the text; `/*/` is not closed (the close is searched from after `/*`).
- **`string`** (`(^|[^"\\@])(?:"(?:[^"\\]|\\[\s\S])*"|@"[^"]*")`): a backslash escapes any
  character, a line break too (`"a\` + LF + `b"` is one string); a backslash at the end leaves
  the string unclosed (no match). A quote right after `"`, `\` or `@` starts nothing, so `""x"`
  is `""` and then `x"` unmatched; `@"…"` is verbatim (`@"a\"` ends at the second quote), and
  after a failed `@"` (no closing quote) the `"` behind it can't start a string either (its
  lookbehind is `@`). `@@"a"` has no string.
- **`path`** (`\$(?:[\w/\\.*?]|'[^']*')*`): every `$` is a path, at least `$` alone. A quoted part
  can span lines; an unclosed `'` ends the path before it (`$a'b` is `$a`).
- **`function-call`** (`im`): a name after the start of a line (`^` with `m`: LF, CR, U+2028,
  U+2029), after one of `;=<>+-*/^({[`, or after a statement keyword (`and by case … with`, any
  case), then blanks (`[ \t]` only, not U+00A0 or `\v`), that is no keyword itself (whole word,
  any case: `Max`, `ON` are keywords), followed (after blanks) by a letter that doesn't start a
  keyword word (`foo and` is no call, `foo andy` is), a digit, `-` with a digit (or `.` and a
  digit: `foo -.5` is a call, `foo -.` isn't), or one of `({'"$@#?`. The lookbehind's head can
  sit in an earlier token's text (greedy: the whole text), and `^` at a fragment boundary counts
  only at a real line start.
- **`function-definition`** (`(\b(?:fn|function)\s+)\w+\b`, `i`): `\s+` is any JavaScript space,
  line breaks too (`fn` + LF + ` f`); the name is any word run, digits first too (`fn 1x`).
- **`argument`** (`\b[a-z_]\w*(?=:)`, `i`): a whole word directly before `:`; a word starting with
  a digit is none (`1a:`).
- **`time`** and **`number`** (case-sensitive: `[msft]`, `[LP]`, `[eEdD]`): a number starts at the
  start of a fragment or after a character that is neither `\w` nor `.` (`..5` has no number,
  `x.5` none). Backtracking never helps them: every shorter mantissa or fallback leaves a digit,
  `.` or word character, which the suffix or the closing `(?![\w.:])` rejects, so each is the
  longest parse checked once. `1.` is a number, `1.m` a time, `1m2s3f4t` one time, `1:30.5` a
  time, `1:30:` none; `1Lx` no number, `1L` one; `1e+5d` nothing; `0x1F` a number, `0X1` not
  (`x` is lower case only). `e` and `pi` are numbers as whole words (case-sensitive).
- **`keyword`** and **`color`** are case-insensitive (`AND`, `Red`), `boolean` and `constant` are
  not (`True`, `OK` are none; `silentValue` only in that case). The `i` flag without `u` folds
  only ASCII letters (all of these words are ASCII, and `\w` is ASCII).
- **`operator`**: `[-+*/<>=!]` with an optional `=` (`==` is one token, `===` two), `&`, `^`, `?`,
  and `#` unless a `(` follows; that `#` is `punctuation`, as is a `\` at the end of a line (`m`:
  before LF, CR, U+2028, U+2029 or the fragment's end).

## Planted bugs

Each planted alone in `src/languages/maxscript.ts` (saved and restored with `cp`), then
`npx vitest run test/parity/maxscript.test.ts`:

| Bug                                                                              | Caught by                                                                   |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Backtracking: `1.` backs off to `1` when no digit follows the `.`                | `number[0]` matcher test, random, other whitespace, long random, real files |
| Lookbehind edge: a number's lookbehind character may sit before `from`           | `time[0]`, `number[0]` matcher tests                                        |
| Escape rule: a backslash doesn't escape a line terminator (`\\.` for `\\[\s\S]`) | `string[0]` matcher test, random, other whitespace, long random, real files |
| Case folding: `function-call`'s lookahead compares keywords case-sensitively     | `function-call[0]` matcher test, random, other whitespace, long random      |
| Line terminator: `\\$` only before LF                                            | `punctuation[0]` matcher test, random, other whitespace, long random        |
| Lookbehind: `@` allowed before a string's quote                                  | `string[0]` matcher test, random, other whitespace, long random             |
| Line terminator: `function-call`'s `^` only after LF                             | `function-call[0]` matcher test, random, other whitespace, long random      |
| A time unit `1L` not followed by `[msft]` taken as a unit                        | `time[0]` matcher test, random, other whitespace, long random               |

The case-folding bug was first caught only on random input (once); pieces with keywords in mixed
case after a call name (`foo AND`, `foo Max`, `f On`, …) and with CR and U+2028 line starts were
added, after which it and the `^` bug fail four tests each. A first version of the last bug
(returning the position of the `L` instead of -1) was equivalent: `L` is a word character, so
the closing `(?![\w.:])` rejects it either way.

## Growth

`check-language`'s growth search flagged 0 of 698 and 0 of 708 inputs on two runs. A second run, on a
loaded machine, flagged 12 (`1e+5`, `1D-2`, `foo Then x`, `!=_x:0xg`, `2f.undefined`,
`while1m.`, …) at 8.0x to 8.7x from 4k to 16k characters, all at 6 to 9 ms for 16k. Measured
again at larger sizes (built package, best of 3, ms) they are linear, as is Prism; at 4k the
runs take under a millisecond and the ratio is the timer, JIT and garbage collector:

| Unit               | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| ------------------ | --------------------- | ---------------------- |
| `1e+5`             | 17.4 / 18.7 / 66.5    | 7.8 / 5.6 / 51.9       |
| `1D-2`             | 2.8 / 12.3 / 65.5     | 1.2 / 7.0 / 56.5       |
| `"a\"b"^m 1`       | 26.4 / 17.7 / 75.6    | 11.1 / 13.8 / 127.6    |
| `!=_x:0xg`         | 15.2 / 26.7 / 97.6    | 3.1 / 20.4 / 83.7      |
| `OKfn ffoo Then x` | 2.1 / 8.3 / 46.0      | 1.2 / 4.9 / 32.2       |
| `2f.undefined`     | 4.0 / 7.2 / 28.3      | 1.0 / 7.8 / 11.9       |
| `while1m.`         | 1.8 / 6.4 / 39.2      | 0.6 / 3.0 / 40.0       |
| `foo Then x`       | 2.3 / 21.4 / 55.9     | 1.2 / 11.6 / 21.4      |

Repeat units probed by hand (built package, best of 3, ms; this machine was loaded, so single
numbers vary by 2x between runs):

Prism quadratic, ours linear (quotes found by lookup, string bodies and paths memoized), in
`test/parity/maxscript.test.ts` as `growth` cases:

| Unit      | Ours 4k / 16k | Prism 4k / 16k |
| --------- | ------------- | -------------- |
| `$'/*`    | 1.1 / 1.1     | 2.0 / 17.6     |
| `$'"`     | 0.8 / 1.7     | 0.9 / 10.8     |
| `"$'`     | 0.4 / 1.7     | 0.9 / 10.6     |
| `"/*"` LF | 0.5 / 2.1     | 1.8 / 22.0     |

Prism's own rematch cascades: a block comment ends inside the next string (or a string inside
the next comment), and the greedy patterns before the one that swallowed are tried again on
what changed. The engine runs Prism's algorithm step for step, so these are quadratic in both;
the suite checks their tokens (no timing test):

| Unit     | Ours 4k / 16k | Prism 4k / 16k |
| -------- | ------------- | -------------- |
| `*/*"`   | 16.9 / 311.3  | 11.0 / 182.8   |
| `"*/*`   | 19.4 / 354.1  | 11.4 / 194.6   |
| `/*"*`   | 17.6 / 359.1  | 11.5 / 187.1   |
| `/*/*"`  | 11.7 / 225.0  | 7.3 / 114.3    |
| `*/*@"`  | 11.7 / 204.6  | 8.0 / 124.4    |
| `$'*/*"` | 7.7 / 143.1   | 5.9 / 92.9     |

On these ours is 1.5x to 2x Prism (GML's same units, measured in the same session: 1.0x to
1.4x). A CPU profile of `"*/*` at 16k puts about 40% in the engine (`matchGrammar`) and most of
the rest in the text index's lookups (`nextOccurrence`, `nextBlockClose`) that `comment` makes:
each rematch is a short search, where a native regex is cheap and three lookups cost more.
A variant with plain `indexOf` was measured once, under too much load to tell; `indexOf` would
also scan to the end for an absent `--` on every search (the lesson from Go's strings), so the
lookups stay.

Linear in both (checked by hand): `"/*`, `"--`, `/*"`, `--"` LF, `"\\`, `@"/*`, `"@"`,
`@"--` LF, `"--"` LF, `"/*/"`, `/*"*/"`, `*/"/*`, `*/*""`, `@"*/*"`, `$'`, `$'--` LF, `--$'` LF,
`f x` LF, `=f x `, `(a b`, `a:`, `1m`, `fn f `, `(f "`, `=f $'`.

## Corpus

No MAXScript files on this machine (`.ms`, `.mcr`, `.mse` searched in `/nix/store`,
`/usr/share`, `~`), and `test/corpus/github.json` lists none for `maxscript`: the corpus is
RosettaCode's 155 MAXScript solutions and Prism's fixtures (167 files, 50k characters).
Real-world 3ds Max scripts (rollouts, macroscripts, `$'quoted paths'`, `@"verbatim"` strings)
are thin in it.

## Speed

`check-language` (167 files, 50,660 characters): warm 4.4 ms ours, 3.7 ms Prism (ratio 1.19);
cold 26.4 ms against 18.8 ms. Earlier runs: 1.22, and 1.31 on a loaded machine. The corpus is
small (no file above a few kilobytes), so cold numbers are mostly compilation.
