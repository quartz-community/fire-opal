# GAP

`src/languages/gap.ts`, from prism-gap.js (no other component changes it; nothing after-tokenize).
Token types in Prism's order: `shell`, `comment`, `string`, `keyword`, `boolean`, `function`,
`number`, `continuation`, `operator`, `punctuation`.

## Prism's behaviour reproduced

- **The grammar is inside itself.** A shell session's `gap>` input (`shell > gap`) is GAP again,
  shell included (`gap>gap> 1;` nests one level per prompt). Our grammar object refers to itself
  the same way (`shellInputPattern.inside = gap`); the suite treats it as another language and
  stops there.
- **A shell token** runs from a `gap>` at a line start (`^` with the `m` flag: after `\n`, `\r`,
  U+2028 or U+2029) up to the next such prompt or the end of the text. Inside it, only the input
  line after the prompt and its `>` continuation lines are tokenized; the output lines are plain
  text. Continuation lines follow `\r\n`, a `\r` not followed by `\n`, or `\n`, but not U+2028
  or U+2029 (which end the `.+` but aren't in the line-break alternation); `\r\nX` ends the input
  (the `\r(?!\n)` alternative doesn't take the `\r`).
- **`gap>` followed directly by a line break** has no `gap` token (`.+` needs a character): only
  the prompt is punctuation.
- **Strings**: a lookbehind `(^|[^\\'"])`, so a quote right after a backslash or another quote
  never starts one (`''''`, `x\"a"`). A character literal `'…'` holds 1 to 10 units (a character
  or an escape); 11 is no match. `\` before a line terminator (including U+2028, which `.` doesn't
  match) is no escape, while U+2028 itself is allowed in the body. A `"…"` string must not be
  followed by `"` (`"x""` is no string at its first quote); then `"""…"""` (lazy, across lines) is
  tried, so `""""` is no string but `"""""""` is one. Inside strings, `>` after a line break is
  `continuation` (only reachable in `"""` strings, as the others can't cross lines).
- **Numbers**: lookbehind `(^|[^\w.]|\.\.)` and lookahead `(?=$|[^\w.]|\.\.)` (both at the
  fragment's edges: the pattern isn't greedy). `1..2` is `1`, `..`, `2` (the optional fraction
  is given back so that `..` follows); `1.e2`, `1_`, `1_a` are numbers, `1_ab` and `1_A` are not
  (the suffix `[a-z]` has no `i` flag). Giving back digits never helps (a digit next fails every
  later part), so digit runs are taken whole; only the fraction, exponent and suffix are
  backtracked over, in the regex's order.
- **`function`** has the `i` flag without `u`: `[a-z_]` folds ASCII only (`ſ(` and `K(` are not
  functions; they aren't `\w` either). A word starting with a digit (`1f(`) has no `\b` before its
  letter.

## Planted bugs (all caught)

| Bug                                                             | Caught by                                           |
| --------------------------------------------------------------- | --------------------------------------------------- |
| number: never give back the fraction (`1..2` as `1.` + `.2`)    | `number[0]`, random, long, whitespace, real files   |
| string: lookbehind may start one before `from`                  | `string[0]`                                         |
| char literal: `\` + U+2028 accepted as an escape                | `string[0]`, random, long, whitespace               |
| shell: prompt at a line start only after `\n`/`\r` (not U+2028) | `shell[0]`, random, long, whitespace                |
| function: `[a-z_]` without the `i` flag (no upper case)         | `function[0]`, random, long, whitespace, real files |
| continuation: lookbehind character before `from`                | `continuation[0]`, `string > continuation[0]`       |
| shell input: `\r\n>` read as `\r` + `\n>`                       | `shell > gap[0]`, random, long, whitespace          |
| char literal: `\` + U+2029 accepted as an escape (review)       | `string[0]`, random, long, whitespace               |
| `"…"` string: `\` + U+2029 accepted as an escape (review)       | `string[0]`, random, long, whitespace               |

The two U+2029 plants came from a review: the first survived the suite (the pieces had U+2028
but no U+2029, and the other-whitespace mutation rarely puts U+2029 right after a backslash inside
`'…'`), the second was caught only by that mutation. The pieces now have U+2029 alone, after `\`
in `'…'` and `"…"`, inside both, and before `gap>` (also inside a string).

A further plant, `ſ` (U+017F) accepted as a function's first letter, survived even with pieces
for it: it is equivalent, since the matcher only looks at runs of `\w` characters and `ſ` isn't
one.

## Growth

`scripts/growth.ts` reported a dozen inputs between 8x and 13x at 4k → 16k characters, all at
5–7 ms, i.e. timer and garbage-collector noise. Measured again at 250k and 1M characters they are
linear (`^` 61 → 260 ms, `<="` 58 → 254 ms, `efor'a'` 42 → 176 ms, `x_y1 \n(*.` 31 → 155 ms).
A review run of the growth gate flagged two more the same way, `        "x""#'\n` (9.6x) and
`1..2^` (8.4x), at a few milliseconds; at 1M characters they take 135 ms and 326 ms, growing
2.9x to 5x per 4x of text, so linear. The gate run after the review's fixes flagged
`gap> 1+1;` (14.9x, 14 ms); repeated it is one shell token whose input is the rest of the line, and
it is linear too: 64k 20 ms, 256k 102 ms, 1M 361 ms (Prism 9 ms and 48 ms at 64k and 256k).

Rematch cascades probed by hand at 4k/16k/64k (triple quotes with single quotes, string openers
with comment openers, unclosed `"""` before prompts, prompts with `"""` and `#`, `"a""`): all
linear, in ours and in Prism (e.g. `\ngap> "\\` 64k: ours 27 ms, Prism 19 ms; `"""\ngap> x` 64k:
ours 14 ms, Prism 11 ms). No input was found where Prism is superlinear.

Scans that would repeat: the prompts at line starts are listed once per long text (memo
`gap-prompts`, looked up by binary search), so `xgap>` repeated doesn't rescan for every shell
search; the body of a `"` string is memoized per position (`gap-dq`). `test/parity/gap.test.ts`
has growth cases for both and for unclosed `"""`.

### Nested prompts (quadratic, as in Prism; Prism throws first)

A shell's input is GAP again, so `gap>` repeated on one line nests one level per prompt, each
level a new text a prompt shorter. Every level scans its own text (the shell's search, the
`.+` of its input, the comment and string searches), so the time is quadratic in the nesting,
as in Prism, which also recurses per level and runs out of stack between 1,000 and 1,500 levels
(Node's default stack). Ours: 1,000 levels 44 ms, 4,000 levels 0.4 s, 16,000 levels 5.3 s, with
no stack overflow (the engine's work list). The first version memoized the walk to the next
prompt per position: a map per level, memory quadratic in the nesting, and it ran out of heap at
16,000 levels (64k characters); the prompt list fixed that (heap stays at ~60–80 MB there, also
with an unclosed 20k-character string, comment or 2,000 continuation lines after the prompts).
`GAP: deeply nested prompts` checks Prism's tokens at 500 levels and no overflow at 5,000. The
growth search builds such nests from a bare `gap>` piece (it reported `gap>` and `gap>gap>`
at 16x with "Prism throws"), so the pieces that end in a prompt end with a line break, as C's
directive pieces do.

A few inputs are linear but slower than Prism's single regex scan in absolute terms (one greedy
search over a long line: `"\\` repeated, 64k: ours 3.7 ms, Prism 0.6 ms; `#gap>` 2.2 ms vs
0.1 ms). They don't show on real code.

## Speed

From `scripts/check-language.ts gap` (174 files, 77,779 characters):
`{"language":"gap","files":174,"chars":77779,"coldMs":{"ours":42.8,"prism":21.9},"warmMs":{"ours":6.9,"prism":4.4},"warmRatio":1.57}`.
Earlier runs gave warm ratios of 1.18 and 1.16 (the machine was busy; the corpus is small, so
these are a few milliseconds).

## Corpus

No GAP files on this machine (searched `/nix/store`, `/usr/share` and `~` for `.g`, `.gap`,
`.gd`, `.gi`, `.tst`: only GDScript `.gd` files), and `test/corpus/github.json` has no GAP
entries, so the real code is RosettaCode's 166 solutions and Prism's 8 fixtures.
`test/corpus/gap.txt` records this.

## For a reviewer

- The shell session form (`gap>` transcripts) is rare in RosettaCode's files; random input
  covers it (the pieces have prompts with `\n`, `\r\n`, `\r`, U+2028 and nested prompts).
