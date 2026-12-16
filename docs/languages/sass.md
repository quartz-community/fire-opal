# sass

`src/languages/sass.ts`: prism-sass.js as Obsidian loads it, on CSS as Obsidian has it
(css-extras is loaded before Sass, so `Prism.languages.extend('css', …)` copies css-extras'
`variable`, `operator`, `hexcode`, `color`, `entity`, `unit`, `number` and `function`). Sass
replaces `comment`, deletes `atrule`, `property` and `important`, adds `atrule-line`,
`variable-line` and `property-line`, and replaces `selector` (its `insertBefore` drops CSS's
`selector` and puts the new one before `punctuation`, without css-extras' `inside`). No other
component modifies it and it has no hook. Prism knows it only as `sass`. The effective grammar is
from `scripts/dump-grammar.ts sass 3`.

Reused from `css.ts` (the pattern objects themselves, as Prism's copies have the same regexes):
`url` (and its inside: the suite checks "Prism has css's url[0]"), `string`, `variable`,
`operator`, `hexcode`, `color` (and `color[1]`'s inside, checked the same way), `entity`, `unit`,
`number`, `function`, `punctuation`, and `important`'s matcher inside `property-line`. No shared
file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- The five whole-line patterns (`comment`, `atrule-line`, `variable-line`, `property-line`,
  `selector`) are greedy and anchored with `^` and `m`: a line start is the text's start or the
  position after `\n`, `\r`, U+2028 or U+2029 (also between the `\r` and `\n` of `\r\n`, an empty
  line no pattern matches). Their indent is `[ \t]*` only: a U+00A0, `\v` or `\f` before the
  first character fails `\S` (selector) and every first-character class.
- `comment` (`^([ \t]*)\/[\/*].*(?:(?:\r?\n|\r)\1[ \t].+)*`, lookbehind): `/*` doesn't need a
  `*/`; it is a line comment like `//`. It continues on each next line that starts with exactly
  the first line's indent (character for character: a tab doesn't stand for spaces) plus at
  least one more space or tab and one more character. Only `\r\n`, `\n` and `\r` separate those
  lines: a comment line ending in U+2028 or U+2029 ends the comment (`.` stops there, and the
  continuation needs `\r` or `\n`). The token starts after the indent.
- `atrule-line` (`^(?:[ \t]*)[@+=].+`) and `variable-line` (`^[ \t]*\$.+`) include the indent in
  the token (no lookbehind) and need a character after `@`/`+`/`=`/`$` on the same line (`@` alone
  on a line is nothing). Inside `atrule-line`, `atrule` is `@[\w-]+` or a lone `+`/`=` (the first
  `+` or `=` anywhere, `a + b` too).
- `property-line` (`^[ \t]*(?:[^:\s]+ *:.*|:[^:\s].*)`): between the name and the colon only
  U+0020 spaces (` *`): `a\t: b` and `a : b` are no property line (later patterns take them).
  `:a b` (the old `:name value` syntax) is one; `::x` and `: a` aren't. `[^:\s]+` can't give back
  (a character it takes is neither a space nor a colon), so the run, spaces and a colon decide.
  Inside: `property[0]` `[^:\s]+(?=\s*:)` (any `\s` here, unlike the line pattern; a failed start
  is skipped to the end of its run), `property[1]` `(:)[^:\s]+` (the value after a colon is a
  `property` token too, as in Prism: `a:b` gives two properties).
- `variable` inside the lines: `\$[-\w]+` or `#{$name}` (an unclosed `#{$a` gives `$a`).
  `operator[0]`: `[+*/%]`, `==`, `!=` (a lone `=` or `!` is nothing), `<`/`<=`, `>`/`>=`, and
  `and`, `not`, `or` as whole words, case-sensitive (no `i` flag: `AND` is not an operator).
  `operator[1]` `(\s)-(?=\s)`: the space before has to be at `from` or later.
- `selector` (`^([ \t]*)\S(?:,[^,\r\n]+|[^,\r\n]*)(?:,[^,\r\n]+)*(?:,(?:\r?\n|\r)\1[ \t]+\S…)*`,
  lookbehind): `[^,\r\n]` takes U+2028 and U+2029, so a selector runs on across them (where `^`
  also starts new lines). A part stops at `\r`, `\n`, or a comma followed by a comma, a line
  break or the end; after a comma that ends a line, it continues on the next line if that line
  has the first line's indent plus `[ \t]+` and a non-space character. The first alternative
  `,[^,\r\n]+` reaches the same end as the second followed by the repetition, so a part is the
  first stop at or after its start.
- `\r\n` in the continuations: `\r?\n` takes both; giving back the `\n` (the `\r` alternative)
  leaves `\1[ \t]` to match at `\n`, which it can't, so a `\r\n` is always one break.

## Planted bugs

Each bug was planted alone in a copy of `sass.ts` (saved with `cp`, restored from it and checked
with `cmp`), and the suite run:

| Bug                                                                           | Caught by                                                   |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| property line: any `\s` (not only U+0020) between the name and the colon      | `property-line[0]`, random tokens (all three kinds)         |
| `(\s)-`: the space before the `-` may be before `from` (lookbehind edge)      | `operator[1]` in both line insides                          |
| comment continuation after U+2028 too (line-terminator rule)                  | `comment[0]`, random tokens (all three kinds)               |
| `and`/`not`/`or` case-insensitive (case folding)                              | `operator[0]` in both insides, random tokens (after pieces) |
| `\1` compared as "as many spaces or tabs" instead of the same characters      | `comment[0]`, random tokens (all three kinds)               |
| selector part stops at U+2028 too (`[^,\r\n]` taken as `.`)                   | `selector[0]`, random tokens (all three kinds)              |
| a whole-line pattern's line start may be before `from` (in the indent)        | all five whole-line matchers, random tokens (other spaces)  |
| the line-start table searched from `from + 1` (long texts only)               | long random input, real files                               |
| two whole-line patterns sharing one memo (long texts only)                    | long random input, real files                               |
| selector part stops: every comma a stop (long texts only)                     | long random input, real files                               |
| the selector part scanned to its end from every line start (the pre-fix code) | the growth tests (13.6x to 14.7x for 4x the text)           |

The case-folding bug survived at first: no piece had `AND`, `Not` or `OR` (my first planting
was also equivalent: it never reached upper-case letters). The pieces have them now.

## Growth

The growth search (`check-language`, 599 inputs) reported 3 inputs above 8x on the first run,
all made with the piece `a b`: `url("c")a ba` (ours 10.8x, Prism 4.6x at 16k),
`$z: $a * 3 % 2#{a} b` (12.0x / 2.8x), `url(a.png)a b` (10.5x / 8.2x). The cause: each
line start after a U+2028 is inside an earlier token (a `function` such as `baurl`, a string), so
Prism's greedy search moves on and searches again from the next line start, and `selector`'s
part (which runs across U+2028) was scanned to the end of the text from each. Fixed: in a long
text the part's stops (each `\r`, `\n` and comma not followed by `[^,\r\n]`) are one table, made
once, and a part's end is a binary search (`selectorStops`). Before / after (ours, ms, at 4k /
16k / 64k / 256k characters) and Prism at 4k / 16k / 64k:

| Unit                   | Ours before                 | Ours after              | Prism            |
| ---------------------- | --------------------------- | ----------------------- | ---------------- |
| `url("c")a ba`         | 5.6 / 32.1 / 368.8 / 5528.7 | 3.4 / 5.3 / 14.6 / 54.7 | 1.5 / 6.6 / 88.7 |
| `$z: $a * 3 % 2#{a} b` | 3.6 / 18.5 / 247.1 / 3605.2 | 3.5 / 6.9 / 11.7 / 46.1 | 1.4 / 4.7 / 60.4 |
| `url(a.png)a b`        | 2.2 / 24.0 / 338.5 / 5188.8 | 0.6 / 1.9 / 7.3 / 37.9  | 0.5 / 5.1 / 71.6 |

These and `f(x) b` are in `test/parity/sass.test.ts` (`growth`); the pre-fix code fails
all four.

The whole-line patterns themselves never scan far: in a long text each has a table of the line
starts where it matches (one pass) and keeps the matches it computed, so the searches Prism
repeats (after each match and on each rematch) are binary searches; `.*` uses the text index's
line ends.

Probed by hand (units mixing greedy openers: strings, comments, at-rule, variable and property
lines, unclosed strings and urls, selector continuations, U+2028 line starts; 43 units at 4k,
16k and 64k characters, each compared with Prism's tokens at 1, 2, 3, 7 and 40 repetitions: no
difference). All linear for us except two, where Prism is quadratic too (and slower), a rematch
cascade in Prism's algorithm:

| Unit     | Ours 4k / 16k / 64k (ms) | Prism 4k / 16k / 64k (ms)        |
| -------- | ------------------------ | -------------------------------- |
| `" a: b` | 42.2 / 671.1 / 12617.1   | ~220 / ~9600 / > 250 s (stopped) |
| `" $a:`  | 47.9 / 953.6 / 21763.8   | ~260 / ~14500 / > 250 s          |
| `' a: b` | 42.8 / 630.3 / –         | (same cascade)                   |

(Prism's figures include about 180 ms of loading the oracle at 4k.) A string runs across U+2028
(only `\r` and `\n` end it), a `property-line` or `variable-line` at the U+2028 line start
swallows the next string's opening quote, and the rematch runs the earlier patterns (`string`,
`variable`, …) again, which re-pairs the quotes, and so on to the end. The profile is the engine
itself (Prism's node walking, `matchGrammar`, and garbage collection), not a matcher; fixing it
needs a different algorithm than Prism's. `" @x` (at-rule lines) and `" a` (selectors)
are linear.

Also superlinear in Prism alike (contrived, not a repeated unit): lines indented one more space
each, ending in a comma (`a: b,` on line _k_ with _k_ spaces). Each line is a `property-line`;
`selector` is tried at every line start (each inside that token) and each continues, comma by
comma, to the end, comparing the indent on every line: O(lines³) character steps, about
N^1.5 in characters, in Prism and ours. At 250 / 500 / 1000 lines (31k / 125k / 500k
characters): ours 21 / 108 / 775 ms, Prism 3.3 / 13.5 / 106 ms. Prism's native regex is about 7x
faster per step there; the same shape with `a,` (selectors only) is 39 ms against Prism's 7 ms
at 1000 lines, and comments (`// x`, one comment of 1000 lines) 9.6 ms against 0.2 ms. Not fixed:
memoizing a chain would need a key per indent string.

## Corpus

Only four `.sass` files were on this machine (nvim-colorizer's test files, two copies of two).
The other 229 are real projects' Sass, fetched into the Nix store with `nix-prefetch-url --unpack`
from npm: bulma 0.9.4 (65 files), bulma-extensions 6.2.7 (36), vuetify 2.7.2 (128, its `src/`
styles). They can be garbage-collected; `corpus()` skips missing files.

## Speed

From `check-language` (233 corpus files, 483k characters), the final run: warm ours 45.9 ms,
Prism 30.0 ms (1.53x); cold ours 80.1 ms, Prism 53.1 ms. The first run (before the selector
stops table) gave 48.1 / 33.6 ms warm (1.43x), cold 93.5 / 53.7 ms. Lines of long indentation
are where we are slowest against Prism's native regexes (see the indented chains under
"Growth").
