# nginx

`src/languages/nginx.ts`, from `prism-nginx.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (greedy), `directive` (greedy; inside: `string` (greedy;
inside: `escape` alias `entity`, `variable`), `comment` (greedy), `keyword` (greedy), `boolean`,
`number`, `variable`), `punctuation`. The two `variable` patterns are one regex object in Prism and
one pattern object here.

## Prism quirks reproduced

- **No `m` flag anywhere**: `^` is the start of the text (of the directive's text inside it). A
  greedy `^…` only matches when the search starts at 0: `keyword` (`^\S+`) is the directive's
  first run of non-whitespace, and a top-level `#` at the very start is a comment without a
  character before it.
- **`comment`'s lookbehind is `[\s{};]`**, so `a#b` is no comment but `;#b`, `{#b`, `}#b` are.
  Inside a directive the comment needs whitespace before it (`(\s)#.*`). `.*` stops at every line
  terminator (U+2028 and U+2029 too).
- **`directive` is a lazy loop with a lookahead**: `(^|\s)\w(?:…)*?(?=\s*[;{])`. It ends before
  the whitespace in front of the first `;` or `{` it reaches (`autoindex  on ;`: the directive is
  `autoindex  on`). Each alternative of the loop starts with a different character and matches
  in one way only (whitespace is taken whole, and a `#` after it takes the rest of the line), so
  the loop is a walk that ends at the first position where the lookahead holds, or fails: at a
  `}`, at the end of the text, at an unclosed string, or at a `\` before a line terminator or at
  the end. A failed start is followed by the next word that has whitespace before it.
- **`directive` swallows comments**: whitespace then `#…` inside the loop takes the rest of the
  line, so `a #c\n b;` is one directive (the top-level comment token that was there is swallowed,
  Prism's greedy rematch), and inside it `#c` is a comment again (`(\s)#.*`).
- **Quoted strings need their closing quote and may span lines**; `\` takes any character but a
  line terminator, so `"a\` + line break + `"` is no string (and fails the directive walk).
- **`string`'s lookbehind `((?:^|[^\\])(?:\\\\)*)`**: a quote counts only after an even run of
  backslashes, and the character before that run (or the start of the text) has to be at the
  search's start or later. Quotes in order give the matches' starts in order.
- **`variable`** (`i` flag, no `u`): `$` + a word character + `[a-z\d]*` (ASCII letters of both
  cases, no `_`), then optionally `_` and a run that excludes control characters, whitespace,
  quotes, `\`, `(`, `)` and `$` (`$http_x_y.z/w` is one variable); or `${…}` with at least one
  character, none of `}`, whitespace, quotes, `\`. `$` + anything else is no variable.
- **`boolean` and `number` need whitespace before them and whitespace or the end after them**
  (`(?!\S)`): `on;` can't occur in a directive (it ends before `;`), but `onx` and `1x2` are
  neither. `number` is `\d+[a-z]*` with ASCII letters of both cases (`10M`, `65s`).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                           | Caught by                                                                |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| the lazy loop ends after the whitespace before `;` instead of before it (backtracking choice) | `directive[0]`, random input (both kinds), long input, real files        |
| `string`'s lookbehind character may lie before `from` (lookbehind edge)                       | `directive > string[0]`, random input (both kinds), long input, files    |
| a `\` in a quoted string also takes a line terminator (escape / line-terminator rule)         | `directive[0]`, `directive > string[0]`, random input, long input, files |
| `variable`'s `[a-z\d]` without the `i` flag's upper case (case folding)                       | both `variable[0]`, random input, long input, real files                 |
| comments end only at `\n` (U+2028, U+2029 and `\r` not line terminators)                      | `comment[0]`, `directive > comment[0]`, random input (both kinds)        |
| whitespace in the loop doesn't take a following `#…` as a comment                             | `directive[0]`, random input (both kinds), long input, real files        |
| `comment`'s lookbehind character may lie before `from`                                        | `comment[0]`, `directive > comment[0]`                                   |
| one memo for double- and single-quoted strings                                                | long random input (after adding pieces with 40-escape runs)              |

The last one survived at first: a string's scan is remembered only after 64 steps, and with a
run of other characters taken as one step only long runs of escapes get there. The pieces now
have `"'` / `'"` followed by 40 escapes, where a double-quoted scan that fails and a
single-quoted scan cross the same positions.

## Growth

