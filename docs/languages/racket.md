# racket

`src/languages/racket.ts`: prism-racket.js as Obsidian loads it. It is
`Prism.languages.extend('scheme', …)` with `lambda-parameter` replaced by one pattern of its own,
then `insertBefore('racket', 'string', { lang })`. No other component modifies it, and it has no
hook. Prism knows it as `racket` and `rkt`. The effective grammar (`scripts/dump-grammar.ts racket
3`): `comment`, `lang`, `string`, `symbol`, `char`, `lambda-parameter`, `keyword`, `builtin`,
`operator`, `number`, `boolean`, `function`, `identifier`, `punctuation`. Every type but `lang` and
`lambda-parameter` has Scheme's regex unchanged, so it uses Scheme's matchers (`schemeMatchers`
from `src/languages/scheme.ts`, see [scheme.md](scheme.md) for their quirks). No inside grammars.
Greedy: `lang`, `string`, `symbol`, `char`, `identifier`. No shared file changed apart from
`registry.ts` (generated).

## Prism quirks reproduced

- `lang` (`/^#lang.+/m`, greedy, alias `keyword`): `#lang` at the start of the text or right after
  a line terminator (`\n`, `\r`, U+2028, U+2029), followed by at least one character of its line;
  the token runs to the line's end. Case-sensitive (`#LANG` is none); `#langx` is one (`.+` takes
  anything); `#lang` alone or followed by a line break is none (and then `#lang` falls through to
  the other patterns). Being greedy and before `string`, a `#lang` line swallows strings, comments
  and chars that start on it, and a string that starts earlier swallows a `#lang` line inside it
  (`"\n#lang a"` is one string). It comes after `comment`, so `; …\n#lang a` is a comment and then
  the `lang` token; a `#lang` inside a block comment stays comment.
- `lambda-parameter` (`/([(\[]lambda\s+[(\[])[^()\[\]'\s]+/`, lookbehind, not greedy): unlike
  Scheme's two patterns, any character may precede the bracket (`'(lambda (x` and `#(lambda (x`
  give a parameter; Scheme's gives none there). `\s+` is required (`(lambda(x` is none) and takes
  every space, U+00A0 and line breaks included; the parameter is one run of characters other than
  brackets, `'` and whitespace (`(lambda (x y)` gives only `x`, unlike Scheme's `x y`), `"`, `;`,
  `|` and `#` included. `(lambda ( x` and `(lambda ()` give none. Scheme's `lambda-parameter[0]`
  (`(lambda x`) is gone: `x` there is just text (no `function`: the bracket isn't right before it).
- The lookbehind starts at the bracket before `lambda`, which must be in the fragment (at `from` or
  later): `#\(lambda (x` has no parameter (the bracket is in the char token).

## Planted bugs

Each planted alone in `src/languages/racket.ts` (restored from a copy), with
`test/parity/racket.test.ts`:

| Bug                                                               | Caught by                                   |
| ----------------------------------------------------------------- | ------------------------------------------- |
| `lambda\s*` instead of `\s+` (backtracking/quantifier)            | `lambda-parameter[0]` matcher, random, long |
| lookbehind bracket allowed at `from - 1` (lookbehind edge)        | `lambda-parameter[0]` matcher               |
| `^` only after `\n` (not `\r`, U+2028, U+2029: line terminators)  | `lang[0]` matcher, random, other whitespace |
| parameter stops only at ASCII spaces (U+00A0, U+3000: `\s` class) | `lambda-parameter[0]` matcher, random, long |
| `#lang` with an empty `.+` accepted                               | `lang[0]` matcher, random, other whitespace |

## Growth

`check-language`'s growth search (1,274 inputs) flags inputs only at ~7 ms for 16k characters,
where timer noise and machine load decide the ratio; which ones it flags changes from run to run
(0 flagged on a quiet run). A first run flagged `(case ` (10.7x, 0.8 → 8 ms): by hand at 4k /
16k / 64k characters ours is 2.9 / 2.2 / 5.2 ms (Prism 1.1 / 0.7 ms at 4k / 16k). The final run
(machine loaded: cold speed 6x slower than before) flagged twelve, all at 7 to 8 ms; by hand at
16k / 64k / 256k characters every one is linear:

| Input                                           | ours 16k / 64k / 256k (ms) | Prism 16k / 64k (ms) |
| ----------------------------------------------- | -------------------------- | -------------------- |
| `(string-fill!(write-char#\| (lambda x) "s \|#` | 6.1 / 5.8 / 36.0           | 2.2 / 3.5            |
| `␠1`                                            | 23.3 / 24.0 / 155.6        | 4.7 / 36.1           |
| `(é#xg`                                         | 15.0 / 34.2 / 195.5        | 9.2 / 16.0           |
| `(assv␠`                                        | 2.7 / 35.6 / 138.5         | 2.1 / 17.0           |
| `(assoc␠`                                       | 3.0 / 21.1 / 83.6          | 1.3 / 12.9           |
| `(rationalize#;#\|\n#lang a\|#`                 | 15.2 / 6.8 / 46.9          | 3.0 / 3.8            |
| `#xff#\|\n\|#`                                  | 4.9 / 23.8 / 109.6         | 1.0 / 9.3            |
| `\n#lang a #\|`                                 | 18.5 / 27.3 / 62.9         | 15.9 / 6.2           |
| `(quasiquote␠`                                  | 1.6 / 14.8 / 59.3          | 0.9 / 7.5            |
| `(prefix`                                       | 2.1 / 10.4 / 62.8          | 1.5 / 6.0            |
| `(cdar␠`                                        | 2.9 / 16.7 / 68.7          | 1.4 / 6.6            |
| `(quote`                                        | 2.4 / 15.1 / 100.2         | 1.5 / 8.7            |

(Times on a loaded machine, best of three: noisy, but no 16x step.) On these all-keyword inputs
ours is about 2x Prism; these are Scheme's matchers, unchanged here.

Rematch cascades probed by hand (units mixing `#lang` lines with string, comment, block comment,
char, symbol and `|` openers, unclosed and closed, and lambdas holding string openers; e.g.
`"\n#lang a"`, `\n#lang a"\n;"`, `;"\n#lang "`, `"#|\n#lang `, `\n#lang ';`, `[lambda [x"`) at
4k, 16k and 64k characters: all linear in ours (64k: 3 to 14 ms) and in Prism (16k: under 1.5
ms). Prism's greedy search stops at the first fragment where `lang` finds nothing, so non-line-start
`#lang`s (`; #lang\n`, `a #lang\n`) are linear in both; ours looks `#lang` up (`nextOccurrence`).
`test/parity/racket.test.ts` has four of these as `growth()` cases. No superlinear input found.

## Speed

From `check-language` (294 real files, 253k characters), quiet machine:
`warmMs ours 15.1, Prism 11.9 (ratio 1.27); coldMs ours 55.4, Prism 32.9`. The final run, on a
loaded machine: warm ours 38.7, Prism 29.9 (ratio 1.29); cold ours 329.9, Prism 115.3.

## For a reviewer

- Real code: RosettaCode's Racket solutions (1,391, 300 used) and Prism's fixtures; `github.json`
  lists no Racket files, and this machine has only two distinct `.rkt` files (nixpkgs' Racket
  installer script, rainbow-delimiters' sample). The corpus is RosettaCode-heavy.
- The pieces are Scheme's pieces plus `#lang` and Racket-lambda pieces (both twice, for weight),
  so every Scheme matcher is exercised again under Racket's grammar order (where `lang` runs
  between `comment` and `string`).
