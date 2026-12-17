# PSL

`src/languages/psl.ts`, from `prism-psl.js` (PATROL Script Language; no other component changes
it, no hook). Token types in Obsidian's order: `comment`, `string` (with `symbol` inside),
`heredoc-string` (alias `string`), `keyword`, `constant`, `boolean`, `variable`, `builtin`
(alias `builtin-function`), `foreach-variable`, `function`, `number`, `operator`,
`punctuation`. Greedy: `comment`, `string`, `heredoc-string`, `foreach-variable`.

## Prism quirks reproduced

- **Strings may span lines** (`[^\\"]` takes line breaks), but a backslash before a line
  terminator (`\\.`: `.` excludes `\n`, `\r`, U+2028, U+2029) or at the end of the text stops
  the string there: no closing quote is found and nothing is matched from that quote. The loop
  can't give back to a `"` (the only `"` it takes is escaped), so every quote it passed starts a
  string that stops at the same place: the search continues after it.
- **`symbol`** inside strings: `\` + one of `n t r b`, an upper-case ASCII letter, `"` or `\`
  (case-sensitive: `\a` is no symbol, `\A` is).
- **Heredocs** (`<<<TAG` + CR or LF, lazily up to a line starting with `TAG` and a `\b`): the tag
  takes its whole `\w` run; a CR LF is two lines (the second empty); a U+2028 or U+2029 ends `.*`
  without a `[\r\n]` after it, so no heredoc passes one. `<<<<EOF` starts at the second `<`. The
  closing tag needs no line break after it (`EOF;` closes).
- **Word lists are case-sensitive** (no `i`): `True`, `TRUE`, `true` are booleans, `tRUE` is not.
  Every listed word is all `\w`, so a match is a whole `\w` run (`event_trigger2` is one builtin,
  `log10` one, `foreachx` none).
- **`foreach-variable`**: `\bforeach` needs no `\b` after it, but `\s+` must follow; then up to
  two parts (a whole word, or a closed string, each followed by spaces) and a name followed by
  `\s*(`. `{0,2}` tries two parts, then one, then none; only one of these can ever be followed by
  a call (a part ends in spaces followed by a word or quote, never `(`), so the order never
  decides. A digit-led word counts as a part (`foreach 1 f(`) but not as the name.
- **`function`** has `i`: `[_a-z]` takes ASCII capitals too (ASCII-only folding without `u`); the
  name is the whole `\w` run, must not start with a digit, and the lookahead stops at the
  fragment's end (a string or comment token between the name and `(` hides the call).
- **`number`**: `0x` (or `0X`) + hex digits needs a `\b` after; a failed hex start can't be a
  decimal either (`0` is followed by `x`). `1.5a` backs off to `1` (the `\b` holds between `1`
  and `.`); `12a` is no number.
- **`operator`**: `--`, `++`, `&&=`, `||=`, `<<=`, `>>=`, then `=~`/`!~` before `==`/`!=`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                  | Caught by                                                                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `number`: `1.5a` doesn't back off to `1` (backtracking)              | `number[0]`, random input (all three kinds), real files                                                            |
| `foreach-variable`: no `\b` before `foreach` (lookbehind edge)       | `foreach-variable[0]`, random input (all three kinds)                                                              |
| `string`: a backslash escapes a line break (escape rule)             | `string[0]`, random input (all three kinds)                                                                        |
| `function`: first letter lower case only (case folding)              | `function[0]`, random input (all three kinds), real files                                                          |
| `heredoc-string`: U+2028 ends a line (line-terminator rule)          | `heredoc-string[0]`, random input (all three kinds)                                                                |
| `foreach-variable`: `\s*` instead of `\s+` after a part              | `foreach-variable[0]`, random input (all three kinds)                                                              |
| `foreach-variable`: one part tried before two (backtracking order)   | survives: equivalent (see `foreach-variable` above)                                                                |
| `number`: a failed hex start doesn't fall back to the decimal branch | survives: equivalent (`0` followed by `x` is never a decimal)                                                      |
| word-list tables: a run matching a word without its last letter      | first only real files; after adding long token-free pieces (`"zz ".repeat(90)`, …), random input (all three kinds) |
| word-list lookup: a word starting at the fragment's end accepted     | survives: equivalent (see below)                                                                                   |
| word-list lookup: no check for a `\w` run crossing a fragment edge   | survives: equivalent (see below)                                                                                   |
| `foreach-variable`: a string part over ~300 characters refused       | survived (review); caught after adding long string parts (see below)                                               |
| word-list index path: `from` not moved past a run already started    | survives: equivalent (see below)                                                                                   |

The two word-list plants that survive are guards that can't trigger: a fragment of these passes
ends at a token from an earlier pattern (comment, string, heredoc: non-word edges or a `\b`) or of
the list itself (whose words aren't in the others), and a `foreach-variable` can't start on a
word another list already took (a greedy match starting inside a token is dropped). They are kept
so that the lookup stays right if that ever changes.

A review planted a limit on `foreach-variable`'s string parts (`if (e > p + 300) e = -1` after
`stringBody`): every string part in the pieces was a few characters long, so `stringBody`'s memo
path (after 64 steps) never ran for a part. The `FOREACH` pieces now include parts of 320
characters (escaped quotes in one), first and second, after `x ` (with `foreach` at the very start of the text, Prism finds no `foreach-variable`
across a string part: `foreach "b" f(` gives a `function`); the plant then fails the random-input runs. In the
word-list index path (texts of 256+ characters), `from` is moved past a `\w` run it starts inside;
removing that survives because the engine calls every non-greedy matcher with `from = 0`
(`core/tokenize.ts`, `pattern.match(str, 0)`), and the per-matcher tests (which use other `from`s)
use texts under 256 characters, which take the scan. It is kept so that the matcher stays right
for any `from`. Re-planted after rewriting `function` to
search by `(`: upper-case first letters refused is still caught (`function[0]`, random input,
real files).

