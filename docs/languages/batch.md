# batch

`src/languages/batch.ts`: prism-batch.js as Obsidian loads it. No other component modifies it,
it requires no other language and it has no hook. The effective grammar
(`scripts/dump-grammar.ts batch 3`) is prismjs 1.30.0's file. Prism knows it only as `batch`. No
pattern is greedy, so there are no rematches and no rematch cascades. The inside grammars share
one `string`, `parameter`, `variable` and `number` pattern object each, as Prism's do. No shared
file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- Commands (`comment[1]` `rem`, `command[0..4]`) have the lookbehind `((?:^|[&(])[ \t]*)` (`m`
  flag; ELSE's also takes `)`; the other commands' also takes `@?`). Its start has to be at
  `from` or later. Starts come in text order, and at a start that is both a line start and one of
  the characters, `^` is tried first. They are found by lookup: the set's characters with
  `nextOccurrence`, line starts with `nextLineEnd`. `[ \t]*` is only space and tab: a U+00A0 or
  `\v` before a command means no command. Since nothing is greedy, `^` is a fragment's start too
  (as in Prism): `x & y` after an operator token starts a command again.
- `i` without `u`: only ASCII letters fold (`ſet`, `lſs`, `exiſt` and U+212A are no keywords).
  The other-commands pattern has no `i`, but its keyword is `\w+` anyway.
- Bodies (`rem`, SET, other commands): `[^^&)\r\n]` or `^` with `\r\n` or any one character. A
  `^` at the text's end ends the body before it. U+2028 is no line end here (only CR and LF
  are), so a body runs across it. `^` + `\r\n` takes three characters: the loop is followed by
  nothing, so its first way out is the match, and no later iteration is ever given back.
