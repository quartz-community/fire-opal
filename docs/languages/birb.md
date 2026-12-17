# birb

`src/languages/birb.ts` is prism-birb.js as Obsidian loads it. It extends clike, replaces
clike's `string`, `class-name` (two plain patterns, no `inside`), `keyword` and `operator`, adds
`variable` at the end and inserts `metadata` (greedy, alias `symbol`) before `function`. No
other component modifies it, and it has no hook. Prism knows it only as `birb`.

## Reused from clike

`comment[0]`, `comment[1]`, `boolean[0]`, `function[0]`, `number[0]` and `punctuation[0]` are
clike's regexes unchanged (`scripts/dump-grammar.ts birb 3`), so `birb.ts` uses
`clikeMatchers` for them. Birb has no inside grammars (clike's `class-name` inside is replaced
with two bare regexes), so there is no shared grammar object to check. No other file changed
apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`string`** (greedy, `r?("|')(?:\\.|(?!\1)[^\\])*\1`): strings span lines (`[^\\]` takes
  line breaks), but a backslash before a line terminator (`\n`, `\r`, U+2028, U+2029: `.`) or at
  the end of the text ends the body with no quote after it, so the string fails and the search
  moves on to the next quote. The first unescaped quote of its kind closes the string;
  backtracking can't find another end (giving back iterations only stops before a backslash or a
  body character). The `r` needs no `\b` (`bar"x"` gives `r"x"`) and is only taken at `from` or
  later.
