# armasm

`src/languages/armasm.ts`: prism-armasm.js as Obsidian loads it (alias `arm-asm`). No hook, no
other component modifies it, nothing inside is another language. No shared file changed (apart
from the generated `registry.ts`).

## Prism quirks reproduced

- `comment` (`;.*`, greedy): to the line terminator (U+2028 and U+2029 end it too).
- `string` (`"(?:[^"\r\n]|"")*"`, greedy): doubled quotes inside; no backslash escapes. Without a
  closing quote before `\r`/`\n` (U+2028 does not end it), the regex gives the **last doubled
  quote** back and closes on its first half: `"a""b` is the string `"a"`, `"""` is `""`.
- string `variable` (`((?:^|[^$])(?:\${2})*)\$\w+`, lookbehind): a run of `$` of odd length is
  a variable (its last `$` and the word), an even run is none (`"$$a"` has no variable). Not
  greedy, so after a match Prism tries again on the rest, where `^` is that fragment's start:
  `"$a$b"` has two variables.
- `char` (`'(?:[^'\r\n]{0,4}|'')'`, greedy): up to four characters; the `''` branch is
  unreachable (`''''` is `''` twice, the first branch matches the empty char first).
- `version-symbol` (`\|[\w@]+\|`, greedy).
- `boolean`, `directive`: case-sensitive, `\b` on both sides, in the regex's order (`CODE16` is
  `CODE16`, not `CODE`).
- `instruction` (`((?:^|(?:^|[^\\])(?:\r\n?|\n))[ \t]*(?:LABEL[ \t]+)?)\b[A-Z.]+\b`, no `m`):
  only at the start of a fragment or after a line break (`\r\n`, `\r`, `\n`; not U+2028) that
  isn't after a backslash. `\` `\r\n` still has one: the lookbehind can start at the `\r` and take
  the `\n`. A label is a word with a lower-case letter, or digits, then spaces or tabs; an
  all-caps first word is the instruction itself. `[A-Z.]+` gives back characters until a `\b`
  follows: `A.b` is `A`, `B.EQ` whole, `MOVs` none. Not greedy: after `MOV` the rest of the line
  is a new fragment whose `^` is its start, so every following all-caps word on the line is an
  instruction too (`LSL` in `ADD r0, r1, r2, LSL #2` is not, because the `,` before it is no
  label or space).
- `number` (`i` flag, ASCII folding only): `2_101` (base n), `1.5e-3`, `.5` only after a
  non-word character (`\B`), `0x1F`/`0X1f`, `0f_…`/`0d_…`, `&FF`. Every branch ends with `\b`, so
  `1.5x` backs off to `1`, `1e5x` to `1`, `0xg` is no number, `&1a` is.
- `register`: only `r0`–`r9` and `lr` (`r10`, `pc`, `sp` are not).
- `operator`: `:[A-Z]+:` (`:AND:`, `:DEF:`); `<>` `<<` before `<=`.

## Planted bugs

Each planted alone (the module saved with `cp` and restored from the copy), against
`test/parity/armasm.test.ts`:

| Plant                                                                          | Caught by                                  |
| ------------------------------------------------------------------------------ | ------------------------------------------ |
| number: no retry without the fraction when it fails its `\b` (backtracking)    | `number[0]`, random/long/other-whitespace  |
| instruction: lookbehind allowed to start at `from - 1` (lookbehind edge)       | `instruction[0]`                           |
| instruction: a backslash before the line break ignored (escape rule)           | `instruction[0]`, random, long, real files |
| string: U+2028 ends a string (line-terminator rule)                            | `string[0]`, random/long/other-whitespace  |
| number: hex digits without `A-F` (case folding)                                | `number[0]`, random, long, real files      |
| string: unclosed string without the last-doubled-quote fallback (backtracking) | `string[0]`, random, long                  |
| string variable: lookbehind start at `r` instead of `r - 1` (lookbehind edge)  | `string[0] > variable[0]`                  |
| string variable: token from the run's first `$` instead of its last            | `string[0] > variable[0]`, random, long    |
| instruction: digit label `\d+` also takes `_` (`1_2 MOV`)                      | `instruction[0]`, random, long             |

The digit-label plant survived a first review (no piece put `_` after a label's digits before
blanks and an upper-case word); the pieces `\n1_2 MOV`, `\n1_ B`, `1_ B` and `\n12é ADD` were
added for it.

One plant survives and is equivalent: the char and string `firstMatching` calls sharing one memo
name. The memo is keyed by needle position, and a `'` and a `"` never sit at the same position,
so no entry of one can be read by the other.

## Growth

