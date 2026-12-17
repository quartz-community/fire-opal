# Java stack traces

`src/languages/javastacktrace.ts`, from `prism-javastacktrace.js` (no other component changes it,
no hook). Token types in Obsidian's order: `summary` (inside: `keyword`, `string`, `exceptions`
with `class-name`, `namespace`, `punctuation`; `message` alias `string`; `punctuation`),
`stack-frame` (inside: `keyword`, two `source` patterns, `class-name`, `function`,
`class-loader` alias `namespace`, `module` with `version` alias `number`, `namespace`,
`punctuation`), `more` (inside: `punctuation`, `number`, `keyword`). No pattern is greedy, so
there are no rematches; no grammar is shared with another language.

## Prism quirks reproduced

- **The outer patterns start at line starts** (`^` with `m`): after `\n`, `\r`, U+2028 or
  U+2029, and at the start of every fragment, so `at a(b)at a(b)` is two frames (the second
  starts the fragment after the first) and `\r\n` has an empty line between `\r` and `\n`. The
  indentation is `[\t ]*`: a U+00A0 or `\v` before `at` or a name means no token.
- **`Suppressed:` matches without its prefix**: the prefix `(?:Caused by:|Suppressed:|Exception
in thread "…")[\t ]+` is optional. When what follows it isn't a name ending the line or
  followed by `:`, the regex backtracks to no prefix, where only `Suppressed` (a name followed by
  `:`) can still match: `Suppressed: a b` is a summary of name `Suppressed` and message `a b`,
  while `Caused by: a b` is no summary at all.
- **The thread name crosses lines** (`"[^"]*"`), and a backslash escapes nothing. Inside the
  summary, `keyword` has `m`, so a `Caused by:` on a line inside a thread name is a keyword.
- **Inner `^` and `$` without `m`** hold only at the inner text's (the fragment's) start and end:
  `exceptions` needs `:` or the fragment's end after the name, the exceptions' `class-name` is
  the run of `[\w$]` that ends the text (`a.b.` has none), a source `keyword` is the whole source
  (`(Native Method )` has none).
- **`message` skips whitespace across lines** (`(:\s*)\S.*`): the first `:` decides; if only
  whitespace follows it, there is no message.
- **An empty source**: `(\()[^()]*(?=\))` matches `()` with an empty `source` token, as Prism
  makes it.
- **`more`'s keyword gives back its last word** (`\b[a-z]+(?: [a-z]+)*\b`): in `... 1 x y1`
  the keyword is `x` (`y1` fails the final `\b`), in `... 1 x1` there is none.
- **`class-name`/`function` in frames start anywhere in a run of `[\w$]`**: with `from` inside
  a run, the match starts at `from` (every start in the run reaches the same end).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                          | Caught by                                                                     |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `more`'s keyword doesn't give back its last word (backtracking)              | `more[0] > keyword[0]`                                                        |
| `class-loader`'s `(\s)` lookbehind may start at `from - 1` (lookbehind edge) | `stack-frame[0] > class-loader[0]`                                            |
| a backslash escapes a `"` in the thread name (escape rule)                   | after adding pieces with `\"`: `summary[0]`, random input (all three kinds)   |
| summary's `$` only before `\n` and `\r` (line terminators)                   | `summary[0]`, random input (all kinds)                                        |
| `[a-z]` folds case                                                           | `namespace` (both), `class-loader`, `module`                                  |
| the line table walk starts one line end late (long texts only)               | random input (both kinds), long random input, real files                      |
| the line table walk skips a line end that is the fragment's last character   | not caught: equivalent (no pattern matches at an empty line start at the end) |

The escape bug survived the first pieces; pieces with `\` and `\"` in thread names catch it.

## Speed and growth

Lines are walked by the text index's table of line ends (one step per line) in a long text, by
a scan in a short one. The two scans that cross lines start after their own opening character
and stop at the next one (`"` for a thread name, `(` or `)` for a frame's source), so the scans
of different candidates never overlap: linear without memos. `scripts/growth.ts` reported one
input, `at a(b)` repeated on one line (8.4x at 5 ms, noise): by hand it is linear (16k 9-14 ms,
64k 48-78 ms, 256k 231-299 ms, 1M 785-905 ms; the machine was loaded). Probed by hand, all
linear in ours and Prism alike (64k characters, ours / Prism): unclosed thread names per line
(2.2 / 0.6 ms), unclosed frames per line (2.4 / 0.8 ms), lines no pattern matches (`: \n`, 2.3 /
0.2 ms), a summary per line (`a\n`, 96 / 150 ms), whole traces (29 / 17 ms). On lines that match
nothing ours is slower than Prism's native regex scan (a few ms at 64k), on the corpus close to
it. Every one of these is in `test/parity/javastacktrace.test.ts` as a growth case.

Speed (check-language, 7 files, 13,886 characters: Prism's javastacktrace fixtures and the
`log` fixtures with traces): warm 1.4 ms ours, 0.8 ms Prism (1.71x); cold 11.9 ms ours, 9.1 ms
Prism.

## For a reviewer

- Real code is thin: there is no RosettaCode or GitHub source for this language, and this
  machine has no logs with Java traces. `test/corpus/javastacktrace.txt` lists Prism's `log`
  fixtures that contain traces (in the main checkout's `.corpus/`). Traces generated with a JDK
  21 (`printStackTrace` of nested causes, suppressed exceptions, `<init>`, lambdas, a quoted
  thread name, multi-line messages) were also identical to Prism's, with `\r\n`, U+2028 and
  U+00A0 variants, but are not committed.