`check-language`'s growth search: 0 of 515 inputs grow faster than 8x. Prism is quadratic
wherever `directive` can start at many words without a `;` or `{` ahead, or with an unclosed
string, a `}` or a `\` + line break on the way: each start's lazy loop runs to the failure before
the next word is tried (not a rematch cascade: one regex search). Ours memoizes the walk by
position (`nginx-directive`) and quoted strings by position and quote (`nginx-dq`,
`nginx-sq`); the walk takes a run of plain characters, or of a string's other characters, as one
step. Repeat units probed by hand (best of 3, ms; machine under load from other jobs, so single
numbers are noisy):

| Unit          | Ours 4k / 16k / 64k / 256k | Prism 4k / 16k / 64k  |
| ------------- | -------------------------- | --------------------- |
| `a b `        | 1.99 / 7.59 / 26.4 / 284.5 | 21.5 / 374.5 / 5790.9 |
| ` a"`         | 2.83 / 13.2 / 64.9 / 340.6 | 18.6 / 303.1 / 6205.5 |
| ` a'`         | 2.78 / 12.8 / 53.2 / 263.5 | 18.3 / 293.4 / 7055.1 |
| ` a\`         | 0.98 / 4.57 / 18.5 / 89.2  | 8.34 / 128.9 / 2247.9 |
| ` a #c\n`     | 1.92 / 5.70 / 23.4 / 115.4 | 6.76 / 106.8 / 1727.9 |
| `a b #c;\n`   | 1.75 / 5.74 / 25.4 / –     | 10.2 / 170.0 / 2508.2 |
| ` on`         | 1.39 / 5.15 / 22.0 / 98.7  | 13.6 / 218.6 / 3612.6 |
| ` 1`          | 1.80 / 8.01 / 30.0 / 141.2 | 21.1 / 350.7 / 5521.5 |
| ` a "#\n`     | 0.93 / 3.88 / 17.4 / 164.6 | 4.88 / 77.4 / 1372.4  |
| `a #c\n b;`   | 4.67 / 2.82 / 16.6 / 120.5 | 3.78 / 2.66 / 17.7    |
| `a #c\n b;x#` | 0.53 / 2.51 / 13.9 / 88.9  | 0.47 / 1.93 / 19.4    |
| `a '\n#'\n`   | 1.96 / 7.46 / 27.3         | 6.93 / 81.3 / 1409.1  |
| `a "b" #c\n`  | 0.83 / 3.67 / 17.8         | 3.74 / 59.4 / 1042.2  |
| ` x "$a\"`    | 0.96 / 2.98 / 14.1         | 3.19 / 53.9 / 857.0   |

From 256k to 1M characters ours grew 2.1x to 4.5x on the units that looked uneven between 64k and
256k (`a #c\n b;`, ` a'`, ` a "#\n`, `${a`, ` a }`): garbage collection and allocation, not a
scan. Rematch cascades (a directive swallowing a comment, then the comment pattern searched
again; string openers mixed with comment openers and unclosed strings of both kinds) were probed
by hand with the units above and others (`x "#\n;`, `a #'\n'#\n;`, `a\\\n#`, ` a #"\n";`): none
is superlinear for ours, and Prism is linear on the cascade-only ones. The first eight units are
`growth` cases in `test/parity/nginx.test.ts`; without the directive memo they fail.

## Speed

From `check-language` (63 corpus files, 668,225 characters):
`warmMs {"ours":18.3,"prism":16.5}`, ratio 1.11; cold 45.5 ms against 36.2 ms (an earlier run:
1.15). The first version
stepped one character at a time through `memoized` (2.26x); taking runs of plain characters (and a
string's other characters) as one step brought it to 1.11x to 1.15x.

## For a reviewer

- The corpus is thin on real nginx: this machine has one nginx site config
  (`docker/nginx/default.conf` in an Emacs package), nginx's `mime.types` (mailcap, distinct
  copies) and an `ircd.conf` with the same braces-and-semicolons syntax. The rest are NixOS's nginx
  modules and tests (`.nix` files full of embedded nginx configuration in `''…''` strings, plus
  Nix's own `name = value;` and `{ }`, which exercise every pattern) and Erlang inets' three
  example server configs (Apache-style directives, `#` comments, no braces). Prism's tokens are compared on all of them, as for any file.
- The directive walk's claim that no step has a second choice (so a failure at any point fails the
  start) is argued in the comment above `directiveEnd`; the parity suite's `directive[0]`
  comparison is the check.
