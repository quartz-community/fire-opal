# Jolie

`src/languages/jolie.ts`, from `prism-jolie.js` (Prism id `jolie`; `extend('clike', …)` then
`insertBefore('jolie', 'keyword', …)`; no other component changes it, no hook). Token types in
Obsidian's order: `comment` (clike's block and line comments, greedy: `clikeMatchers`), `string`
(greedy), `class-name`, `aggregates` and `redirects` (with inner grammars), `property`, `keyword`,
`boolean` (clike's), `function`, `number`, `operator`, `punctuation`, `builtin`. Only the comments
and the string are greedy, so every rematch retries those two.

## Prism quirks reproduced

- **Strings**: only `"`, with `(^|[^\\])` before the quote (a `\"` starts none; the character
  before must be at or after the search start). A backslash escapes any character, a line break
  too, and line breaks don't end a string: an unclosed `"` simply isn't one (the next quote is
  tried). The body scan is memoized (`jolie-string`). Once a quote's string is unclosed, no
  later quote can start one (each was taken by a backslash before it, which the lookbehind
  rejects), so the search stops there.
- **`class-name`**: the word after `as`, `courier`, `embed`, `in`, `inputPort`, `outputPort`,
  `service` (whole words: `inn`, `asx` aren't) or after `@`, with only spaces and tabs between
  (`as\nFoo` is none). So `println@Console` gives `Console` a class name (and `println` is a
  `function`, `@` an operator), and `in` before a name makes it a class name too.
- **`aggregates`** / **`redirects`**: after `Aggregates` / `Redirects` (a word start; no `\b`
  needed after, the `\s*:` needs a space or colon anyway), any whitespace, `:`, any whitespace,
  then a comma-separated list of `\w+(?:\s+with\s+\w+)?` / `\w+\s*=>\s*\w+`. The regex's one way
  through: as many `item ,` as are followed by another whole item, then that item; a trailing
  `, ` or an incomplete item after a comma is left out (`Aggregates: A, ` is `A`;
  `Redirects: A => B, C` is `A => B`). `with` needs whitespace after it (`A withx B` is `A`), and
  `A with ` alone is `A`. Line breaks count as whitespace here (unlike `class-name`'s blanks).
  Inside: `with` keyword, words class names, `,` punctuation, `=>` operator.
- **`property`**: a whole word out of the list followed by blanks (space or tab only) and `:`
  (`Location\n:` isn't, `Locations:` isn't).
- **`function`**: `\b[a-z_]\w*` (ASCII case ignored) followed by blanks and `@` or `(`: only a
  whole word that starts with a letter or `_` (`9h(` is none).
- **Numbers**: `\b\d+(?:\.\d*)?` or `\B\.\d+`, optional exponent, optional `l`/`L`. No `\b` after:
  `3l1` is `3l` then the rest of the word is nothing; `1.` and `1.l` are numbers; `1el` is `1`;
  no hex (`0x1F` is `0`).
- **Operators**: a single `&` and `~` are none; `->`, `--`, `-=`, `<<`, `@`, `|`, `||` are.

## Planted bugs (recipe step 5)

The last two survived a first suite (no piece had whitespace inside `=>` after `Redirects:`, or
`with` in another case after `Aggregates:`); the pieces `Redirects: A = > B`,
`Redirects: A =⏎> B, C => D`, `= >`, `Aggregates: A With B`, `Aggregates: A WITH B, C` and
` With B` now catch them. An independent review also planted U+00A0 in class-name's blanks,
`[ \t]*` before the list colon, class-name giving up after a first failed candidate, `.5`
without an exponent, and a function name starting with a digit: all caught.

Each planted alone (from a saved copy, restored with `cp`), all caught:

| Bug                                                                     | Caught by                           |
| ----------------------------------------------------------------------- | ----------------------------------- |
| `A with ` (incomplete with-group) fails the item instead of giving back | `aggregates[0]`, random input (all) |
| string's lookbehind character accepted before the search start          | `string[0]`, random input (all)     |
| a backslash doesn't escape `\n` (string ends unclosed there)            | random input (all kinds)            |
| `l` suffix only lower case (case folding)                               | `number[0]`, random input (all)     |
| property's `[ \t]*` lookahead accepts any whitespace (line terminators) | `property[0]`, random input (all)   |
| redirect item without `=>` taken as a word (backtracking)               | `redirects[0]`, random input (all)  |
| `1.` needs a digit after the dot                                        | `number[0]`, random input (all)     |
| class-name keyword without `\b` before it                               | `class-name[0]`                     |
| redirect's `=>` accepted with whitespace between `=` and `>`            | `redirects[0]`, random input (all)  |
| aggregates' `with` matched ignoring case (`With`, `WITH`)               | `aggregates[0]`, random input (all) |

## Growth

- **Fixed**: `3l` repeated (one long word): the number matcher scanned to the word's end before
  checking its first character, and a number matches at the start of each new fragment, so each
  match cost the rest of the word (growth search: 14.5x to 16.1x for `3l`, `4L`, `3l1`; Prism
  under 4.1x). It now skips the word only after a failed start. In `test/parity/jolie.test.ts`
  with the string/comment cascades where ours is linear and Prism isn't (`"//"; `, `"/*"//`,
  `"\`).
- **Quadratic as in Prism** (its rematch cascade, not fixed): comments and strings that each
  swallow the other's opener, so every greedy match swallows a token and the rematch retries the
  rest. Times on a busy machine, ours / Prism (ms):

  | Unit repeated | 16k       | 64k           |
  | ------------- | --------- | ------------- |
  | `/*/*"a`      | 97 / 80   | 1,643 / 1,407 |
  | `/*a"/*`      | 130 / 139 | 3,579 / 6,130 |
  | `//"⏎/*`      | 444 / 247 | 7,014 / 6,144 |
  | `"/*/*`       | 163 / 145 | 2,849 / 2,611 |

  The same kind as JSON's `/*/*"a` (AGENTS.md, known cases); removing either `comment` or
  `string` from Prism's grammar makes it linear (measured). Probed by hand: string openers mixed
  with block and line comment openers, unclosed ones, escaped quotes, `Aggregates: "`, `@"`; the
  rest are linear for us. `"/*/*` (each `/*/` a closed block comment, each `"` closing the
  previous string) was found later by an independent review: about 55 more units (mixed
  openers, unclosed constructs, list and keyword repeats) were linear apart from the four in
  the table.

- **Growth search noise**: a second `check-language` run (load average 30 to 37) flagged 8 inputs
  at 8.4x to 17.3x, all at 5 to 9 ms. Measured again at 16k, 64k and 256k characters each grows
  4x to 6x per 4x (e.g. `Redirects: …` 23 / 11 / 65 ms, `"\embed Svc as S⏎//` 22 / 23 / 31 ms):
  timer and load noise, not superlinear. One real cost among them: `"\` repeated (one unclosed
  string, every later quote escaped) was 20x slower than Prism (scanning each later quote);
  the search now stops after an unclosed string (256k: 35 ms, Prism 3 ms; the rest is the memo's
  bookkeeping on the one long scan).

## Corpus

No Jolie files on this machine and none on RosettaCode: the corpus is the 103 GitHub files in
`test/corpus/github.json` plus Prism's fixtures (111 files in all per `check-language`).

## Speed

`check-language` (final run): 111 files, 345,292 characters; warm 15.4 ms ours vs 9.6 ms Prism
(1.6x); cold 53.3 vs 30.9 ms. Growth search: 0 of 634 inputs above 8x.
