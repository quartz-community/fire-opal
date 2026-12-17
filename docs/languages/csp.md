# CSP

`src/languages/csp.ts`, from `prism-csp.js` (no other component changes it, no hook). Token
types in Obsidian's order: `directive` (alias `property`), `scheme`, `none` (alias `keyword`),
`nonce` and `hash` (alias `number`), `host` (alias `url`, inside: `important` for `*`), `keyword`
(`'unsafe-…'` alias `unsafe`, then any `'…'` alias `safe`), `punctuation` (`;`). No pattern is
greedy, so there are no rematches: each pattern runs on the text between earlier tokens, and its
`^`, lookbehind and `$` stop at that fragment's edges.

## Prism quirks reproduced

- **Values need a space or a tab before them, not `\s`.** Every value pattern is
  `([ \t])(?:core)(?=[\s;]|$)`: after a line break, U+00A0 or U+2028, or at the start of the
  text, `'self'`, `https:` or `example.com` is plain text. The lookahead after it takes any
  `\s` (U+2028, U+FEFF, …), `;` or the fragment's end.
- **A directive needs `^` or `[\s;]` before it** (any whitespace here, unlike values) and
  `[\s;]` or the end after it: `script-src-x`, `-sandbox` and `default-src,` are not directives.
  `directive` is the first pattern, so its `^` is the start of the text in practice (a fragment
  after a directive starts with the delimiter that ended it); the matcher still honours `^` only
  at `from` 0, as the regex does on any text.
- **`i` without `u`: only ASCII letters fold.** `DEFAULT-SRC`, `'NONE'`, `'SHA512-…'`, `HTTPS:`
  match; `ımg-src`, `blocK-all-mixed-content` (Kelvin sign) and `'sſelf'` (long s) do
  not, although `toLowerCase`/`toUpperCase` would map them onto ASCII letters.
- **Backtracking never changes a result.** Each core's quantifiers stop at a character they
  can't take, and every shorter choice is followed by a character that is neither `[\s;]` nor
  the end. So a core matches at a start exactly when its greedy reading ends at a delimiter.
  Consequences: a URL or `*` that stops at `,` or `'` (`https://a,b`, `*'`) fails, and the host
  name alternative tried at the same start fails too; a port needs a digit or `*` after the `:`
  (`a.b:` and `a.b:80x` are not hosts); `a.b.` and `a..b` are not hosts.
- **The three `host` alternatives never hold `[\s;,']`**, so a host is always the whole run of
  `[^\s;,']` after its space or tab. The matcher uses that: it jumps to a `.`, `:` or `*` (one of
  them is in every host), walks back to the run's start and forward to its end.
- **`'none'` comes before the keywords**, `'unsafe-…'` before `'…'`: `'none'` is `none`
  (alias `keyword`), `'unsafe-'` (nothing after the dash) is a `safe` keyword, `'a1'` and `''`
  are nothing (`[a-z-]+`).
- **`nonce` and `hash` take `[-+/\w=]+`**: `'nonce-a b'` is nothing; `'sha1-x'` is nothing
  (only 256, 384, 512).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught by the pattern-level and
token-level tests:

| Bug                                                                 | Caught by                                        |
| ------------------------------------------------------------------- | ------------------------------------------------ |
| a port with no digits accepted (`(?::[\d*]+)?` backtracking)        | `host[0]`, random input (both kinds)             |
| the value lookbehind takes any `\s`, not only `[ \t]`               | `scheme[0]`, `host[0]`, `none[0]`…, random input |
| `[^\s;,']` lets `,` through (character class / escape rule)         | `host[0]`, random input (both kinds)             |
| `[a-z-]` accepts non-ASCII letters (case folding without `u`)       | `keyword[0]`, `keyword[1]`, random input         |
| ASCII folding replaced by `toLowerCase` (folds U+212A onto `k`)     | `directive[0]`, random input                     |
| `^` not honoured at a fragment start (directive only after `[\s;]`) | `directive[0]`, random input                     |
| a value's lookbehind not allowed at `from` itself (`b > from`)      | `scheme[0]`, `host[0]`, random input             |
| the directive skip jumps one character too far                      | `directive[0]`, random input                     |
| `[^\s;,']` takes every non-ASCII character (U+00A0, U+2028, …)      | `scheme[0]`, `host[0]`, random input             |
| the lookahead `[\s;]` misses U+2028 (line-terminator rule)          | `directive[0]`, `scheme[0]`, `none[0]`…          |

