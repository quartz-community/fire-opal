# URI

`src/languages/uri.ts`, from `prism-uri.js` (Prism id `uri`, alias `url`; no other component
changes it, no hook). Token types in Obsidian's order: `scheme` (greedy, inside:
`scheme-delimiter`), `fragment` (inside: `fragment-delimiter`), `query` (inside: greedy
`query-delimiter`, `pair-delimiter`, `pair` with `key` and `value`), `authority` (inside:
`authority-delimiter`, `user-info-segment`, `port-segment`, `host` with `ip-literal` and
`ipv4-address`), `path` (inside: `path-separator`). Only `scheme` is greedy at the top level and it
comes first, so there are no rematches.

## Prism quirks reproduced

- **No quantifier ever gives back.** Every pattern is a run of one character class followed by a
  character the class doesn't hold (`:` after a scheme, `@` after user info, `]` after an IP
  literal, `.` after IPvFuture's hex digits), so each run is taken whole and the next character
  decides. An IPv6 run (`[0-9a-fA-F:.]{2,48}`) longer than 48 characters is no IP literal (then
  the host is empty: `[` is no host character), and the authority still matches.
- **`authority` always matches at a `//` that starts a line**: the host may be empty
  (`//`, `//@`, `//:` are authorities). It doesn't need a scheme: the scheme's token cuts the
  text, and `^` (m flag) holds at the start of every fragment, so `http://x` has an authority
  only because `//x` starts the fragment after `http:`. A `//` in the middle of a line has none.
- **`^` with `m` holds at every fragment start and after `\n`, `\r`, U+2028 and U+2029** (also
  between `\r` and `\n`). `scheme`, being greedy, sees the whole text: only real line starts.
  `path` takes the first run of path characters at a line start, so in prose every line that
  starts with a word character gets a `path` token for its first word.
- **The scheme's `i` flag folds ASCII only** (no `u`), and `_` is no scheme character
  (`a_b:` is no scheme, `A+b.C-1:` is one). U+212A KELVIN SIGN and U+017F LONG S, which Unicode
  case folding (`iu`) would map to `k` and `s`, are neither scheme letters nor scheme characters
  (`\u212Attp:`, `\u017Fcheme:`, `x\u212A:` have no scheme).
- **IPvFuture's `v` is lowercase only** (no `i` flag): `[V1.x]` is neither alternative of the IP
  literal.
