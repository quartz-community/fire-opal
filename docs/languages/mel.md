# mel

`src/languages/mel.ts`: prism-mel.js (MEL, Maya Embedded Language) as Obsidian loads it. It is
built on no other language, no component modifies it, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts mel 3`) is prismjs 1.30.0's file. Prism knows it only as `mel`.

prismjs 1.30.0's `function` pattern no longer has Maya's command list (older Prism versions had
hundreds of command names): it is a generic name pattern, so there is no word table here; the
only word list is the 19 keywords (`words` from `core/match.ts`).

Inside grammars: `code` (backtick expressions) > `statement` is MEL itself
(`statement.inside = mel`, as prism-mel.js does), so backtick expressions nest through escaped
backticks only.

## Prism quirks reproduced

- `comment` (`\/\/.*|\/\*[\s\S]*?\*\/`, greedy): a `/*` without a `*/` is no comment (the search
  moves on to the next `//`); `.*` stops at U+2028 and U+2029 too.
- `code` (`` `(?:\\.|[^\\`])*` ``, greedy, alias `italic`): spans lines; a backslash escapes any
  character but a line terminator, and a backslash before a line terminator (or at the end) fails
  the expression at that backtick (the search moves on to the next one). An escaped backtick does
  not close it. `delimiter` (``^`|`$``, alias `punctuation`) is not greedy: after the first
  backtick the rest is a new fragment, so ` `` ` gives two delimiters and no statement.
- `string` (`"(?:\\.|[^\\"\r\n])*"`, greedy): the class leaves out `\r` and `\n` but not U+2028
  and U+2029 (a string may hold those), while `\\.` cannot escape any of the four.
- `number` (`\b0x[\da-fA-F]+\b|\b\d+(?:\.\d*)?|\B\.\d+`, no `i`): only a lower-case `0x`; a hex
  run followed by a word character (`0xfg`) backs off to the decimal alternative (`0`). `1.` takes
  the dot; `.5` needs no word character before the dot (`x.5` has a `5` only).
- `flag` (`-[^\d\W]\w*`, alias `operator`): a letter or `_` after `-`; comes before `operator`,
  so `-x` is a flag wherever it is (`a-b` gives `a`, flag `-b`).
- `function` (greedy, lookbehind, `im`): either a name at a line start or after `{`/`;` (spaces
  and tabs between) not followed by `\s*` and `.` (but `..` is fine), `[`, `{` or `=` (so `==`
  too); or any name before `[ \t]*(`. The first alternative's lookahead crosses line breaks; the
  second's doesn't. `i` without `u`: ASCII letters only (`ſ`, U+212A are not names). `^` is after
  any line terminator (U+2028 included). The `{`/`;` lookbehind must start at `from` or later.
- `operator`: `&` and `|` alone are no operators (they stay plain text).

## Planted bugs

Each planted alone in a copy of `mel.ts`, the suite (`test/parity/mel.test.ts`) run, and the
file restored from the copy (`cp`):

