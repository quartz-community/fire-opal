# INI

`src/languages/ini.ts`, from `prism-ini.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `section` (inside: `section-name` alias `selector`,
`punctuation`), `key` (alias `attr-name`), `value` (alias `attr-value`, inside: `inner-value`),
`punctuation`. No pattern is greedy, so there are no rematches.

## Prism quirks reproduced

- **Blanks are `[ \f\t\v]`, not `\s`.** U+00A0, U+3000 and U+FEFF are ordinary characters:
  `k =v` has the key `k ` and `[a b]` one name.
- **`[\n\r]` is the only line break inside a token, but `^` (m flag) holds after U+2028 and
  U+2029.** A comment, section, key or value runs across U+2028; a comment or section can still
  start right after one (`a # c` has a comment, `a [s]` a section).
- **Each blank run is taken whole.** In `(^[ \f\t\v]*)X` and `(=[ \f\t\v]*)X` no class X accepts
  a blank, so giving blanks back never helps; in `X+(?:[ \f\t\v]+X+)*` the match ends at the last
  word before the first character that is neither (trailing blanks before `=`, `]` or the line
  end are left out).
- **`key` stops at the first `=`** (`a b = c = d`: key `a b`, value `c = d`; the second `=` is in
  the value). A line whose first non-blank is `=` has no key from that line start, but a line
  start after a U+2028 later in the line can still have one.
- **`value` needs no line start** (`[a=b]` has no value: the section came first; `#k=v` is a
  comment) and its first character may be `=` (`= =x`: value `=x`).
- **`section-name` and `inner-value` have `^` without `m`**: they match only at the start of
  the token's text (`from` 0). `section-name` treats `\n`/`\r` as name characters (they can't
  occur in a section token, but the regex has them). `inner-value` (`^("|').+(?=\1$)`) needs the
  same quote at both ends, at least one character between, and no line terminator in between
  (U+2028 included, `.` excludes it): `="a b"` has no inner value, `='a'b'` has `a'b`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught by the pattern-level and
token-level tests:

| Bug                                                                     | Caught by                                                |
| ----------------------------------------------------------------------- | -------------------------------------------------------- |
| `key` keeps trailing blanks before `=` (backtracking of the word chain) | `key[0]`, random input, real files                       |
| the `^[ \f\t\v]*` lookbehind walks back past `from`                     | `comment[0]`, `section[0]`                               |
| `[^\n\r]*` stops at U+2028 (line-terminator rule)                       | `comment[0]`, random input (both kinds), long input      |
| U+00A0 counted as a blank (character class rule)                        | every top-level matcher and `section-name`, random input |
| `inner-value`'s `.+` lets U+2028 through                                | `value > inner-value[0]`, random input                   |
| `key` gives up after a line whose first non-blank is `=`                | `key[0]`, random input, real files                       |
| `section-name` ignores `from` (`^` without `m`)                         | `section > section-name[0]`                              |
| `section` leaves its closing `]` out                                    | `section[0]`, random input, real files                   |

## Growth

`check-language`'s growth search: 0 of 519 inputs grow faster than 8x. Repeat units probed by
hand at 4k / 16k / 64k characters (best of 3, ms), no unit superlinear for ours:

| Unit    | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------- | ------------------- | -------------- |
| ` a`    | 0.02 / 0.07 / 0.26  | 11.3 / 181.9   |
| `a `    | 0.02 / 0.07 / 0.26  | 11.2 / 179.4   |
| ` `     | 0.03 / 0.11 / 0.43  | 22.3 / 366.8   |
| `[a\n`  | 0.80 / 1.85 / 15.75 | 1.77 / 2.18    |
| `==\n`  | 0.40 / 1.71 / 14.62 | 0.30 / 1.39    |
| `a b=`  | 0.30 / 1.27 / 9.84  | 0.29 / 1.24    |
| `="a "` | 0.49 / 1.04 / 5.29  | 0.27 / 0.99    |

At 64k characters Prism takes 2.9 s on ` a` and 6.0 s on ` ` (16x per 4x): `key`'s
regex runs from every line start, and after U+2028 every position is one, to the next `\n`,
`\r` or `=` (the end of the text). Ours skips all line starts that reach the same stop, so it is
linear; these three are in `test/parity/ini.test.ts` as `growth` cases (planting the per-line-
start scan back makes them fail at ~16x). `[a\n` and `==\n` grew ~8.5x from 16k to 64k in one run
and ~3.5x from 64k to 256k in a rerun (Prism ~6x to 8.6x on the same step): allocation of many
small tokens, not a scan.

## Speed

From `check-language` (173 corpus files, 722,291 characters):
`warmMs {"ours":14.2,"prism":11.6}`, ratio 1.22; cold 48.9 ms against 22.5 ms. On inputs that are
one long line without `\n` (` [` or `a =` repeated) Prism's native regex scans are
faster per character than our JavaScript loops (4 ms against 0.09 ms at 64k), but both are
linear there.

## For a reviewer

- `key`'s skip-ahead (after a failed line start, continue after its stop character) is the one
  place the matcher deviates in structure from the regex; its argument is in the comment above
  `key`.
- The corpus is 173 files: 61 `.ini` (distinct names), and INI-like `.desktop`, `.service`,
  `.cfg` (setup.cfg and similar), `.editorconfig`, `.conf`, `gitconfig` and `.inf` files from
  `/nix/store`, `/usr/share` and `~/.config`.
