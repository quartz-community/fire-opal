# Less

`src/languages/less.ts`: prism-less.js, which extends CSS as prism-css-extras.js leaves it
(Obsidian loads css-extras before Less, so Less's copy has css-extras' `hexcode`, `color`,
`entity`, `unit`, `number` and `function`). Token types in Obsidian's order: `comment` (block,
line), `atrule`, `url`, `selector`, `string`, `variable` (declaration, usage), `mixin-usage`
(alias `function`), `property`, `important`, `operator`, `hexcode`, `color`, `entity`, `unit`,
`number`, `function`, `punctuation`. No hooks.

Reused from CSS (`css.ts`), where Less's copy has CSS's regex and options: `url` (and its inside,
checked as "inside, Prism has css's url[0]"), `string`, `important`, `hexcode`, `color` (with
the colour functions' inside, checked the same way), `entity`, `unit`, `number`, `function`,
`punctuation`, and the block comment's matcher. Less's own: the line comment, `atrule`,
`selector`, `variable`, `mixin-usage`, `property`, `operator` and the insides of `atrule`,
`selector` and `variable`. No shared file changed.

## Prism quirks reproduced

- Comments are not greedy in Less (they are in neither CSS's copy nor Less's): a string that
  starts before a `/*` swallows the comment and Prism rematches.
- `//` after a backslash is no comment (`(^|[^\\])`), and a `//` at a fragment's start (after a
  token) is one only at the text's start: the lookbehind character has to be in the fragment.
- `atrule` and `selector` are lazy loops up to `\s*\{`; their units start with different
  characters (`(`, spaces, `@` for the selector's interpolation, anything else), so the loop has
  no choices and the first `{` the units reach ends it. A `)`, `{`, `}`, `;`, an unclosed or
  brace-holding parenthesis, or (in a selector) a `@` that isn't `@{name}` fails it.
- The selector has no lookbehind and its first unit takes any character but `{};` spaces and
  `@`: a `(` or `)` too (`(a {` is one selector), which the loop's units don't take alone.
- `mixin-usage` needs a `{` or `;` before (spaces between, line breaks too), a `.` or `#`, a
  `[\w-]` that isn't a digit, and then a `(` or `;` on the same line: the lazy `.*?` stops at the
  first one.
- `property` has no lookbehind: a start inside a run of names ends where the run does, so only
  the run's first character can match; `+_` is tried before `+`, before nothing.
- `variable` usage `@@?[\w-]+`: `@@@a` is `@` then `@@a`. In a selector, `@+[\w-]+` takes every
  `@`.

## Planted bugs

Each planted one at a time in `less.ts` and restored from a copy; the parity suite caught 10 of
12, and the other 2 are equivalent:

| Planted                                                                       | Result                                                      |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| lookbehind: line comment's `[^\\]` allowed one character before `from`        | caught (1 test)                                             |
| escape: `\//` counted as a comment                                            | caught (4)                                                  |
| line terminator: mixin-usage's `.*?` crossing line ends                       | caught (4)                                                  |
| backtracking: mixin-usage's lazy `.*?` taking the last `(`/`;` (greedy)       | caught (5)                                                  |
| at-rule's nested parentheses allowing a `{`                                   | caught (1)                                                  |
| selector variable: `@?` in place of `@+`                                      | caught (1)                                                  |
| selector's first unit taking `(` as a parenthesized group (the loop's choice) | caught (4)                                                  |
| ASCII-only `\s` in the variable declaration (U+00A0, U+2028 …)                | caught (3)                                                  |
| selector's failed-way walk stepping one character in place of one unit        | caught (5)                                                  |
| at-rule and selector sharing one memo (long inputs only)                      | caught (1), after adding long pieces                        |
| property: `+` tried before `+_`                                               | equivalent: with `+_` next, `+` is never followed by `\s*:` |
| the `{` check after mapping a memoized end back to the fragment               | equivalent: see below                                       |

The second equivalent one: `untilBrace` memoizes the at-rule's and the selector's loops on the
whole text (`located`), where a loop can stop before a `{` past the fragment. That needs a
fragment that ends in spaces right before a token starting with `{`, and no token before
`selector` in the grammar starts with one (comments, at-rules, urls, strings during a rematch).
The check stays: it is what makes the mapping right in general.

Case folding: Less's own patterns have no `i` flag (the reused CSS ones have, and are tested in
CSS's suite and again here).

## Growth

`scripts/growth.ts less`: 0 of 537 inputs grow faster than 8x. By hand (ours from `dist`, ms,
best of three; Prism with Obsidian's components):

| Unit repeated | ours 4k | ours 16k | ours 64k | Prism 4k | Prism 16k |
| ------------- | ------- | -------- | -------- | -------- | --------- |
| `a`           | 3.6     | 14.8     | 60.2     | 54.8     | 931       |
| `a b `        | 0.6     | 3.4      | 10.8     | 24.7     | 417       |
| `a:`          | 1.0     | 4.2      | 26.2     | 33.4     | 552       |
| `@a `         | 2.2     | 9.1      | 38.9     | 12.9     | 206       |
| `@@a`         | 2.0     | 8.4      | 40.3     | 14.9     | 216       |
| `/*a`         | 1.0     | 4.3      | 14.0     | 41.3     | 542       |
| `"/*`         | 5.7     | 14.8     | 66.7     | 35.9     | 573       |
| `'a`          | 1.3     | 3.1      | 18.8     | 34.4     | 639       |
| `a @{x}`      | 1.7     | 6.1      | 31.1     | 10.3     | 154       |

Prism is quadratic on all of these (its selector, at-rule, comment and string patterns scan to
the end from every start); ours is linear: the at-rule's and selector's loops are memoized on the
whole text (each match leaves a new fragment, so a memo on the fragment would die with it), the
selector skips starts whose loop begins on the way of a loop that already failed, and characters
are found by lookup (`nextOccurrence`, `nextLineEnd`). These are in `test/parity/less.test.ts`
(`growth`). Rematch cascades probed by hand (strings and comments opening each other: `"/*'`,
`'/*"`, `"/*"/*`, `'"/*`, `@a"/*`, `{.a"/*`, `url("/*'`, `a{'/*`, `"(/*\n`, unclosed
parentheses `@a (`, `@media (a`, `((`, …): linear, no case where Prism is linear and we aren't.

## Speed

`check-language` (90 files, 932,994 characters): cold ours 158.3 ms, Prism 138.6 ms; warm
ours 92.2 ms, Prism 77.9 ms (1.18x). Before the selector's failed-way skip, ours was 2.1x Prism
warm (every character of a declaration started a selector scan of up to 64 steps before the
memo applied). The rest is the engine (`matchGrammar`, `tokenizeText`) on CSS-heavy text with 17
token types.

## For a reviewer

- The corpus: this machine has few real Less files (16 rc-component styles from the pnpm store,
  lucide's icon font). The rest of the 90 are real CSS files from `/nix/store` (CSS is Less), for
  variety; Less-specific constructs (mixins, guards, interpolation, detached rulesets) come from
  the fuzz pieces more than from the corpus.
- `selector`'s skip relies on the loop having no choices: a way that failed fails from each of
  its positions. The planted walk bug is caught.