`scripts/growth.ts armasm` (600 inputs) reports four, all Prism's own rematch cascade on `'"'`
(`'"'`, `'"'"`, `<>'"'`, `0X1f1_ B'"'`); the hand probes (string, char, version-symbol and
comment openers mixed, unclosed constructs, at 4k and 16k) found more of the same kind and
nothing else:

| Unit repeated | Ours 4k → 16k          | Prism 4k → 16k          |
| ------------- | ---------------------- | ----------------------- |
| `"'`          | 115 ms → 3939 ms (34x) | 335 ms → 17073 ms (51x) |
| `'"`          | 126 ms → 3472 ms (28x) | 293 ms → 16923 ms (58x) |
| `'"\|`        | 66 ms → 1911 ms (29x)  | 163 ms → 7535 ms (46x)  |
| `"""'`        | 728 ms (19.9x)         | 4607 ms (38.5x)         |
| `'''"`        | 18.4x                  | 57.6x                   |
| `"'\|`        | 1645 ms (24.4x)        | 8141 ms (54.2x)         |
| `\|"'`        | 27.8x                  | 53.6x                   |
| `"\|'`        | 1912 ms (26.6x)        | 13849 ms (86.6x)        |
| `'\|"\|`      | 18.0x                  | 44.3x                   |

(the second review's rows are its 16k times and 4k → 16k ratios; the final growth.ts run:
`'"'` ours 29.7x / 5150 ms, Prism 45.3x / 24705 ms; `'"'"` ours 28.9x, Prism 49.8x. Earlier:
`'"'` ours 30.2x / 5041 ms, Prism 50.3x / 24071 ms; `/'"'` ours 22.3x, Prism 51.1x; before that:
`'"'` ours 24.3x / 3580 ms, Prism 83.6x / 31865 ms; `/'"'` ours 21.8x, Prism
40.3x.) On one line, a char (`'"'`) starts before a string (`"''"`) and ends inside it: Prism's
greedy match swallows the string, and the rematch of the rest finds a string that ends inside
the next char, and so on to the end of the line; the outer pass then does the same again from
the next quote. The profile is in the engine's `matchGrammar` (Prism's algorithm step for step),
not in the matchers. Ours stays 3-7x faster than Prism; it is quadratic because Prism is.
`test/parity/armasm.test.ts` checks the tokens on all of these, `'"'` and `/'"'` included
(`CASCADES`, repeated up to 300 times).

Linear here (in `growth("armasm", …)`): failed char, string and version-symbol starts (a memo
of the next start that matches, so rematches skip them), doubled-quote string scans (memoized),
labels without an instruction.

The second check-language run also flagged `&g|x` (ours 13.7x, 9 ms) and `'ab'<` (10.5x,
6 ms): timer noise at a few milliseconds. Measured again at 64k → 256k characters, best of
seven: `&g|x` ours 8.4 → 43.6 ms (5.2x) and 11.1 → 44.4 ms (4.0x); `'ab'<` ours 12.4 → 59.6 ms
(4.8x), Prism 3.1 → 23.5 ms (7.5x). Linear, and in `growth("armasm", …)` too. Ours is 3-4x
slower than Prism on these two (one short token per few characters: the engine's per-token
cost, not a scan).

The final check-language run also flagged `||` (ours 9.9x, 8 ms). Measured again, best of five:
`||` ours 16.6 → 89.0 → 433 → 2041 ms at 64k → 256k → 1M → 4M characters (4.9x and 4.7x per
step above 256k), Prism 10.7 → 51.3 → 178 → 879 ms; `|` ours 10.6 → 87.4 → 478 → 2020 ms,
Prism 6.9 → 44.4 → 164 → 861 ms. Linear (both a little above 4x at these sizes, from memory
and GC). Ours is about 2.3x slower than Prism on runs of bars.

## Speed

`scripts/check-language.ts armasm` (final run): `{"language":"armasm","files":324,
"chars":2227356,"coldMs":{"ours":164.7,"prism":104.1},"warmMs":{"ours":102.6,"prism":64.5},
"warmRatio":1.59}` (earlier runs: 1.65, 1.78, 1.68). Within 2x, but not by much: every matcher but the greedy four is a
per-character loop on the fragment.

## For a reviewer

- `test/corpus/github.json` has no armasm files; the corpus is RosettaCode's 299 ARM Assembly
  solutions (GNU `as` syntax mostly, not armasm's `AREA`/`PROC`), Prism's fixtures and 14 local
  files (libpng's NEON filters, Go's ARM `.s` files: Plan 9 syntax). Real armasm-dialect code
  (`AREA`, `DCB`, `|.text|`) comes mostly from the pieces.
