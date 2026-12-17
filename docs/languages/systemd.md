# systemd

`src/languages/systemd.ts`, from `prism-systemd.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment`, `section` (inside: `punctuation`, `section-name`
alias `selector`), `key` (alias `attr-name`), `value` (alias `attr-value`, inside: `comment`,
`quoted`, `punctuation`, `boolean`) and `punctuation` (`=`). All but the two `punctuation`
patterns are greedy. The value's `comment` is the same object as the top-level one, in Prism and
here.

## Prism quirks reproduced

- **Only `^` with `m` marks a line**, and U+2028 and U+2029 end lines for it: a comment, section
  or key can start right after one. The section's closing lookahead `(?=[ \t]*$)` also accepts
  U+2028/U+2029 as the line end, while the section's body `[^\n\r\[\]]*` runs across them.
- **`key` is `^[^\s=]+(?=[ \t]*=)`**: no blanks before the name (`  k=v` has no key), U+00A0 ends
  the name but isn't a blank, so `k =v` has no key either.
- **`value` starts after `=[ \t]*` only where the next character isn't whitespace** (`= x`
  and `= \n` have none) and then needs a quoted string or a character other than `"`, `\r` and
  `\n`. The value can be empty: `=\x` matches the empty string after `=` (the loop's three
  alternatives all refuse a `\` that isn't followed by a line break).
- **A run of blanks inside a value is taken whole** and kept when a line break or the end
  follows: trailing blanks are part of the value (`=v  \n` has the value `v  `). Blanks followed by
  `"` need a whole quoted string (`"…"` followed by whitespace or the end), or the value ends
  before the blanks (`=a "b c"d` has the value `a`).
- **A quoted string's body is deterministic**: `\` always starts an escape (`\` + any character
  but `\r`, or `\r\n?`), so the closing quote can only be the first unescaped `"`; it must be
  followed by whitespace or the end (`(?!\S)`).
- **Line continuations backtrack**: `\\[\r\n]+(?:[#;].*[\r\n]+)*(?![#;])` takes every run of line
  breaks whole and every comment line after it. If it then stands before a `#`/`;` line it can't
  take (one that ends at U+2028, U+2029 or the end of the text), the regex gives back one line
  break from the _last_ run of two or more and ends there; with no such run the continuation
  fails and the value ends before the `\`. `continuation` reproduces this (planted bug 1 below).
- **Inside a value**, `quoted` has `(^|\s)` without `m` (only the value's start or after
  whitespace), `punctuation` is a `\` before any line terminator or the end, and `boolean` matches
  only when the whole value is one of `false no off on true yes` (lower case).
- **Section `punctuation`** is `^\[|\]$` without `m`: the first `[` and the last `]` of the
  fragment only.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp` and checked with `cmp`):