- **`class-name[0]`** (`\b[A-Z](?:[\d_]*[a-zA-Z]\w*)?\b`): a word starting with a capital is a
  class name when a letter follows the capital's run of digits and `_` (`A1b`, `A_c`, `Foo`) or
  when it is the capital alone; `A1`, `A_`, `A12` are none (the group fails, and `\b` after the
  capital doesn't hold). A non-ASCII letter ends the word (`Aé` gives `A`).
- **`class-name[1]`** (types before a name: `\b(?:[A-Z]\w*|(?!(?:var|void)\b)[a-z]\w*)(?=\s+\w+\s*[;,=()])`):
  any word starting with an ASCII letter except exactly `var` and `void` (`vars`, `voidx`, `vAR`
  qualify), followed by spaces (any `\s`, line breaks and U+2028 included), a word, optional
  spaces and one of `;,=()`. Only whole words can match (giving any part back leaves a word
  character where a space or the class is needed). As it isn't greedy, the lookahead stops at
  the fragment's end (`int "s" x;`: no class name, the string cuts the fragment).
- **`keyword`**: case-sensitive (`noSeeb`, not `noseeb`).
- **`metadata`** (`<\w+>`, greedy, alias `symbol`): no `\b` around it (`List<int>` gives
  `<int>`), so it takes generic arguments too; tried after `keyword` and `boolean`, before
  `function`.
- **`operator`**: `++`, `--`, `&&`, `||` before the `X=` forms; `<<=`/`>>=`, `<<`/`>>`, `<=`;
  `~/=`, `~/`, `~` (`~=` is `~` then `=`); `===` is `==` then `=`; `??` is `?` twice, `::` `:`
  twice.
- **`variable`** (`\b[a-z_]\w*\b`): every remaining word that starts with a lower-case ASCII
  letter or `_`.

## Planted bugs

Each bug was planted alone in a copy of `birb.ts`, then the suite (`test/parity/birb.test.ts`,
growth cases left out) was run and the file restored from the copy (`cp`):

| Bug                                                                                         | Caught by                                                              |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| class-name[0]: `A1` gives `A` (the optional group's failure taken as a match: backtracking) | `class-name[0]`, random tokens (random, other whitespace, long), files |
| string: the `r` taken before `from` (lookbehind-like edge)                                  | `string[0]`                                                            |
| string: a backslash escapes U+2028/U+2029 (escape rule, line terminator)                    | `string[0]`, random tokens (random, other whitespace, long)            |
| class-name[1]: `var`/`void` excluded case-insensitively (`vAR x;`; case folding)            | `class-name[1]`, random tokens (random, other whitespace, long)        |
| string: one memo for both quote kinds                                                       | random tokens (long), files                                            |
| class-name[1]: `\s+` after the type made optional                                           | not caught: equivalent (after a word's end comes no word character)    |

## Growth

The growth search (`scripts/growth.ts birb 8 400`, 643 inputs, run by `check-language`) is at
the edge of its timer on this machine: every flagged input takes 5-18 ms at 16k characters, and
the set changes from run to run. Three runs: at load 48, twelve inputs at 15-26x (`"A$\"''"`,
`"f("`, …; measured again at 16k to 1M characters they grow 2-10x per 4x without pattern); at
load 12, none; at load 30, twelve others at 8.1-9.7x (`'""'`, `"0x1F"`, `"42*"`,
`"while (true) {}\n"`, …). All twelve of the last run pass `growth()` (CPU time, sizes up to
where the small text takes 20 ms, best of five) in a throwaway test: linear. So the final
`REVIEW growth` is load noise, not a superlinear input. The final run (load 35) flagged two
more, `"r}*/"` (8.3x, 7 ms) and `"<<<>int x,"` (8.4x, 6 ms); both pass `growth()` too.

Probed by hand (rematch cascades: string openers before comment openers, escaped quotes before
strings, metadata), Prism is quadratic and ours linear (ms at 4k / 16k / 64k characters):

| Repeated unit | Prism              | ours              |
| ------------- | ------------------ | ----------------- |
| `"//"; `      | 15.9 / 64.5 / 1381 | 1.5 / 10.8 / 18.3 |
| `"/*"`        | 23.8 / 151 / 2290  | 0.8 / 6.2 / 13.1  |
| `"/*'`        | 6.0 / 87.1 / 1655  | 0.9 / 3.0 / 16.7  |
| `r"//"`       | 5.7 / 79.2 / 1320  | 0.8 / 2.7 / 10.5  |
| `\'"x"`       | 14.8 / 168 / 2122  | 1.6 / 5.5 / 23.3  |
| `\'<a>`       | 8.7 / 115 / 1862   | 0.6 / 3.1 / 13.5  |
| `'/*"//` + LF | 1.3 / 15.0 / 231   | 0.9 / 1.3 / 6.0   |

(Timings on a loaded machine; the shape, not the numbers, is the point.) The first six are
`growth()` cases in `test/parity/birb.test.ts`. What keeps them linear: the string body is
memoized per quote kind (`birb-string-dq`, `birb-string-sq`: an escaped quote before every later
string leaves an unclosed string at each `'` whose scan would otherwise run to the end), and the
greedy matchers (`string`, `metadata`) find quotes and `<` with `nextOccurrence`. No input was
found where ours is superlinear.

## Speed

`scripts/check-language.ts birb` (73 files, 1.05M characters):
`{"coldMs":{"ours":163.9,"prism":2843.4},"warmMs":{"ours":68.8,"prism":2084.9},"warmRatio":0.03}`
(final run, load 35; at load 12: warm 57.6 ms against 1956 ms).
Prism's time is dominated by its rematch cascades on the Dart stand-in files.

## Corpus

Birb is thin: RosettaCode has no Birb, and of the 27 GitHub files in `test/corpus/github.json`
only Calamity210/BirbLang's are the Birb that Prism highlights (marvinborner/birb is a
different language of the same name, eimink/birb another, Measure13's `.uvguix.BirB` are Keil
XML). No `.birb` files exist on this machine, so `test/corpus/birb.txt` lists 40 Dart files from
`/nix/store` (pub packages: dart_style, args, yaml_edit, http_parser, …): Birb's syntax is
Dart-like, and parity holds for any input. A reviewer may prefer to drop them or find more real
Birb.