- **Anchors inside tokens**: `^` without `m` matches only at the token text's start (and not at
  all once `lastIndex` is past it); `$` only at its end. `port-segment` (`:\d*$`) can only be the
  `:` right before the trailing digits (`[::1]:80` → `:80`); `ipv4-address` splits the host at its
  dots into exactly four octets (`[03-9]\d?` or `[12]\d{0,2}`: `256.1.1.1` is one, `300.1.1.1`
  isn't). `value` (`(^=)[\s\S]+`) needs a `=` at the pair fragment's start and something after it:
  `a=b=c` has key `a` and value `b=c`; `?a=` has no value.
- **`query-delimiter` is greedy inside the query**; the pair fragments between `&`/`;` start with
  any character but `=` (`?=x` has no pair, `??a` has the pair `?a`).

## Planted bugs (recipe step 5)

Each planted alone into the final module (from a saved copy, restored with `cp`); all caught:

| Bug                                                                         | Caught by                                                      |
| --------------------------------------------------------------------------- | -------------------------------------------------------------- |
| IPv6 run up to 49 characters (backtracking of `{2,48}` before `]`)          | `authority[0]`, random input (all kinds)                       |
| IPvFuture accepts `V` (case rule: no `i` flag there)                        | `authority[0]`, random input (after adding `//[V1.fe]` pieces) |
| scheme's first letter lowercase only (`i` flag folding)                     | `scheme[0]`, random input, real files                          |
| `_` taken as a scheme character (`[a-z0-9+.-]` is not `\w`)                 | `scheme[0]`, random input, real files                          |
| scheme's start walked back past `from` (the `^` must be at `from` or later) | `scheme[0]`                                                    |
| `path` treats `from` as a line start (lookbehind edge)                      | `path[0]`                                                      |
| `path`'s line terminators miss U+2029 (line-terminator rule)                | `path[0]`, random input with other whitespace, long input      |
| `authority` at any `//`, not only at line starts                            | `authority[0]`, random input, real files                       |
| `%` left out of the host class                                              | `authority[0]`, random input                                   |
| octets starting with 3–9 allowed three digits                               | `ipv4-address[0]`, random input                                |
| `value` ignores `from` (`^` without `m`)                                    | `query > pair > value[0]`                                      |
| `port-segment` ignores `from`                                               | `authority > port-segment[0]`                                  |

A second review planted U+212A and U+017F into `isLetter` (the first letter); that plant is
equivalent and no input can catch it: `scheme` calls `isLetter` only on the start of the run it
walked back over, and `isSchemeRest` (ASCII `[a-zA-Z0-9+.-]`) already accepted that character, so
`isLetter` never sees a non-ASCII character. The non-equivalent version, the same two characters
added to `isSchemeRest`, survived the suite (31/31) until the pieces `\u212Attp:`, `\u017Fcheme:`,
`x\u212A:`, `\u0131x:` were added; now it fails `scheme[0]` and the random, other-whitespace,
`url` and long-input checks.

In the first version (line starts found by looking up line ends) a `^` check accepting any `from`,
and one accepting only `\n` before it, were caught by `scheme[0]`, `authority[0]` and `path[0]`.

## Growth

`check-language`'s growth search: 0 of 554 inputs grow faster than 8x. Repeat units probed by hand
at 4k / 16k / 64k characters (best of 3, ms; the built package against Prism in one process):

| Unit              | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ----------------- | ------------------- | -------------------- |
| `a//`             | 1.67 / 2.70 / 9.53  | 0.68 / 2.16 / 6.10   |
| `//`              | 1.48 / 3.98 / 23.6  | 2.68 / 2.17 / 21.6   |
| `a:`              | 0.36 / 1.31 / 1.44  | 0.03 / 0.09 / 0.24   |
| `#`               | 3.27 / 10.6 / 46.2  | 2.92 / 5.66 / 56.2   |
| `#?`              | 2.11 / 3.12 / 25.0  | 1.79 / 2.27 / 25.8   |
| `\n//[`           | 0.57 / 2.01 / 9.91  | 0.35 / 1.59 / 14.0   |
| `//a@`            | 0.82 / 2.57 / 18.7  | 0.66 / 2.61 / 22.8   |
| `//a:`            | 1.75 / 4.10 / 25.8  | 1.69 / 5.76 / 38.9   |
| `?a=b&`           | 0.47 / 1.20 / 8.49  | 1.14 / 2.55 / 13.0   |
| `a\n`             | 0.36 / 1.68 / 13.2  | 0.32 / 1.44 / 12.9   |
| `http://x/y?z#w ` | 0.33 / 1.04 / 6.58  | 0.22 / 0.89 / 10.3   |

Also probed (all linear, under 4 ms at 64k): `:`, `?`, `x`, `%`, `a@`, `[`, `//[v1.`, `//[::`,
` `, `\r\n`, U+2028 + `a`, U+2028 + `//`. The 16k → 64k steps of 6x to 8x on the units that make
a token per unit are allocation (Prism shows the same); no unit is superlinear for ours, so there
is no `growth()` case: nothing had to be fixed. Rematch cascades can't occur: the only greedy
pattern (`scheme`) is the first one, and `query-delimiter` is first in its grammar and matches only
at the token's start.

How the long-range searches stay linear: `scheme` jumps from `:` to `:` (`nextOccurrence`) and
checks the run before each one backwards (each walk stops at the previous `:` or at `from`);
`authority` jumps from `//` to `//`; `fragment` and `query` to `#` and `?`; `path` scans each
fragment once to the next line terminator.

## Speed

From `check-language` (272 corpus files, 2,318,009 characters):
`warmMs {"ours":25.6,"prism":25.1}`, ratio 1.02; cold 71.5 ms against 40.2 ms (an earlier run: 21.5
against 21.5 warm, 57.6 against 43.7 cold).

The first version found line starts by looking up line ends (`nextLineEnd`, a binary search per
line) for `scheme`, `authority` and `path`: 3.15x Prism warm on the corpus (prose lines are short,
so the lookups cost more than the scan). `scheme` now jumps between `:`s, `authority` between `//`s,
and `path` scans characters.

## For a reviewer

- The corpus: no RosettaCode language and no GitHub files are listed for `uri`, so the real
  input is 267 local files rich in URLs (READMEs, CHANGELOGs, HTML documentation, `package.json`
  and `.desktop` files from `/nix/store`, chosen by `://` density, deduplicated by content and
  package) plus Prism's fixtures. Prose is not URIs, but parity holds for any text, and these
  files exercise every top-level pattern; the inside patterns (IP literals, IPv4 addresses,
  ports, user info) are mostly reached by the fuzz pieces.
- `scheme`'s backward walk (from each `:` to the start of the scheme-character run) is the one
  place the matcher's structure differs from the regex; its argument is in the comment above it.