- Strings `"(?:[\\"]"|[^"])*"(?!")` (in other commands' bodies and every `inside`): `\"` and
  `""` are pairs, and a quote that is no pair's first closes the string. Without one up to the
  text's end, the regex backtracks to the last `\"` on the way and takes the `\` alone: the
  quote run that starts there is odd (its other quotes were pairs), so its last quote closes the
  string. `"a\""""` (unclosed) is the string `"a\""""` (through the run), from the first quote of
  `"a""` there is no string (the match is the `""` after `a`).
  Scanned once per position (`batch-string` memo, stored like SQL's doubled quotes).
- Options `(?: \/[a-z?](?:[ :](?:"[^"]*"|[^\s"/]\S*))?)*` (FOR, IF; SET without `?`): the value
  is tried first, and a value can't start with `/`, so where a value follows, no option can
  follow the bare one. The options form a chain, and the fallbacks are tried from the last option
  back: the rest after the bare option, then the rest before the option. `for /f x in (a) do`
  takes `/f` bare (with `x` as its value, ` in` would have to be the variable). The result from a
  position is memoized (`batch-for-options`, `batch-if-options`, `batch-set-options`).
- FOR: ` \S+ in \([^)]+\) do` with no `\b` after `do` (`for x in (a) dox` matches `…do`), and the
  `(…)` runs to the first `)`, across lines; `()` fails. `\S+` must end at a plain space.
- IF: `not ` first, then `cmdextversion \d+ | defined \w+ | errorlevel \d+ | exist \S+` before
  the comparison (so `if errorlevel 1==2` is `if errorlevel 1`). The left operand
  `(?:(?!==)\S)+` stops at the first `==`, and a shorter one never helps. The left operand is
  optional: `if ==b` and `if  equ b` (two spaces) are comparisons. A `"`-operand without a
  comparison after it doesn't fall back to the unquoted form (`(?!")`).
- `else\b` after `&`, `(` or `)` too (`) else (`).
- Inside: `^for\b`, `^if\b`, `^else\b`, `^set\b`, `^\w+\b` have no `m` flag (the token's start
  only). `parameter`'s `$` has `m`: before CR, LF, U+2028, U+2029 or at the end.
  `--[a-z-]+\b` gives back to the last `\b` (`--a-` is `--a`); `-[a-z]\b` is tried first (`-a-`
  is `-a`). `!\S+!` gives back to the last `!` in the non-space run, with at least one character
  between. `(?:\b|-)\d+\b`: `-5` starts at the `-` either way. SET's `\w+(?=(?:op)?=)` has no `\b`
  before it. The other commands' `label` `(^\s*):\S+` (`m`) can cross blank lines.

## Planted bugs

Each bug was planted alone in a copy of `batch.ts`, the suite run, and the file restored from the
copy (`cp`, checked with `cmp`):

| Bug                                                                           | Caught by                                                  |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------- |
| string: no backtracking to the last `\"` (unclosed strings fail)              | every `string[0]`, `command[4]`, random tokens (all kinds) |
| label inside commands: `^` holds at `from` (lookbehind edge)                  | `command[4] > label[0]` (matcher comparison only)          |
| bodies: `^` + `\r\n` takes two characters (escape rule)                       | `comment[1]`, `command[3]`, random tokens, real files      |
| `startsWithI` folds Unicode (`ſ` → `S`; case folding)                         | `command[1]`, `command[3]`, their keywords, random tokens  |
| `parameter`'s `$` only before LF (line-terminator rule)                       | every `parameter[0]`, random tokens, real files            |
| `--[a-z-]+\b` doesn't give back to an earlier `\b` (backtracking)             | every `parameter[0]`, random tokens, real files            |
| IF: no fallback without `not ` (backtracking)                                 | `command[1]`, random tokens                                |
| options: no fallback to the rest after the bare option                        | `command[0]`, `command[1]`, random tokens, real files      |
| `!\S+!` accepts no character between the `!`s                                 | every `variable[0]`, random tokens, real files             |
| IF's left operand doesn't stop at `==`                                        | `command[1]`, random tokens, real files                    |
| IF: a failed `"`-operand falls back to the unquoted run (ignores `(?!")`)     | `command[1]`, random tokens (pieces `if "a"b==c`, `"a"x`)  |
| variable: `%%?` keeps the second `%` with no `[~:\w]` after it                | not caught: equivalent (below)                             |
| the `--` run skip removed (growth, see below)                                 | "one long run" growth tests (16x for 4x)                   |
| string memo: a stored `\"` before the reader's position taken as the reader's | not caught: unreachable (below)                            |

The variable bug is equivalent: if the second `%` is kept, the next character is that `%`'s
successor, which is not in `[~:\w]`; if it isn't kept, the next character is the `%` itself,
which isn't either. Both fail at the same check and go on with the next start.

The label bug shows only in the matcher comparison: inside a token, the engine calls the pattern
from a fragment's start, where `^` holds anyway.

The string memo's `-v - 2 >= k` check: a stored `\"` comes from a scan that failed to find a
closing quote, so every quote after that `\"` on its way is in a `""` pair. Memos exist only in a
tokenize, and the only scans that share a text after such a string are the body's later strings,
which start at a pair's second quote: off the stored way by one, they close at the end of the
first quote run, before reaching a stored position. The inside `string` pattern continues in a
new fragment after a match, which has its own memos. The check is kept since it is what makes
the memo correct for any reader.

## Growth

The growth search in `check-language` (634 inputs) reports nothing above 8x on a quiet machine. On a loaded one a run can flag a few inputs as REVIEW (`if /i a==b`, `cmd --x-y`, `for /l %%a in (1,1,5) do`, `for /f\tx in (y) do`, …) and the next run none: probed at 16k, 64k and 256k characters they grow linearly, so that is timing noise. No pattern is
greedy, so Prism has no rematch cascades here; its superlinear inputs are a regex retried at
each start of one search. Hand probes (ms, ours (built package) / Prism, at 4k / 16k
characters; ours at 64k):

| Input                    | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------------------------ | ------------------- | -------------- |
| `(for /a:x` repeated     | 9.8 / 9.4 / 15.0    | 4.5 / 70.8     |
| `(for x in (` repeated   | 0.6 / 2.3 / 9.6     | 1.6 / 23.7     |
| `if /a:x(` repeated      | 1.1 / 3.7 / 16.6    | 7.5 / 121.9    |
| `(for /? /? x` repeated  | 0.4 / 1.8 / 10.0    | 1.6 / 23.7     |
| `set /a ` + `a` repeated | 0.2 / 0.4 / 1.4     | 27.7 / 410.5   |
| `echo ` + `-` repeated   | 0.7 / 0.8 / 1.5     | 12.2 / 186.1   |
| `echo ` + `--` repeated  | 0.1 / 0.4 / 1.5     | 11.8 / 186.5   |

The last two were ours too before the fix (77.9 / 1563.2 / 21540.4 ms for `-`): `--[a-z-]+\b`
scanned the run to its end from each `-`. After a `--` finds no `\b` in its run, none of the
run's later `-`s can match (they would need one of the same boundaries), so the search goes on
after the run. The first four are in `growth`, the last three in the "one long run" tests (a
prefix and one long run, which `growth`'s repeated units can't express).

Linear in both (tokens equal Prism's at 1, 2, 3, 7 and 300 repetitions, 4x per step): unclosed
quotes in options and operands (`(for /a "`, `(if "`, `(set /a "`, `(if /a "`, `(for /a:"`),
strings with `\"`, `""` and unclosed quotes after a command, `!`, `%`, `^`, `"&`, `":`, `::\n`,
`\n:`, `\n `, `(else`, `)(`, `@@`, `(rem "`, `&set `, `(if a==`, `(if not `, `(if exist `,
long option chains (`(for /a /b`, `(if /a /b`, `(set /a /b`).

## Speed

From the final `check-language` run (601 corpus files, 1.81M characters): warm ours 113.8 ms,
Prism 69.9 ms (1.63x); cold ours 189.8 ms, Prism 74.1 ms. The first version
was 2.45x: each command pattern tried every character as a lookbehind start, and bodies were
scanned through `memoized`'s step closure. Now the starts are found by lookup, the bodies are
plain loops (a body is scanned once per match), and `^::`/`^:` jump to their prefix's
occurrences. The rest is the engine's own per-fragment work (Prism's regexes run natively).

## For a reviewer

- Strings' backtracking (`stringClose`) and the options chain (`options`) are the two places
  where the regex's backtracking is reasoned out rather than mirrored; both comments give the
  argument, and the planted bugs above show the suite sees both.
- Corpus: 300 RosettaCode solutions, 300 GitHub files (`test/corpus/github.json`), Prism's
  fixtures and 129 local files (`test/corpus/batch.txt`: node/npm/yarn shims, Python and gyp
  build scripts, Wine, Maven, Gradle, Go's `all.bat`/`make.bat`, …; many are small shims).
