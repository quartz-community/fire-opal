# SCSS

`src/languages/scss.ts`, from `prism-scss.js`: `Prism.languages.extend('css', …)` copies CSS as
Obsidian has it when SCSS loads (css-extras loads first, so the copy has its selector parts,
hexcode, color, unit, number and function), then SCSS replaces `comment`, `atrule`, `url`,
`selector` and `property` and inserts `keyword`, `variable`, `module-modifier`, `placeholder`,
`statement`, `boolean`, `null` and `operator`. No hook. Token types in Obsidian's order:

`comment`, `keyword` (2), `atrule`, `url`, `selector`, `string`, `property`, `variable`,
`important`, `hexcode`, `color` (2), `entity`, `unit`, `number`, `module-modifier`,
`placeholder`, `statement`, `boolean`, `null`, `operator`, `function`, `punctuation`.

Reused from `css.ts` (the same pattern objects: Prism's copies have the same regexes): `string`
(the only greedy pattern), `important`, `hexcode`, `color` (with its inside grammar, which the
suite checks against CSS's: "inside, Prism has css's color[1]"), `entity`, `unit`, `number`,
`function`, `punctuation`. CSS's `operator` is gone: SCSS's `insertBefore('function', { operator })`
replaces it, at its new place. CSS's `variable` (`--name`) is replaced by SCSS's (`$name`,
`#{$name}`). SCSS's `url` is a plain regex: not greedy, no inside (CSS's is both).

## Prism quirks reproduced

- **`comment`** is `(^|[^\\])(?:\/\*[\s\S]*?\*\/|\/\/.*)`: not after a backslash (`\//` is no
  comment), a lookbehind that must start at `from` or later, an unclosed `/*` is no comment (but
  a later `//` still is), `//.*` stops at U+2028/U+2029 too.
- **`@else if`** is taken whole only when `if` ends a word (`@else iff` is `@else`); `@elseif`
  is no keyword. `@for` before `@forward` in the alternation: `@forward` backtracks into it.
  Case-insensitive (ASCII only, no `u` flag), `@ELSE IF` included (the space is U+0020 only).
  `( )(?:from|through)(?= )` needs U+0020 on both sides.
- **`atrule`** (`@[\w-](?:\([^()]+\)|[^()\s]|\s+(?!\s))*?(?=\s+[{;])`) runs over `{`, `;` and
  `}` as ordinary characters: it ends only at spaces followed by `{` or `;`, and fails at a `)`,
  at a `(` without a flat `)` (`()` too: `[^()]+` needs a character), or at the end. Every
  position has exactly one way on, so the lazy loop's result is the first position where the
  lookahead holds. Its inside is `rule` (`@[\w-]+`, not anchored, unlike CSS's `^@[\w-]+`) and
  then all of SCSS (`rest`).
- **`url`** (`(?:[-a-z]+-)?url(?=\()`, i flag): the prefix's `[-a-z]+` takes the whole run of
  letters and dashes and gives back to the `-` before `url(`; a prefix needs a character before
  that `-` (`-url(` alone is `url`), and starts no earlier than `from`.
- **`selector`** (`(?=\S)[^@;{}()]?(?:[^@;{}()\s]|\s+(?!\s)|#\{\$[-\w]+\})+(?=\s*\{(?:\}|\s|[^}][^:{}]*[:{][^}]))`):
  the loop takes every character up to the first `[@;{}()]` (spaces included), and can only
  stop there (before it, `\s*\{` either fails or holds as it does there): so **a selector keeps
  its trailing spaces** (`a {}` gives the selector `a `). At a `{` whose block fails the
  lookahead, a `#` just before it backtracks into `#{$name}` and the loop goes on to the next
  stop (`p#{$x} { a: b }` has the selector `p#{$x} `). Every start before a stop ends alike, so a failed stop is
  skipped whole, and the chain of stops is memoized per stop.
- **`property`** (`(?:[-\w]|\$[-\w]|#\{\$[-\w]+\})+(?=\s*:)`) has no lookbehind: it starts at the
  first character that can start it, and only the run's end can have `\s*:` after it; a start
  inside a failed run fails too (a start inside an interpolation stops at its `}`).
- **`variable`** prefers `$name` at a position, but `#{$name}` starts earlier, so wins.
- **`statement`** needs `\B` before `!` (`a!default` is none) and `\b` after; i flag.
- **`operator`** needs whitespace on both sides (any `\s`, the lookbehind at `from` or later);
  `<=?`/`>=?` giving back the `=` can't help (the `=` is then no space), so it is equivalent to
  trying `<=` only (planted bug H below survives for this reason).
- `boolean` and `null` are case-sensitive; `module-modifier` (`as|hide|show|with`) is not.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                            | Caught by                                                        |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| A: selector doesn't backtrack into `#{$name}` at a failed `{` (backtracking)   | `selector[0]`, random input (both kinds), long input, real files |
| A2: `@else if` followed by a word char fails instead of giving back to `@else` | `keyword[0]`, random input (both kinds), long input              |
| B: comment's lookbehind character allowed at `from - 1` (lookbehind edge)      | `comment[0]`                                                     |
| C: comment allowed after a backslash (escape rule)                             | `comment[0]`, random input (both kinds), long input              |
| D: `!default`/`!optional` case-sensitive (case folding)                        | `statement[0]`, random input (both kinds), long input            |
| E: `//.*` ends only at `\n` (line terminators U+2028/U+2029/`\r`)              | `comment[0]`, random input (both kinds), long input              |
| F: at-rule's `\([^()]+\)` accepts `()`                                         | `atrule[0]`, random input (both kinds), long input               |
| G: url prefix accepted without a character before its `-`                      | `url[0]`, random input (both kinds), long input                  |
| H: operator `<=` doesn't give back to `<`                                      | survives: equivalent (see `operator` above)                      |

## Growth

`scripts/growth.ts scss` (via check-language): 0 of 600 inputs grow faster than 8x. By hand,
rematch-cascade units (string openers mixed with comment openers, unclosed constructs followed
by others) at 16k and 64k characters, ours against Prism (ms, best of three, tokens identical in
every case):

| Unit         | Ours 16k → 64k | Prism 16k → 64k |
| ------------ | -------------- | --------------- |
| `"`          | 8.1 → 19.0     | 1,489 → 23,861  |
| `'`          | 4.2 → 15.8     | 1,494 → 22,404  |
| `"*/`        | 1.7 → 11.9     | 1,089 → 17,068  |
| `a :`        | 3.8 → 20.1     | 932 → 13,910    |
| `x-`         | 1.6 → 6.1      | 1,551 → 25,574  |
| `$a$b`       | 1.3 → 4.4      | 1,359 → 22,897  |
| `a b c`      | 2.5 → 7.2      | 781 → 12,446    |
| `!default `  | 1.5 → 4.6      | 998 → 15,521    |
| `@a`         | 5.2 → 33.7     | 256 → 4,087     |
| `a #{$b} c ` | 6.4 → 21.5     | 258 → 4,346     |
| `x#{$y}`     | 8.8 → 27.8     | 240 → 3,581     |
| `@a(b) `     | 4.3 → 20.3     | 86 → 1,210      |
| `#{$a}#{$b}` | 8.3 → 30.7     | 93 → 1,437      |

and at 4k → 16k: `"/*` 2.0 → 1.9 (Prism 70 → 1,134), `/*"` 0.4 → 1.5 (66 → 1,134), `'"`
0.3 → 0.8 (68 → 1,065), `\"` 1.7 → 4.8 (72 → 1,020), `$a:"` 0.3 → 1.3 (58 → 973), `@a "`
2.2 → 4.1 (10 → 153). Prism is quadratic on all of these (mostly its own rematches after the
greedy string, and its non-greedy patterns rescanning to the end of each fragment); ours is
linear on every one, so none is a known superlinear case. `test/parity/scss.test.ts` keeps 16 of
them as `growth()` cases.

How: the at-rule's scan and the selector's chain of stops are memoized per position (`memo`
names `scss-atrule`, `scss-selector`); the selector skips every start before a failed stop, the
property every start inside a failed run; comments find their close and line end through the
text index (`nextBlockClose`, `nextLineEnd`). The greedy string is CSS's matcher.

## Speed

From `scripts/check-language.ts scss` (278 corpus files, 901,397 characters):
`{"coldMs":{"ours":108.2,"prism":186.8},"warmMs":{"ours":62.1,"prism":153.8},"warmRatio":0.4}`.

## For a reviewer

- The selector matcher rests on an argument rather than a transcription of the regex (the loop
  can only stop at a `[@;{}()]`, and only a `#` right before a `{` can backtrack into an
  interpolation); planted bug A and the corpus exercise it, and `selector[0]` passes 10,000+
  fuzz cases with every start position.
- The memos are per fragment (`memo(text, …)`), not on the whole text: non-greedy matches cut
  new fragments, but a failed scan never passes a position where the pattern would have
  matched (an at-rule scan through ` {`, a selector chain through a stop with a block), so the
  scans a new fragment repeats are those after the last match. Growth stays linear on all the
  inputs above.
- The corpus is local: themes and snippets under `~/Repos` (Obsidian themes, Quartz styles),
  `~/Downloads` and `/nix/store` (mermaid-cli, nvim plugins, VSCodium).
