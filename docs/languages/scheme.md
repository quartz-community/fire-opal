# scheme

`src/languages/scheme.ts`: prism-scheme.js as Obsidian loads it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts scheme 3`) is prismjs
1.30.0's file. Prism knows it only as `scheme`; Racket (`racket`) extends it, so the matchers are
exported as `schemeMatchers`. It requires no other language and has no inside grammars. Greedy:
`string`, `symbol`, `char` and `identifier` (`comment` isn't). The keyword (48) and builtin (195)
words are data in `src/languages/scheme-words.ts`, every word each regex matches, expanded from
Prism's regexes; `test/parity/scheme.test.ts` expands Obsidian's regexes again and compares. No
shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (not greedy) has three alternatives, tried at each `;` or `#`:
  - `;.*`: every `;` starts one, to the next line terminator (`\n`, `\r`, U+2028, U+2029).
  - `#;\s*` followed by a bracketed datum with at most one level of nesting:
    `\((?:[^()]|\([^()]*\))*\)` (and the same with `[` `]`, each kind ignoring the other). A
    second nested level fails it (`#;(a (b (c)) d)` is no datum comment), and then its `;` starts
    a line comment: `#;` followed by anything but a bracket is `#` and a line comment.
  - `#|…|#` with one level of nesting: the first `|#` closes it, a `#|` opens a nested comment,
    and a `#|` inside a nested one fails the whole comment. A failed `#|` leaves the search going
    at the next `#`, so `#|#|x|#` repeated holds `#|x|#` comments.
  - All three scans are forced (no unit has a choice), so they are memoized at their outer
    positions, on the whole text (`located`): `comment` isn't greedy, and every match leaves a
    new fragment.
- `string` (`"(?:[^"\\]|\\.)*"`, greedy): line breaks are fine inside, but a `\` before a line
  terminator (or at the end) fails it, and the search moves on (as Clojure's: memoized, and a
  failed scan skips the escaped quotes it passed).
- `symbol` (`'[^()\[\]#'\s]+`, greedy): any character but brackets, `#`, `'` and whitespace,
  `"`, `;` and `|` included, so `'"a"` is a symbol `'"a"` and the string inside is swallowed
  (see Growth).
