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
| `{` accepted as the bracket after `lambda\s+`                     | random, long (pieces `(lambda {x`, …)       |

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
`test/parity/racket.test.ts` has four of these as `growth()` cases. Racket adds no superlinear
input of its own: every unit that is linear in Prism is linear in ours.

### Superlinear in Prism and in ours (recorded, inherited from Scheme)

Racket keeps Scheme's `string`, `symbol`, `char` and `identifier` patterns, so it has Scheme's
rematch cascades (see [scheme.md](scheme.md), "Superlinear in Prism and in ours"): a symbol (or
char, or `|`-name) swallows a string and the string pattern rematches the rest, in Prism's own
algorithm, which ours runs too. The growth search does not flag them (its units are pieces and
pairs of pieces, these need a `'` straight before a `"`), and the hand probes above held no `'`.
Measured by hand (ms, 4k / 16k characters, one machine, loaded):

| Unit          | Prism       | Ours       |
| ------------- | ----------- | ---------- |
| `"'`          | 341 / 17225 | 268 / 4696 |
| `'"`          | 408 / 15649 | 277 / 4671 |
| `#\'"`        | 186 / 4778  | 152 / 1536 |
| `⏎#lang a⏎'"` | 21 / 244    | 25 / 400   |

The last is Racket's own variant (a `#lang` line between the cascades): it is 1.6x Prism here (a
reviewer measured about 2x), where Scheme's units are 0.7x to 1.6x Prism. The cascade calls every
pattern before the one that caused a rematch again after each token, Prism and ours alike; `lang`
and `lambda-parameter` are two more of those, each a lookup per call (`lambda-parameter` used
`indexOf("lambda")` before, which scanned to the end on every call when no `lambda` follows; it
looks `lambda` up now: 8k characters 118 → 87 ms, Prism 89 → 57 on the same runs, noisy). The rest
is the number of calls, which is Prism's. Making these linear needs the cascade's result without
replaying Prism's passes, as for Scheme; not done.

Linear in both but ours slower in absolute terms on inputs made only of openers that Scheme's
matchers handle (256k characters, ours / Prism, as a reviewer measured): `#|` 46.9 / 3.0 ms,
`#;('` 15.8 / 0.7 ms, `(` 183 / 77 ms. These are Scheme's matchers, unchanged here (scheme.md
records the same for `#|`); the speed gate on real files passes.

## Speed

From `check-language` (294 real files, 253k characters), quiet machine:
`warmMs ours 15.1, Prism 11.9 (ratio 1.27); coldMs ours 55.4, Prism 32.9`. After the review fixes
(`lambda` looked up): warm ours 17.5, Prism 13.0 (ratio 1.35); cold ours 42.5, Prism 37.2. The final run, on a
loaded machine: warm ours 38.7, Prism 29.9 (ratio 1.29); cold ours 329.9, Prism 115.3.

## For a reviewer

- Real code: RosettaCode's Racket solutions (1,391, 300 used) and Prism's fixtures; `github.json`
  lists no Racket files, and this machine has only two distinct `.rkt` files (nixpkgs' Racket
  installer script, rainbow-delimiters' sample). The corpus is RosettaCode-heavy.
- The pieces are Scheme's pieces plus `#lang` and Racket-lambda pieces (both twice, for weight),
  so every Scheme matcher is exercised again under Racket's grammar order (where `lang` runs
  between `comment` and `string`).