| Bug                                                                                | Caught by                                                      |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| continuation gives a line break back from the first long run instead of the last   | `value[0]`, random input (both kinds), long input              |
| `quoted`'s `(^\|\s)` lookbehind may start one before `from`                        | `value > quoted[0]`                                            |
| escape `\r\n` taken as `\r` only (escape rule)                                     | `value[0]`, random input (both kinds), long input              |
| the section's `$` accepts only `\r`/`\n`, not U+2028/U+2029 (line-terminator rule) | `section[0]`, random input (both kinds), long input            |
| `key`'s name stops at `[ \t\r\n]` instead of `\s` (U+00A0 class rule)              | `key[0]`, random input (both kinds), long input                |
| trailing blanks before a line break are left out of a value                        | `value[0]`, random input (both kinds), long input, real files  |
| `(?!\S)` after a closing quote checks blanks and `\r\n` only                       | `value[0]`, `value > quoted[0]`, random input, long input      |
| `boolean` ignores `from` (`^` without `m`)                                         | `value > boolean[0]`                                           |
| the comment-line chain's memo removed (`commentLines` walks every chain again)     | the growth cases in `systemd.test.ts` (ran >13 min, not ~10 s) |
| `quotedEnd` memoized under `systemd-value` (shares the value loop's memo)          | `memos on long texts` (2), random input, long input            |
| `commentLines` records a position's outcome before its own long-run upgrade        | `memos on long texts` (3), random input, long input            |

The two memo plants come from a review: before, the first survived (no input ran a quote's body
and a value's loop more than 128 steps over the same positions) and the second was caught only by
the long random input. `memos on long texts` in `systemd.test.ts` now has deterministic cases for
both, and the pieces include the long runs (`="` + 10 × `\\\n` + `=z` + 200 × `\\\n` + `"y`, and
`#=\\\n=\\\n#\n\n#`, where the value at `#=` is skipped and the next `=` walks the same chain).

**Equivalent, not caught:** `DIRECT_STEPS` set to 2 (scans use the memo almost at once). `scan`
only decides when a scan starts recording; every step function is pure and its result from a
position doesn't depend on where the scan started, and each memo name belongs to one step
function, so a recorded outcome is the one a direct run would reach. Only speed changes.

## Growth

The first growth search (before `commentLines` was memoized) found the continuation family,
quadratic in ours as in Prism: every `=` (in a value or inside a comment line) starts a value
whose continuation runs through all the comment lines after it to the end of the text. Each chain
of comment lines is now walked once (`commentLines` remembers every position's outcome; a failed
chain also remembers the last long run at or after each position, which the backtracking needs).
Ours / Prism, best of 3, ms:

| Unit               | 4k        | 16k        | 64k          |
| ------------------ | --------- | ---------- | ------------ |
| `=a \\\n#`         | 0.6 / 2.7 | 1.9 / 48.0 | 7.5 / 783.5  |
| `=a \\\n# c`       | 0.5 / 3.4 | 2.3 / 40.9 | 6.2 / 602.0  |
| `#=\\\n`           | 0.5 / 3.0 | 2.7 / 34.5 | 13.3 / 510.8 |
| `=a\\\n[s]\n`      | 1.9 / 5.4 | 2.7 / 55.0 | 19.8 / 749.8 |
| `= "\\\\" \\\n# "` | 0.2 / 1.2 | 0.9 / 16.6 | 4.5 / 266.9  |

These five are `growth` cases in `test/parity/systemd.test.ts`.

**Recorded, quadratic in both (Prism's rematch cascade):** a value whose continuation swallows a
comment line and runs on into the next key line, repeated, e.g. `=a \\\r\n# c\r\nb= yes\n[]` and
`=a \\\n\n# c\nb\n[]`. Each value swallows the comment (and key) tokens before it, so the earlier
greedy types are tried again over the swallowed range, and the tokenizer walks its node list from
each rematch to the next already-matched token: the time goes to `matchGrammar` itself (the
engine's port of Prism's loop), not to a matcher. Ours / Prism, ms:

| Unit                         | 4k         | 16k         | 64k           |
| ---------------------------- | ---------- | ----------- | ------------- |
| `=a \\\r\n# c\r\nb= yes\n[]` | 10.4 / 4.0 | 21.4 / 11.2 | 202.3 / 245.5 |
| `=a \\\n\n# c\nb\n[]`        | 3.8 / 3.2  | 25.5 / 19.0 | 245.1 / 333.2 |
| `=a \\\n# c\nb= "x"\n[]`     | 5.7 / 4.2  | 24.0 / 14.7 | 186.5 / 216.2 |
| `= "a" \\\n\n# c\nb\n[]`     | 3.5 / 3.4  | 22.6 / 10.5 | 151.0 / 207.8 |

A review measured the first at 32k / 128k / 256k: 174 / 115, 848 / 1210 and 6439 / 8371 ms
(ours / Prism, machine under load), the same growth as Prism's. The last two rows (a quoted
string in the value, before the continuation or on the next key line) are the same mechanism.

Other units probed by hand at 4k / 16k / 64k (strings followed by continuations and comment
openers, unclosed quotes, `\r` escapes, U+2028 line starts before comments, continuations into
sections and quotes) grow linearly for ours. Some are 3x to 5x slower than Prism in absolute
terms though linear (`[a\n=b \\\n#`: 11.9 ms against 2.4 ms at 64k, `\n=x \\\n# "\n`: 12.3 ms
against 2.5 ms): one 64k-character value with thousands of comment tokens inside, where the
memo of the value's loop records every step.

`check-language`'s growth searches flagged only small, noisy ratios after the fix: `\u2028# c`-like
units once (8.3x at 11 ms; measured again 1.5 / 2.3 / 8.4 / 40 ms at 4k / 16k / 64k / 256k, Prism
1.0 / 1.8 at 4k / 16k) and `\n=no` in the final run (8.0x at 7 ms; measured again 8.1 / 5.3 / 25.1
/ 109.0 ms at 4k / 16k / 64k / 256k, Prism 3.1 / 8.4 at 4k / 16k). Both are linear; the latter is
one value token per line, each tokenized with the value's inside grammar, about 3x Prism's time
per token.

## Speed

From `check-language` (288 corpus files, 301,467 characters):
`{"coldMs":{"ours":40.2,"prism":18.3},"warmMs":{"ours":6.4,"prism":4.8},"warmRatio":1.33}`.
Before `scan` (direct steps first, `memoized` only for long scans, steps that take a run of
plain characters at once) the warm ratio was 2.31: a closure and a memo handle per matcher call.

## For a reviewer

- `commentLines` writes to the memo map directly instead of through `memoized`: its outcome is
  not the same for every position on a path (a failure's "last long run at or after here"
  changes along it), so it fills the outcomes backwards along the path.
- `value`'s loop memo (`systemd-value`) matters only when a value search starts inside a comment
  token again and again (the match is then discarded and the search restarts after the token):
  `value` is the last greedy type, so no rematch retries it.
- The corpus: no RosettaCode task has systemd. 100 GitHub files (mostly `.service` files from
  small projects: few continuations, few quotes), Prism's 5 fixtures, and 183 local files: every
  third unit/config file of systemd 256.10's `example/` tree (units, `.network`, `.link`,
  `.conf` files with long comment blocks) and 90 distinct NixOS-generated units (long
  `ExecStart`, `Environment="…"` with quotes). Line continuations are rare in all of them; the
  fuzz pieces cover them.