| Bug                                                                                                 | Caught by                                                                                |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| number: a hex run followed by a word character fails instead of backing off to `\d+` (backtracking) | `number[0]`, random tokens (all three kinds)                                             |
| function: a `{`/`;` just before `from` counts for the lookbehind (lookbehind edge)                  | `function[0]` (tokens can't show it: no token ends in `{` or `;` before `function` runs) |
| code/string: a backslash escapes a line terminator (escape rule)                                    | `code[0]`, `string[0]`, random tokens (all three kinds), real files                      |
| string: U+2028/U+2029 end a string like `\n` (line terminators)                                     | `string[0]`, random tokens (all three kinds)                                             |
| function: `[a-z_]` without upper case (case folding)                                                | `function[0]`, random tokens (all three kinds), real files                               |
| function: `..` after a name counts as member access (lookahead)                                     | `function[0]`, random tokens (all three kinds), real files                               |

## Growth

The final `check-language.ts` run flags 4 of 593 inputs: `"\\` + backtick and
``{ Bar`getAttr ($n + ".tx")`"x`` (ours 17x, Prism 27x to 36x), both Prism's rematch cascades
below; and `/*vector $v = <<1, 2.5, .3>>;` (9x) and `1.` (8x), timed at 6 ms. Measured again at
16k / 64k / 256k / 1M characters both are linear: `/*vector …` ours 4.7 / 8.4 / 45 / 179 ms
(Prism 4.4 / 26 / 460 / 5,307 ms: each unclosed `/*` scans to the end), `1.` ours 2.9 / 3.1 /
34 / 163 ms (Prism 3.5 / 5.9 / 42 / 180 ms). Earlier runs flagged only the first two.

Prism is quadratic and ours is linear for these (4k, then 16k characters); they are
`growth("mel", …)` cases:

| Unit      | Ours         | Prism         |
| --------- | ------------ | ------------- |
| `"/*`     | 0.2 / 1.0 ms | 1.3 / 19.6 ms |
| `/*"`     | 0.3 / 1.6 ms | 2.2 / 18.6 ms |
| `` `/* `` | 1.1 / 4.3 ms | 4.6 / 25.1 ms |
| `` /*` `` | 1.1 / 5.4 ms | 2.5 / 21.5 ms |
| `"\`      | 0.9 / 4.2 ms | 5.1 / 85.2 ms |
| `` `\ ``  | 2.4 / 4.3 ms | 5.9 / 87.5 ms |

(Ours at 16k / 64k / 256k: 11 to 17 / 13 to 37 / 35 to 131 ms for all six.) Code and string
bodies are memoized per position (`mel-code`, `mel-string`); `//`, `/*`, `*/` and the quotes are
found by lookup (`nextOccurrence`, `nextBlockClose`, `nextLineEnd`).

Prism's own rematch cascades: a greedy backtick expression and a greedy string (or a block
comment) overlap, each swallows the next token, and the rematch runs to the end of the text, again
for every unit. Quadratic or worse in Prism, quadratic here (the engine replays each cascade
step); the tokens are checked against Prism's by the random inputs, no timing test:

| Unit                              | Sizes    | Ours          | Prism                     |
| --------------------------------- | -------- | ------------- | ------------------------- |
| `` `" ``                          | 4k / 16k | 90 / 2,260 ms | 530 / 19,909 ms           |
| `` "` ``                          | 4k / 16k | 95 / 2,396 ms | 600 / 19,513 ms           |
| `` `a" ``                         | 4k / 16k | 39 / 1,168 ms | 267 / 9,326 ms            |
| `"\\` + backtick                  | 4k / 16k | 34 / 376 ms   | 138 / 4,030 ms            |
| ``{ Bar`getAttr ($n + ".tx")`"x`` | 4k / 16k | 4.6 / 44 ms   | 27 / 501 ms               |
| `` /*/` ``                        | 4k / 16k | 23 / 487 ms   | 15 / 270 ms               |
| `` `f(" ``                        | 2k / 8k  | 15 / 173 ms   | 91 / 1,666 ms             |
| `` `$a" ``                        | 2k / 8k  | 10 / 164 ms   | 77 / 1,854 ms             |
| `` "\"` ``                        | 2k / 8k  | 40 / 448 ms   | 360 / 7,004 ms            |
| ``"`/*``                          | 4k / 16k | 26 / 427 ms   | 86 / 1,616 ms at 1k / 2k  |
| `` `"/* ``                        | 4k / 16k | 27 / 486 ms   | 123 / 1,379 ms at 1k / 2k |

`` /*/` `` is the one where ours is slower than Prism (1.5x to 2x): a block comment ends inside the
next backtick expression and vice versa; the profile is the engine's cascade replay
(`matchGrammar`) and the comment's occurrence lookups, no scan in the matchers. Making these
linear would need a stage that reproduces the cascade's result without replaying it (as for
JSON's `/*/*"a`); not done here. Timings are best of two on a loaded machine (noisy at a few
milliseconds).

Other probes (16k / 64k / 256k, linear in both): `` f(` ``, `";f` + LF, ``/*`*/``,
`` `/*`*/ ``, `` // ` `` + LF + backtick, `"a`, `` `a ``, `foo bar` + LF, `a.b;c`.

## Speed

`check-language.ts`: `{"language":"mel","files":114,"chars":691162,"coldMs":{"ours":67.3,"prism":51.3},"warmMs":{"ours":28.5,"prism":26.5},"warmRatio":1.08}`

## For a reviewer

- There are no MEL files on this machine besides RosettaCode's 4 (searched `/nix/store`,
  `/usr/share`, `~` for `.mel`): the real code is RosettaCode's 4, the 100 GitHub files and
  Prism's 7 fixtures (114 files, 691k characters), so `test/corpus/mel.txt` lists no paths.
- No shared file changed apart from `registry.ts` (generated).
