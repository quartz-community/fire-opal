# Cooklang

`src/languages/cooklang.ts`, from `prism-cooklang.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment` (greedy), `meta` (inside: `property`),
`cookware-group`, `ingredient-group`, `timer-group`, each group with its own inside grammars
(names, keywords, `{…}` groups with amounts, units, operators and punctuation). Only `comment` is
greedy and it is the first type, so a greedy match never swallows an earlier type's token: there
are no rematch cascades.

## Prism quirks reproduced

- **Comments**: `\[-[\s\S]*?-\]|--.*`. A block comment's `-]` must start two characters after
  its `[-` (`[-]` is no comment, `[--]` is one). If the first `[-` has no `-]` after it, no later
  one has, and the leftmost `--` wins (inside an unclosed `[--`, at its second character). `--`
  runs to the first line terminator (`\n`, `\r`, U+2028, U+2029).
- **Meta** (`>>.*:.*`): the whole line from the first `>>` that has a `:` after it on the same
  line; a line whose first `>>` has none has no meta. **Property**
  (`(>>\s*)[^\s:](?:[^:]*[^\s:])?`): after all the spaces (U+00A0 too) following `>>`, a
  character that is neither space nor `:`, then up to the next `:` (or the end, line terminators
  included) given back to the last character that is neither (trailing spaces are not part of
  the property).
- **Cookware and ingredients** (`#`/`@` then `[^{}@#]+\{[^}#@]*\}` or a one-word name): the
  multi-word form needs at least one character before the `{` (`#{1}` is nothing), and its
  block closes at the first `}` before any `#` or `@`; the block may hold `{` (`#a{{b}`). Neither
  run can give anything back usefully, so there is no backtracking. The one-word name is
  `(?!\s)[\d$+<=a-zA-Z\x80-￿]`: no `_`, no `.`, any non-space character from U+0080 on.
- **Amount groups**: `{…}` without inner braces (`[^{}]`, unlike cookware's quantity group,
  `[^{}@#]`). `amount` starts after a `{` or `|`; `unit` after a `%` to the next `}`;
  `unit-separator` `(?:%|(\*)%)` with lookbehind is, token for token, the first `%` (at `*%` the
  token is the `%`), so it is matched as `%`.
- **Timers** (`~(?!\s)[^@#~{}]*\{[^{}]*\}`): `~` before a space is none (`~ {1}`); the name stops
  at `@`, `#`, `~`, `{` or `}`. In the duration group, `unit` is
  `(%\s*)(?:h|hours|hrs|m|min|minutes)\b`: the whole word after `%` and its spaces must be one of
  the six, in lower case only (`%H`, `%hour`, `%min_` are none; `%` is then an `operator`).
- `^` has no `m` flag anywhere: the inner `(^#)`, `^@`, `(^~)`, `(^\{)` hold only at the start of
  the fragment they run on (so `cookware-keyword` finds the `#` left alone after `cookware`).

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`); every one was caught:

| Planted bug                                                                        | Failed tests |
| ---------------------------------------------------------------------------------- | ------------ |
| property: no giving back of trailing spaces (backtracking)                         | 4            |
| amount: lookbehind character `{`/`\|` accepted one before `from` (lookbehind edge) | 1            |
| one-word name: U+0080 and up accepted without `(?!\s)` (U+00A0, U+2028 …)          | 5            |
| `--` comment ends only at `\n` (line terminators)                                  | 4            |
| timer unit: `\s*` stops at U+00A0                                                  | 4            |
| timer unit compared case-insensitively (case folding)                              | 4            |
| one-word name: range from U+0081, not U+0080 (lower edge of `\x80-￿`; review)      | 5            |

The case-folding plant survived at first: no piece had an upper-case unit. The pieces now have
`%H`, `%Min`, `~{2%H}`, `~{5%MINUTES}`, `~{1% Hrs}`, `H`, `M`, and it is caught. The lookbehind
plant fails only the matcher's own test against its regex (which searches from every position):
in a tokenize the amount matcher runs first in its group, on the whole `{…}` from 0, so a start
one before `from` never arises in token streams.

A review planted the U+0081 bug and it survived: no piece held U+0080 (Prism makes `#\u0080` a
`cookware-group`, `#\u007f` plain text). The pieces now have `#\u0080`, `@\u0080`,
`~\u0080{1}`, `#a\u0080b`, `\u007f`, `#\u007f`, `@\u007f`, and it is caught (5 tests). The
review's adversarial run (~90k crafted inputs and 9k corpus mutations against `oracleTokens`)
found no token differences, and its growth timings (62 units, 4k-256k) found nothing
superlinear beyond what is described below.

