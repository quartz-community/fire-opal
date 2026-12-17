# HPKP

`src/languages/hpkp.ts`, from `prism-hpkp.js` (Public-Key-Pins header values; no other component
changes it, no hook). Token types in Obsidian's order: `directive` (alias `property`),
`operator` (`=`), `punctuation` (`;`). No pattern is greedy, so there are no rematches.

## Prism quirks reproduced

- **`directive` is case-insensitive, ASCII only.** The `i` flag without `u` folds by
  `toUpperCase` but never maps a non-ASCII character to an ASCII one: `ſtrict` (U+017F, upper
  case `S`), `İncludeSubDomains` (U+0130, lower case `i`) and `strıct`, `pın-sha256`,
  `report-urı` (U+0131 dotless `ı`, upper case `I`) have no directive, while `MAX-AGE`,
  `Pin-Sha256` and `INCLUDESUBDOMAINS` do. U+212A KELVIN SIGN (lower case `k`) can't matter: no
  directive contains `k`, so the pieces with it (`max-a\u212ae`, `preloa\u212a`,
  `strict\u212a`) only check that it is neither a word character nor a lookahead character.
- **`\b` only before the word.** The character before must not be `\w` (`xmax-age`, `_strict`,
  `1preload` have none; `-max-age`, `"strict"`, `=strict` do). The matcher reads the character
  before `from` for it, as the regex does with `lastIndex`.
- **After the word: `[\s;=]` or the end of the text** (`$` without `m`). `\s` is JavaScript's,
  so U+00A0, U+2028, U+FEFF, `\v` end a directive too; `,`, `:`, `-`, `"` and word characters
  don't (`preload,`, `max-age:1`, `report-to-`, `strictly`, `pin-sha2567` have no directive). In
  a fragment between earlier tokens `$` is the fragment's end, but `directive` is the first
  pattern, so it always sees the whole text.
- **Alternation order doesn't matter**: no directive is a prefix of another, so at most one
  alternative matches at a position, and when its lookahead fails no other alternative can match
  there.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`). The dotless-`ı` and Kelvin rows come
from a review: before the `ı` pieces (`\u0131`, `str\u0131ct`, `str\u0131ct;`,
`\u0131ncludeSubDomains`, `p\u0131n-sha256`, `report-ur\u0131`) the `ı` fold survived all 7 tests;
with them it fails 4.

| Bug                                                                       | Caught by                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------ |
| case folding with `toLowerCase` (Unicode: `İ` folds to `i`)               | `directive[0]`, random input (both kinds), long input        |
| case folding with `toUpperCase` (`ſ` folds to `S`)                        | `directive[0]`, random input (both kinds), long input        |
| lookahead `\s` restricted to ASCII (U+00A0, U+2028 rejected)              | `directive[0]`, random input (both kinds), long input        |
| `\b` taken as holding at `from` (lookbehind edge: ignores `text[from-1]`) | `directive[0]` only (tokens can't show it: see below)        |
| `$` (end of text) not accepted by the lookahead                           | `directive[0]`, random input (both kinds), long input        |
| word-run skip runs to the next space (skips over `-`, `;`, `=`)           | `directive[0]`, random input, long input, real files         |
| after a candidate's text matches but its lookahead fails, stop trying     | not caught: equivalent (no directive is a prefix of another) |
| `lower()` folds U+0131 dotless `ı` to `i` (`strıct` a directive)          | `directive[0]`, random input (both kinds), long input        |
| `lower()` folds U+212A KELVIN SIGN to `k`                                 | not caught: equivalent (no directive contains `k`)           |

The `\b`-at-`from` bug shows only at pattern level: `directive` is the first pattern and runs on
the whole text from 0, so Prism never calls it with a `from` inside a word.

## Growth

`check-language`'s growth search: 0 of 523 inputs grow faster than 8x. Repeat units probed by
hand at 4k / 16k / 64k characters (best of 3, ms, ours / Prism), all linear for both:

| Unit           | 4k        | 16k       | 64k         |
| -------------- | --------- | --------- | ----------- |
| `a`            | 0.30/0.02 | 1.20/0.06 | 1.49/0.11   |
| `strictx`      | 0.09/0.02 | 0.37/0.03 | 1.42/0.10   |
| `max-age=1; `  | 3.45/1.02 | 1.91/3.04 | 2.59/4.11   |
| `=;`           | 0.62/0.49 | 2.45/2.26 | 18.01/15.13 |
| `pin-sha256="` | 0.40/0.51 | 0.77/0.61 | 4.39/1.54   |
| `ſtrict;`      | 0.19/0.10 | 0.62/0.36 | 2.14/1.13   |
| `report-`, `-` | 0.19/0.02 | 0.66/0.05 | 1.73/0.16   |
| ` `, U+2028    | 0.08/0.01 | 0.31/0.02 | 1.00/0.02   |

No scan can be repeated (no pattern is greedy, `directive` reads at most one word past its
start), so there are no `growth` cases. On text without any directive Prism's native regex scan
is faster per character than our loop (1.5 ms against 0.1 ms at 64k), but both are linear.

## Speed

From `check-language` (25 files, 478,293 characters):
`warmMs {"ours":6.2,"prism":3.6}`, ratio 1.71; cold 15.5 ms against 18.8 ms (an earlier run:
warm 3.8 against 2.4 ms, ratio 1.62).

## For a reviewer

- **The corpus is thin and mostly not HPKP.** RosettaCode has no HPKP, `test/corpus/github.json`
  lists none, and Prism has two fixtures (`http!+hpkp/inclusion.test`, `http/header_feature`).
  No file on this machine is an HPKP value: `test/corpus/hpkp.txt` lists the 23 distinct files
  (under 60 KB) that contain `Public-Key-Pins`, `pin-sha256` or `Strict-Transport-Security`:
  NixOS modules and tests setting HSTS headers (h2o, nextcloud, peertube, canaille), an nginx
  config, Go's and lua-http's HPACK tables, CUPS' `http.h`. They exercise `max-age`,
  `includeSubDomains`, `preload`, `=` and `;` in real text; the pieces carry whole HPKP values.
- **Merging into `engine`.** `engine` gained json5 and liquid after this branch was cut; this
  branch touches only its own files plus two lines of `src/languages/registry.ts`, so rerun
  `scripts/gen-registry.ts` (or merge `registry.ts` by hand) to keep all three registered.