- `char` (`#\\(?:[ux][a-fA-F\d]+\b|[-a-zA-Z]+\b|[\uD800-\uDBFF][\uDC00-\uDFFF]|\S)`, greedy):
  `u`/`x` are lower case only; the hex run is all word characters, so only the whole run can end
  at `\b` (`#\x41g` is `#\x`). The letter run gives characters back until a `\b`: `#\a-b1` is
  `#\a-` (`\b` between `-` and `b`). A surrogate pair is one char; a lone
  surrogate or any other non-space character is `\S`. `#\` before whitespace or at the end is
  none.
- After an opening bracket (`lambda-parameter`, `keyword`, `builtin`, `operator`, `function`):
  Prism's lookbehind `(?:^|[^'`#])[(\[]` (`^`only at the fragment's start), so`'(if`,
`` `(if `` and `#(if` have none of them. The keyword, builtin and operator words hold no
  delimiter, so at most one of them is followed by `(?=[()\[\]\s]|$)`: a set lookup of the text
  up to the next delimiter. Case-sensitive (`(Define` is a function).
- `lambda-parameter[0]`: `\s+` takes every space (the parameter can't start with one); then a
  name (`[^|()\[\]'\s]+`) or a `|`-quoted name. `[1]`: `(lambda (` then `[^()\[\]']+`, which
  takes spaces and line breaks (`(lambda (x y)` gives the token `x y`).
- `number` (`i` flag, lookbehind `(^|[()\[\]\s])`, lookahead `(?=[()\[\]\s]|$)`): the number
  holds no delimiter, so a match is exactly the word up to the next delimiter; the matcher
  decides membership in Prism's language (the R7RS-like BNF in prism-scheme.js) instead of
  following the regex's choices. Every run is taken whole (nothing that may follow a part
  continues it), so each part has one possible end. Quirks of Prism's BNF reproduced:
  `\d+(?:\/\d+)` has no exponent (`1/2e3` is none); `#[box](?:#[ei])?` is a number on its own
  (`#x`, `#b#e`) by operator precedence, but `#e#x` alone is none; the decimal prefix is
  `#d(#[ei])?|#[ei](#d)?` (`#d#d1` is none); exponent letters `[esfdl]`; `+i`, `+inf.0i`,
  `1@-2`. Case folding is ASCII only (no `u` flag): `#X1F`, `+INF.0`, `1E5`.
- `boolean`: exactly `#t`, `#f`, `#true` or `#false` between delimiters (case-sensitive).
- `function` (not greedy): a name or a `|`-quoted name after the bracket, followed by a
  delimiter or the fragment's end; a name followed by `|` or `'` is none.
- `identifier` (`(^|[()\[\]\s])\|(?:[^\\|]|\\.)*\|(?=…)`, greedy): the `|`-quoted scan is shared
  with `function` and `lambda-parameter` (memo `scheme-bar`, on the whole text). A `|` inside a
  failed scan is escaped (after a `\`, no delimiter), so no start lies inside one.
- `punctuation` `[()\[\]']`.

## Planted bugs

Each bug was planted alone in a copy of `scheme.ts`, the suite (`test/parity/scheme.test.ts`) run,
and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                                     | Caught by                                                                                                                  |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| char: `[-a-zA-Z]+\b` without giving back (`#\a-b1`; backtracking)                       | `char[0]`, random tokens (all kinds)                                                                                       |
| bracket lookbehind: the character before the bracket allowed before `from` (lookbehind) | `lambda-parameter[0]`, `[1]`, `keyword`, `builtin`, `operator`, `function`                                                 |
| `\|…\|`: a `\` before a line terminator taken as an escape (escape / line terminators)  | `lambda-parameter[0]`, `identifier[0]`, random tokens (all kinds)                                                          |
| number: `inf`/`nan` not case-folded (case folding)                                      | `number[0]`, random tokens (all kinds)                                                                                     |
| `;` comment ending only at `\n` (line terminators)                                      | `comment[0]`, random tokens (all kinds)                                                                                    |
| number: `#[box]` alone accepted after a `#[ei]` prefix (`#e#x`)                         | at first only random tokens with other whitespace; after adding `#e#x`-like pieces: `number[0]`, random tokens (all kinds) |
| a memoized end past the fragment kept (`inFragment`)                                    | random tokens (all kinds)                                                                                                  |
| datum comment: an inner group holding another                                           | `comment[0]`, random tokens (all kinds)                                                                                    |

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) reported nothing (see the final run
below). Probed by hand: units mixing string, symbol, char, `|`-name and comment openers,
unclosed constructs and brackets, repeated to 4k / 16k / 64k characters (some to 1M), tokens
compared with Prism's at 1, 2, 3, 7 and 300 repetitions: all identical. Times in ms (ours from
`dist/`, best of three, on a machine with other jobs running):

| Unit            | Prism 4k / 16k / 64k | Ours 4k / 16k / 64k |
| --------------- | -------------------- | ------------------- |
| `";"`           | 3.0 / 19.2 / 298.6   | 1.8 / 2.7 / 11.4    |
| `"\n;"`         | 1.8 / 11.8 / 185.6   | 0.9 / 1.6 / 6.6     |
| `";"(foo`       | 1.8 / 8.9 / 132.0    | 0.8 / 1.6 / 9.6     |
| `"\`            | 5.2 / 74.2 / 1216.5  | 0.3 / 0.9 / 3.0     |
| `#\"`           | 4.5 / 72.4 / 1126.1  | 0.8 / 2.4 / 15.4    |
| `"#\"`          | 4.0 / 10.7 / 141.2   | 1.8 / 3.7 / 24.2    |
| `"#;("`         | 0.9 / 12.0 / 182.7   | 1.0 / 2.0 / 9.8     |
| `";"#\|`        | 1.0 / 12.7 / 183.1   | 0.7 / 3.0 / 15.6    |
| `; \|⏎\|`       | 2.5 / 30.9 / 453.9   | 0.8 / 3.3 / 15.2    |
| `#\"'` (4k/16k) | 4.2 / 57.1           | 1.1 / 2.9           |
| `"#\` (4k/16k)  | 4.4 / 65.8           | 0.6 / 2.1           |
| `';` (4k/16k)   | 4.2 / 56.9           | 0.8 / 3.4           |
| `#\;` (4k/16k)  | 3.8 / 56.1           | 0.7 / 2.8           |