## Growth

`check-language`'s growth search, final run: 0 of 592 inputs grow faster than 8x. Earlier runs
flagged `foreach x(` once (ours 9.7x at 9 ms, Prism 4.8x; measured again, tsx, best of 3, ms at
16k / 64k / 256k characters: 9.0 / 8.1 / 37.7) and `#\r` once (13.2x at 21 ms; again 7.9 / 47.4
/ 179.7, Prism 3.8 / 16.3 at 16k / 64k): linear, timer noise under load (load average 12 to 18).
Repeated comments are engine-bound: `#\n` at 64k characters in the built package is 15.8 ms,
Python's 12.0, Ruby's 15.1.

Every long scan is memoized or by lookup: a string's body (`psl-string`, from any position, shared
by `string` and `foreach-variable`'s string parts), a heredoc's lines per tag
(`psl-heredoc\0<tag>`), comments' ends by `nextLineEnd`; the greedy patterns find their start
characters with `nextOccurrence` and remember their last search's run (`greedySearch`, as in
php.ts).

Rematch cascades and unclosed constructs probed by hand (ms, best of 3, tsx). Prism is quadratic
on these; ours is linear. They are the growth cases in `test/parity/psl.test.ts`:

| Unit       | Ours 4k / 16k / 64k     | Prism 4k / 16k / 64k     |
| ---------- | ----------------------- | ------------------------ |
| `"\`       | 0.3 / 1.7 / 4.5         | 10.4 / 100.3 / 1,619.8   |
| `<<<A\n`   | 5.5 / 18.0 / 68.0       | 6.1 / 64.9 / 962.5       |
| `"<<<A\n`  | 13.1 / 51.2 (16k / 64k) | 41.4 / 688.1 (16k / 64k) |
| `#<<<A\n`  | 12.0 / 54.6 (16k / 64k) | 43.2 / 852.0 (16k / 64k) |
| `<<<A\n"#` | 13.4 / 45.6 (16k / 64k) | 32.8 / 554.1 (16k / 64k) |

Other units probed, linear in both: `"#\n`, `#"\n"`, `"x\\\n"#\n`, `<<<A\nx\n`, `<<<A\n<<<B\n`,
`<<<A\r\n"`, `<<<A\n` + U+2028, `foreach "#\n`, `foreach "\\\n`, `foreach a "\\\nx(`,
`foreach #\nx(`, `foreach #x(\n"`, `foreach a b("`, `foreach a b c(`, `foreach `, `1.5a`. At 256k
characters ours: `"#\n` 195 ms, `#"\n"` 206 ms, `"<<<A\n` 238 ms, `#<<<A\n` 265 ms.

## Speed

The five word lists (keyword, constant, boolean, variable, builtin; up to 40 builtins per first
letter) dominated: each scanned every fragment, and the corpus's 188 KB public-suffix list has
almost no tokens. Built package, `scripts/bench.ts`, warm ms (ours / Prism):

| Word lists matched by                                                 | Ours    | Prism   |
| --------------------------------------------------------------------- | ------- | ------- |
| `core/match.ts`'s `words`                                             | 37 – 40 | 18 – 21 |
| a local `words` keyed by first character and length (whole `\w` runs) | 30.5    | 18.8    |
| one pass over the whole text for all five lists, then lookups         | 15 – 16 | 15 – 16 |

The last one (`wordList`): in a text of 256+ characters, the starts of each list's words in the
whole text (one pass, kept per tokenize under the text's memo), searched by binary search from
the fragment's position (`located`); a fragment whose edge cuts a `\w` run falls back to the
scan. `function` searches by `(` (one name at most before each), `operator` by a table of start
characters.

Final `check-language`: cold ours 44.1 ms / Prism 32.8 ms, warm 15.6 / 8.7 ms (ratio 1.8; 51
files, 240,187 characters; ratio 1.46 in the run before the review, under varying load). Earlier runs before the lookup: ratios 1.97, 2.11, 2.27.

## For a reviewer

- **The corpus is thin and mostly not PATROL**: RosettaCode has no PSL, this machine has no `.psl`
  files, and the 39 GitHub files found by extension are other `.psl` formats (a public-suffix
  list, BLAT alignments from bioperl, Property Specification Language from hdl-benchmarks,
  ParaSail examples). Parity on them still tests every matcher, but real PATROL scripts are only
  in Prism's 12 fixtures. `test/corpus/psl.txt` is empty (comments only).
- `words`/`wordList` are local (specialized for all-`\w` word lists, with the shared per-text
  table), not `core/match.ts`'s; `greedySearch` is a copy of php.ts's (not exported there). No
  shared file was changed (besides the generated `registry.ts`).
- `wordList` relies on fragments never cutting a `\w` run (argued above) only for speed: it
  checks both edges and scans the fragment where one is cut.