## Growth

`scripts/check-language.ts` growth search: the first run (quiet machine) flagged 0 of 508
inputs. The final run, at a load average of ~30, flagged 9 of 511 at 8-16x on 5-12 ms timings
(`[-\nc\n-]`, `#large pot{}`, `~{% h}`, `~{abc%minutes}`, `#pot{2}#@salt`, `\t~eggs{2%hours}`,
`~{2%m}~[-`, `~ {1}#a_b`, `:@a{{1}[-\nc\n-]`; Prism grew 8-9x on three of them). By hand at
16k / 64k / 256k / 1M characters (ms): `[-\nc\n-]` 1.1 / 4.3 / 10.4 / 66.3, `#large pot{}`
1.4 / 10.0 / 51.9 / 203.4, `~{% h}` 4.2 / 19.5 / 124.3 / 541.1, `~{abc%minutes}`
2.4 / 12.7 / 60.6 / 238.0, `#pot{2}#@salt` 3.2 / 19.0 / 82.2 / 312.7, `\t~eggs{2%hours}`
1.4 / 12.5 / 45.8 / 174.9, `~{2%m}~[-` 1.8 / 13.8 / 68.6 / 326.8, against `#a ` (plain
one-word cookware) 2.3 / 20.4 / 106.1 / 408.8: linear from 64k on, timer noise below. Probed by hand
(16k → 64k characters, best of three, ms), mixing openers of the different kinds:

| Unit        | Ours        | Prism           |
| ----------- | ----------- | --------------- |
| `[-`        | 0.2 → 0.4   | 71.5 → 1,142.7  |
| `>>`        | 0.2 → 0.7   | 360.7 → 7,174.6 |
| `>>a`       | 0.1 → 0.5   | 121.1 → 2,695.4 |
| `>> a:[-`   | 0.6 → 5.1   | 17.3 → 296.7    |
| `[-#a{`     | 11.7 → 43.3 | 41.6 → 497.5    |
| `#a{1}[-`   | 11.9 → 56.7 | 56.0 → 309.0    |
| `~a{#a{@a{` | 12.9 → 33.7 | 17.6 → 47.5     |

Prism is quadratic on the unclosed block comment (its lazy scan from every `[-`) and on `>>`
without a `:` (`.*` to the line's end, then backing off, from every `>>`); ours looks up `-]` and
skips a whole line after its first `>>` fails. These four are in `test/parity/cooklang.test.ts`
as `growth()` cases. Inputs that make a token every few characters (`#a{`, `#a @b ~c{`, `#a{{`)
grow 5-7x per 4x from 64k to 1M characters, as `#a ` does (plain one-word cookware): that is the
engine's token list and garbage collection (a profile of `#a{` puts the matchers out of the top
ten), not a scan; Prism grows alike on them.

## Speed

From `scripts/check-language.ts` (131 files, 597,078 characters):
`coldMs ours 25.9 / prism 17.8`, `warmMs ours 3.8 / prism 3.8`, warm ratio 1.01 (quiet
machine); final run at load ~30: `coldMs ours 75.2 / prism 43.4`, `warmMs ours 9.6 / prism 8.6`,
warm ratio 1.13.

## For a reviewer

- No Cooklang files exist on this machine (`*.cook` under /nix/store, /usr/share, ~), and
  RosettaCode has no Cooklang: the corpus is the 126 GitHub files of `test/corpus/github.json`
  and Prism's 5 fixtures (`test/corpus/cooklang.txt` only says so).
- `unit-separator` is matched as the first `%` (see above): equivalent to Prism's regex with its
  lookbehind, and the matcher test compares it against that regex.