Prism's quadratic cases are rematch cascades: a greedy string (or char, or symbol) swallows the
comment or string that starts inside it, and the earlier patterns are tried again from there,
`;.*` running to the end of the (single) line each time, or the string scan rerunning over the
same escaped quotes. Ours looks line ends and characters up and memoizes the scans. These units
are in `test/parity/scheme.test.ts` (`growth`).

Fixed in ours (it was superlinear where Prism is linear): the matchers after an opening bracket
searched the next `(` and the next `[` with `indexOf`; a non-greedy pattern searches the rest of
the text again after each match, so a bracket kind that is far or absent made each search scan
to the end (`(foo ` repeated: 256k → 1M characters 67 → 882 ms, Prism 21 → 115 ms). Both are
looked up now (`nextOccurrence`): 49 → 208 ms. `(|`, `(a #|`, `(foo ` and `[foo ` are in the
growth tests.

### Superlinear in Prism and in ours (recorded)

A symbol may hold `"`, `|` and `;`, and an identifier may hold `"`: units where a symbol (or a
`|`-name) starts before a string and ends inside the next one make a cascade of greedy rematches
in Prism's own algorithm (each symbol swallows a string, the string pattern then rematches the
rest and finds a string that the next symbol swallows, and so on). Ours runs the same algorithm
and is about as superlinear (ms, 4k / 16k, plus 64k where measured):

| Unit    | Prism                    | Ours                      |
| ------- | ------------------------ | ------------------------- |
| `'"`    | 240.2 / 8581.3 / 83152.2 | 305.9 / 5875.2 / 118689.8 |
| `'a"`   | 79.0 / 1439.4 / 31221.5  | 100.1 / 1775.5 / 41063.5  |
| `\|"\|` | 64.9 / 1063.7 / 20230.1  | 72.4 / 1160.8 / 22956.8   |
| `"'`    | 177.2 / 3073.5           | 206.9 / 3578.9            |
| `'"(`   | 77.0 / 1338.1            | 101.9 / 1892.7            |
| `" '`   | 79.3 / 1384.2            | 93.9 / 1678.5             |
| `#\|'"` | 47.8 / 830.7             | 79.0 / 1315.4             |
| `'"⏎`   | 79.3 / 1345.6            | 91.3 / 1667.4             |
| `'\|"`  | 89.3 / 1560.2            | 99.2 / 1846.9             |

Ours is 0.7x to 1.6x Prism's time on these. Making them linear needs the cascade's result
without replaying Prism's passes (a single-pass stage, as the JSON case in AGENTS.md); not done.
Real code rarely has a `'` directly before a `"` without whitespace or a bracket between them.

Linear in both, ours slower in absolute terms on inputs made only of failed starts (64k
characters, ours / Prism): `#|` 7.1 / 0.7 ms, `|a ` 3.0 / 0.5 ms, ` |\|` 4.2 / 0.5 ms.

## Speed

From `check-language` (289 corpus files, 446k characters), the final run: warm ours 22.7 ms,
Prism 15.9 ms (1.43x); cold ours 55.9 ms, Prism 37.6 ms. Earlier runs: warm 1.28x and 1.24x;
1.85x before the bracket matchers filtered on the character after the bracket and `lambda`
was searched for directly. The growth search: 0 of 1187 inputs grow faster than 8x.

## For a reviewer

- Real Scheme on this machine is thin: 15 distinct files (Chicken egg scripts from nixpkgs, Guix
  test scripts, gettext's hello-guile, a rainbow-delimiters sample, Akku's parser) plus 40
  tree-sitter query files (`.scm`, S-expressions with strings, `;` comments, `#match?`
  predicates, `@captures`): not Scheme programs, but people do highlight them as Scheme.
  RosettaCode gives 655 Scheme solutions (300 used) and Prism's fixtures 15 files.
  `test/corpus/github.json` lists no Scheme files, so GitHub contributes nothing; real-world
  library code (R6RS/R7RS libraries, Guile modules, Racket-style code) is thin.
- `number` decides membership rather than following the regex (valid only because a number
  holds no delimiter and the lookahead requires one after it); its parts each assume that what
  may follow them can't continue their runs. The fuzz pieces cover the BNF's corners and the
  planted bugs above are caught, but this is the matcher to read closely.
- `keyword` / `builtin` / `operator` check a set instead of trying the alternatives in order;
  that relies on no word holding a delimiter (tested).