Two of them (non-ASCII in `[a-z-]`, the `from` edge) survived the first pieces and needed more:
`'sſelf'`, `'unsafe-ınline'`, `'Keep'`, `'nonce-é'`,
`blocK-all-mixed-content`, `report-urİ`.

## Growth

No pattern is greedy, so Prism has no rematch cascade here. `check-language`'s growth search:
0 of 542 inputs grow faster than 8x.

One superlinear input of ours was found by hand and fixed: every `host` match cuts a new fragment,
and the first matchers searched each fragment for `:` and `*` with `indexOf`; in ` a.b` repeated
(neither occurs) each search ran to the end of the text, once per host. 64k / 256k characters:
37.8 / 298 ms (7.9x) before, 27.5 / 129 ms (4.7x) after (Prism 14.9 / 53.6 ms). The first search
of each needle now goes through `nextOccurrence` (remembered per text), and only searches after it
within one call use `indexOf` (`Needles` in csp.ts). The same holds for the quoted values'
` '` / `\t'` search.

Repeat units probed at 16k / 64k characters (best of 3, ms; the machine was under heavy load, so
small timings are noisy):

| Unit           | Ours 16k / 64k | Prism 16k / 64k |
| -------------- | -------------- | --------------- |
| ` a.b`         | 2.5 / 14.1     | 1.5 / 11.4      |
| ` x.y:8/`      | 2.9 / 11.7     | 1.4 / 8.0       |
| ` a:`          | 2.6 / 15.0     | 1.4 / 6.4       |
| ` 'self'`      | 1.0 / 4.0      | 0.3 / 1.8       |
| `;default-src` | 0.8 / 2.7      | 0.4 / 1.5       |
| `x. *`         | 3.5 / 17.1     | 1.5 / 12.7      |
| ` 'x *`        | 2.2 / 16.6     | 1.1 / 11.4      |
| `\ta.b.c.d.e`  | 1.9 / 6.0      | 0.7 / 3.1       |

`test/parity/csp.test.ts` keeps the first five as `growth()` cases.

## Speed

`check-language` (41 files, 484k characters, mostly large files that mention CSP rather than
header values):
`{"coldMs":{"ours":57.3,"prism":23.6},"warmMs":{"ours":11.5,"prism":8.4},"warmRatio":1.38}`.

The first version scanned character by character for a space or tab in every value matcher
(8.6x Prism warm). Now: the quoted values jump to ` '` / `\t'`; `scheme` and `host` jump to a
character their match needs; `directive` checks the 7th character ahead (the shortest name's
length) and skips 7 when it isn't `[a-z-]`, since every name covers it.

## For a reviewer

- Real CSP values on this machine are few: `test/corpus/csp.txt` lists 31 files (NixOS modules
  and tests with `add_header Content-Security-Policy …`, pihole's TOML, VSCodium's HTML pages
  with `<meta http-equiv="Content-Security-Policy">`). RosettaCode has no CSP and GitHub has no
  extension for it; Prism's 9 fixtures cover the rest. The pieces carry most of the weight.
- The `Needles` amortization argument (a needle passed in one call is re-searched with
  `indexOf` to its next occurrence; the next call's `nextOccurrence` finds and remembers that
  position) is the one place where linearity rests on reasoning rather than on the grammar;
  the growth cases and the probes above check it.
