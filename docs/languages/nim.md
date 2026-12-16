# nim

`src/languages/nim.ts`: prism-nim.js as Obsidian loads it. No component modifies it, it builds on
no other language and it has no hook. The effective grammar (`scripts/dump-grammar.ts nim 3`) is
prismjs 1.30.0's file. Prism knows it only as `nim`. Its two inside grammars (`function`'s
`operator: /\*$/` and `identifier`'s ``punctuation: /`/``) are its own. No shared file changed
apart from `registry.ts` (generated).

## Prism quirks reproduced

- `string`'s optional name (`\b(?!\d)(?:\w|\\x[89a-fA-F][0-9a-fA-F])+`, a generalized raw string
  literal such as `r"…"` or `fmt"…"`): a name's units can't give back (a shorter name is followed
  by another unit, not by a quote), and every position of a run of units has the same end (an
  escape's last three characters are word characters). So the string at the first quote that
  opens one is the leftmost match, and its start is the first position of the units before the
  quote with `\b` and no digit there: `1"s"` is the string `"s"`, `x1"s"` is all of it,
  `1\x80"s"` starts at the backslash (`\b` between `1` and `\`), `a\x7f"s"` is `"s"` only
  (`\x7f` is no unit). The search starts at `from`, so the name is cut there (`\b` still looks
  at the character before).
- `"""[\s\S]*?"""(?!")`: the lazy body stops at the first `"""` not followed by a quote, which is
  the last three quotes of the first run of three or more after the opening (`""""x""""` is one
  string; `"""""` is no triple-quoted string).
- `"(?:\\[\s\S]|""|[^"\\])*"`: doubled quotes are taken by the loop; without a closing quote the
  regex gives the last doubled quote back and closes on its first half (`"a""b` gives `"a"`,
  `"""""` gives `""""` then a plain `"`). A backslash at the end stops the loop.
- `char` (`'(?:\\(?:\d+|x[\da-fA-F]{0,2}|.)|[^'])'`): after a backslash the alternatives are
  tried in order, and the last resort is `[^']` taking the backslash itself: `'\'` is a char,
  `'\''` is a char (the `.` alternative), `'\1a'` and `'\xabc'` are not. `.` doesn't take a line
  terminator (`'\` + LF + `'` is no char), `[^']` does (`'` LF `'` is one).
- `function` has no `\b`: `1f(` is the function `f` (the search skips the digit: `(?!\d)`), and
  `12(` has none. Its tail is `\*?(?:\[[^\]]+\])?(?=\s*\()` with the star tried first; the bracket
  runs to the first `]` (across lines and other brackets), and `[]` is no bracket. Backtick names
  (`` `+`* ``) take any character but a backtick, CR or LF (U+2028 is fine).
- `function`'s `\*$` has no `m` flag: the star at the very end of the token (`f*(` but not
  `f*[T](`).
- `number`'s hex alternative (`0[xXoObB][\da-fA-F_]+`) takes `f` before the suffix can (`0x1f`
  is all hex digits; `0xffu8` ends with the suffix `u8`). `0xg` falls back to `0`. `(?!\.\.)`
  keeps `1..2` apart; `1.` and `1.e5` are numbers; `2e+` is `2`. The suffix is case-sensitive.
- `keyword` and the operator words are plain `\b(…)\b` lists; `is` is tried before `isnot` and
  fails its `\b` there, so `isnot` is one operator.
- `operator` (`m` flag) has a one-character lookbehind group: `^` (a line's start, or a
  fragment's), an opening bracket before `..`, or any character but a line terminator and an
  opening bracket before a single `.`. So `(.x` has no operator (the `(.` is punctuation), but
  `[..]` has the operator `..`. The operator loop takes `..` before `.`, and a single `.` only
  when no `)`, `}` or `]` follows (`...)` is `..` then punctuation `.)`).

## Planted bugs

Each bug was planted alone in a copy of `nim.ts`, the suite (`test/parity/nim.test.ts`) run, and
the file restored from the copy (`cp`):

| Bug                                                                                    | Result         |
| -------------------------------------------------------------------------------------- | -------------- |
| string: no give-back of the last doubled quote when unclosed (backtracking)            | 4 tests failed |
| operator lookbehind: every opening bracket before `.` refused, also before `..` (edge) | 5 tests failed |
| char: the `.` after a backslash also takes line terminators (escape rule)              | 4 tests failed |
| identifier/function backticks: `\r` no longer ends them (line terminators)             | 5 tests failed |
| string/function names: `\x[89a-f]` lower case only (case of the escape's hex digit)    | 5 tests failed |
| function: a run whose first character is a digit tried no later start (`(?!\d)`)       | 4 tests failed |
| string/function names: `\X` accepted as well as `\x` (escape rule)                     | 5 tests failed |
| number: the suffix `[iuf]` also takes `I`, `U`, `F` (case)                             | 4 tests failed |
| char: the `\d+` escape capped at 3 digits                                              | 4 tests failed |

The first six were caught with the first pieces. The last three survived a review (no piece had
`\X`, an uppercase suffix right after a number, or a char escape of 4 or more digits); pieces
`b\X8a"s"`, `b\X8a(`, `1I`, `2U`, `3F`, `1'I8`, `'\1234'` and others now catch them.

## Growth

`scripts/growth.ts nim`: 0 of 652 inputs grow faster than 8x for 4x the text (latest run; the
first found 0 of 1,038). The search doesn't try every triple: the review's cascades below were
not among its inputs.

Inputs where Prism is quadratic and ours linear (times in ms at 4k and 16k characters, best of
three; these are in `test/parity/nim.test.ts`):

| Unit repeated | Ours 4k / 16k | Prism 4k / 16k |
| ------------- | ------------- | -------------- |
| `` `#` ``     | 3.4 / 8.5     | 34.8 / 509     |
| `` #`⏎` ``    | 5.1 / 10.9    | 33.7 / 772     |
| `` `a(` ``    | 1.0 / 4.6     | 9.7 / 149      |
| `'#'`         | 2.9 / 2.3     | 10.8 / 109     |
| `a["'`        | 1.0 / 1.4     | 3.2 / 44.8     |
| `a*["`        | 0.4 / 2.0     | 2.7 / 44.0     |
| `a["(`        | 1.1 / 2.0     | 2.8 / 42.2     |
| `a[#⏎](`      | 0.9 / 5.5     | 19.4 / 331     |
| `"\`          | 2.7 / 4.0     | 5.0 / 76.1     |

Prism's own rematch cascades, quadratic in ours because the engine replays Prism's algorithm
step for step (Prism is about cubic on them). The function matcher is not the cause: with it
returning nothing, `"'` repeated takes the same time. They are tested for Prism's tokens only:

| Unit repeated | Ours 4k / 16k | Prism 4k / 16k |
| ------------- | ------------- | -------------- |
| `"'`          | 60 / 1,087    | 243 / 13,917   |
| `'"`          | 63 / 1,099    | 249 / 13,826   |
| `` "` ``      | 92 / 1,352    | 374 / 14,368   |
| `` `" ``      | 61 / 1,065    | 268 / 14,996   |
| `'"'"`        | 61 / 1,124    | 246 / 13,071   |
| ``'`"``       | 114 / 944     | 270 / 15,546   |
| `` `'" ``     | 30 / 505      | 127 / 6,475    |
| `` `"'` ``    | 58 / 930      | 202 / 10,674   |
| `` """` ``    | 19 / 363      | 69 / 3,426     |
| `` `"""` ``   | 36 / 684      | 129 / 6,421    |
| ``"""`'``     | 13 / 238      | 46 / 2,323     |
| `` `'""" ``   | 13 / 246      | 46 / 2,333     |
| `` """'` ``   | 13 / 238      | 45 / 2,318     |
| ``'`"""``     | 13 / 239      | 45 / 2,313     |

Each is a greedy string, char or identifier that swallows a token ending inside the next unit;
the rematch finds a token from the swallowed one's rest that reaches into the unit after, and so
on to the end. Five were found in review (timed in a later run): `` `'" ``, the reverse order of
``'`"``, and the four that mix a triple quote, a backtick and an apostrophe. Same mechanism;
Prism's growth on them is about 50x for 4x the text, ours about 17x.

The `function` search was first memoized per position (`memoized`), which made it linear but
slow: `` `'# `` repeated at 256k characters took 51 ms against Prism's 4.7 ms, mostly in the
memo's map. A plain scan that tries each run of units once is as linear as Prism's search
(searches restart only after a match), and took 22 ms. The rest of that time is the text index's
occurrence tables (`'`, `` ` ``, line ends) and one lookup per apostrophe in `char`: still about
5x Prism on that input, linear. The only memoized scans left are the double-quoted body
(`nim-quoted`, as SQL's) and the run of closing quotes of a triple-quoted string
(`nim-quote-run`).

## Speed

`scripts/check-language.ts nim` on 442 real files (1,186,679 characters): warm 68.5 ms ours,
63.0 ms Prism (ratio 1.09); cold 135 ms ours, 83.3 ms Prism.

## For a reviewer

- `parenFollows` keeps its last answer in module state (text and position): many names can share
  one `]` before a long stretch of spaces (`a[a[a[…] ` + spaces). It is a cache by value, so
  correct for any text, but it is module state.
- The real code is RosettaCode's 300 (of 1,871) Nim solutions, Prism's fixtures and 166 files of
  Nim 2.2.10's own source tree (`lib/`, `compiler/`, `tests/`, `tools/`) from the Nix store.
  `test/corpus/github.json` lists no Nim repositories.
