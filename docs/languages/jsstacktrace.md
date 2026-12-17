# JS stack trace

`src/languages/jsstacktrace.ts`, from `prism-jsstacktrace.js` (no other component changes it, no
hook). Two token types at the top, in Obsidian's order: `error-message` (`^\S.*`, m flag, alias
`string`) and `stack-frame` (`(^[ \t]+)at[ \t].*`, m flag, lookbehind). A stack frame's text is
tokenized with `not-my-code` (alias `comment`), `filename` (alias `url`), `function` (inside:
`punctuation` `\.`), `punctuation` (`[()]`), `keyword` (`\b(?:at|new)\b`), `alias` (alias
`variable`) and `line-number` (alias `number`, inside: `punctuation` `:`). No pattern is greedy,
so there are no rematches: each pattern runs on the fragments the earlier ones left, and `^`,
`\b` and the lookbehinds see only their fragment. No other language's grammar is inside.

## Prism quirks reproduced

- **Line terminators are JavaScript's**: `\r`, U+2028 and U+2029 end a line for `^` and `.*`, so
  `x   at f` is an error message and a stack frame. The blank before `at` is `[ \t]` only:
  a line indented with U+00A0 or `\v` is no stack frame (and, starting with whitespace, no error
  message either: it stays plain text).
- **not-my-code is all or nothing**: every alternative ends with `.*`, so a frame either is one
  `comment` token from `at` to the end of the line or isn't. `(?!\s)` after the blanks: `at`
  followed by blanks and then U+00A0 is never not-my-code. `<anonymous>` counts only at the end of
  the line (`$`), `(<anonymous>)`, `(<unknown>`, `(internal/`, `(node.js` and `node_modules`
  anywhere after the blanks, and `node.js` / `<unknown>` only right after them.
- **A drive letter backs off**: `(?:[a-zA-Z]:)?[^():]+(?=:)` after `at ` or `(`: when the drive
  letter's colon is followed by nothing usable (`at C:(`, `at C::`, `at C:` at the end), the
  optional group is given up and the file name is the letter alone (`C`, before its colon).
- **A file name is any run without `(`, `)` or `:`**, spaces and line breaks included, as long as
  a `:` follows: `at foo bar:1` gives the file name `foo bar`.
- **`new` is optional twice**: `at new (` gives the function `new` (with `new\s+` the name
  can't start, so the group is skipped and `new` itself is the name); `at newFoo` is the
  function `newFoo`.
- **A function name goes on through U+00A0 and other spaces from U+00A0 up** (the rest class is
  `[.$\w\xA0-￿<>]`, without `(?!\s)`), and so does an alias's name (`[a ]` is an
  alias); only the first character excludes `\s`. An alias's name takes no `.`, `<` or `>`
  (`[$\w\xA0-￿]*`): `at f [a<b]` and `at x [a>]` leave the brackets plain text.
- **The line number backs off to the line**: `:\d+(?::\d+)?\b` on `:1:2x` gives `:1` (no `\b`
  after `2`, the `:` before the column is a boundary); `:12x` gives nothing (the digits can't
  give back to a boundary).

## Planted bugs (recipe step 5)

Each planted alone in a saved copy of the module, restored with `cp`; all caught on the first try
(the original pieces already reached them), each by the matcher's own regex test and the
random-input token tests:

| Bug                                                                                        | Caught by                                                      |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| line-number: no back-off to the line when the column isn't followed by `\b` (backtracking) | `line-number[0]`, random input (all three kinds)               |
| filename/function: `\b` before `at` not checked (lookbehind edge: `xat 1:`)                | `filename[0]`, `function[0]`, random input (all three kinds)   |
| not-my-code: `<anonymous>` accepted anywhere, not only before the line's end (`$` rule)    | `not-my-code[0]`, random input (all three kinds), real files   |
| U+2028 not checked when choosing the `\n`-only fast path (line-terminator rule)            | `error-message[0]`, `stack-frame[0]`, random input (all kinds) |
| (first version) next line found by `\n` only                                               | `error-message[0]`, `stack-frame[0]`, `not-my-code[0]`, random |
| function: spaces from U+00A0 up excluded from the rest of the name (`\s` rule)             | `function[0]`, random input (all three kinds)                  |
| filename: no fallback to the drive letter alone (`(?:[a-zA-Z]:)?` back-off)                | `filename[0]`, random input (all three kinds)                  |
| (review) alias: the name run also takes `<` and `>` (the function's class minus `.`)       | `alias[0]`, random input (all three kinds)                     |

The last row survived the original pieces (none put `<` or `>` between an alias's first character
and its `]`); the pieces `[a<b]`, `[a>]`, `[as <init>]`, `[a.b]`, `[a-b]`, `[x<`, `y>]` and the
frames `  at f [a<b] (x.js:1:2)` and `  at x [a.b>]` were added for it. A review also planted
these, each caught by the suite: error-message `\S` as `> 0x20`, not-my-code without `(?!\s)`,
alias `as\s+` as space/tab only, a drive letter from any `\w`, function without the fallback to
`new` as the name, stack-frame `at` followed by any `\s`, U+2029 dropped from the `\n`-only check,
and the indent walk-back bounded by 0 instead of `from` (caught by the matcher's regex test only:
at token level a non-greedy pattern is always matched from 0).

There is no case folding (no `i` flag) and no escape rule in this grammar; the plants target what
it has instead: line terminators, `\s` classes and back-off.

## Growth

`check-language`'s growth search: 0 of 520 inputs grow faster than 8x. Repeat units probed by
hand (ms, best of 3, the built package; ours at 4k / 16k / 64k / 256k characters, Prism at 4k /
16k / 64k). Every unit is linear here; Prism is quadratic on a stack frame with many `at`s and no
`:`, where filename's `\bat\s+(?!\s)…[^():]+(?=:)` runs to the end of the line from every `at`
(ours finds the next `(`, `)` or `:` by lookup):

| Unit (on one indented line unless shown) | Ours 4k / 16k / 64k / 256k | Prism 4k / 16k / 64k |
| ---------------------------------------- | -------------------------- | -------------------- |
| `at ` after `  `                         | 3.9 / 3.4 / 18.3 / 76.7    | 8.4 / 171 / 3,274    |
| ` at`                                    | 0.9 / 6.6 / 43.4 / 131.6   | 48.5 / 262 / 4,592   |
| `\tat`                                   | 0.9 / 3.6 / 44.2 / 161.2   | 24.1 / 420 / 4,878   |
| ` at at x`                               | 1.0 / 2.8 / 13.6 / 131.6   | 19.8 / 177 / 3,957   |
| ` at a.js`                               | 0.8 / 2.8 / 24.7 / 112.7   | 5.9 / 143 / 1,874    |
| `  at new at`                            | 15.2 / 8.6 / 13.3 / 136.1  | 11.4 / 177 / 2,581   |
| `(a` after ` at`                         | 1.9 / 4.6 / 23.5 / 96.8    | 1.8 / 2.3 / 13.9     |
| `[as ` after ` at`                       | 0.8 / 1.3 / 1.7 / 7.1      | 0.1 / 0.3 / 0.7      |
| `:1:2a` after ` at`                      | 0.7 / 2.2 / 10.0 / 70.4    | 0.2 / 1.6 / 11.5     |
| `  at f (a.js:1:2)\n`                    | 0.7 / 3.1 / 15.9 / 76.8    | 0.6 / 2.6 / 11.4     |
| `\r\n  at f (a.js:1:2)`                  | 1.8 / 4.0 / 38.4 / 197.6   | 0.6 / 2.6 / 41.7     |
| U+2028 `  at x`                          | 6.7 / 4.7 / 30.8 / 160.7   | 4.4 / 3.6 / 46.2     |
| `x\r`                                    | 0.9 / 1.3 / 6.3 / 69.7     | 0.3 / 1.4 / 9.6      |
| `\n ` (no token at all)                  | 0.2 / 0.2 / 0.6 / 2.5      | 0.0 / 0.0 / 0.1      |

The first five are in `test/parity/jsstacktrace.test.ts` (`growth`). The first version memoized
filename's `[^():]+` run with `memoized`; linear too, but recording every position of a long run
in a map made `at nnnn…` 8x slower than Prism at 64k; the lookup (`nextOccurrence` for each of the
three characters) replaced it.

## Speed

`check-language`: 59 files, 891,890 characters; warm ours 3.5 ms / Prism 3.1 ms (ratio 1.13); final run: cold 33.1 / 16.4 ms, warm 5.4 / 4.3 ms (ratio 1.25). The
first version was 2.85x: its line scans went through `nextLineEnd`'s table, which costs a pass of
its own per text. Now a line's end is the native `indexOf("\n")` when the text being tokenized has
no `\r`, U+2028 or U+2029 (checked once per text with `includes`), else a direct scan; a stack
frame is found by jumping from `at` to `at` and checking its indent backwards.

## For a reviewer

- `newlinesOnly` keeps the last text it checked in a module variable (one string reference, held
  until the next text is tokenized): an identity check on the hot path instead of three
  `includes` per line. A different string with the same content compares equal and has the same
  answer, so it is never wrong.
- Real stack traces are thin on this machine: there is no RosettaCode language and no GitHub file
  for jsstacktrace, so the corpus is Prism's three fixtures plus 50 local files with Node stack
  traces (test-runner and build logs, `yarn-error.log`s, READMEs of error libraries such as
  verror, depd, clean-stack and source-map-support, `.d.ts` files with traces in their comments,
  flatpak-builder caches of such READMEs). Several are prose with a few traces in them, which
  still exercises `error-message` heavily.
