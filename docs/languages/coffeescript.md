# coffeescript

`src/languages/coffeescript.ts`: prism-coffeescript.js as Obsidian loads it (Prism's id
`coffeescript`, alias `coffee`). It extends JavaScript as JavaScript is when it loads: Obsidian
loads it before js-extras, jsdoc and js-templates, so the effective grammar
(`scripts/dump-grammar.ts coffeescript 3`) has JavaScript's base patterns only: no `method`,
`imports`, `known-class-name`, `doc-comment`, `dom`, `console`, and JavaScript's keyword is
replaced by CoffeeScript's single list. `template-string` is deleted. It has no hook (the
js-templates hook checks `env.language`, which is `coffeescript`).

Reused from JavaScript (`jsMatchers`): hashbang, string-property, both class-name patterns, regex
(and its inside), function-variable, the four parameter patterns, constant, function, number,
literal-property, operator. Their regexes in CoffeeScript are JavaScript's base ones, and the
suite compares each with CoffeeScript's own copy. Only grammar objects are CoffeeScript's own:
Prism's `extend` deep-clones JavaScript, so `parameter`'s `inside` is CoffeeScript itself (the
clone's self-reference), not JavaScript; `function-variable` and `function` have no
`maybe-class-name` inside (js-extras adds it later, to JavaScript only). Inline JavaScript's
`script` is Obsidian's JavaScript (the full one: `insertBefore` updates the reference), which has
its own suite.

## Shared files changed

- `src/languages/javascript.ts`: `jsMatchers` also exports `classNameAfterKeyword`,
  `classNameBeforePrototype`, `parameterOfFunction`, `parameterBeforeArrow`, `parameterOfArrow`,
  `parameterOfMethod` and `literalProperty` (no behaviour change).
- `src/languages/registry.ts` (generated).

## Prism quirks reproduced

- `#(?!\{).+` (comment, also inside block regexes): needs at least one character on the line
  after `#`, so a `#` at a line end or at the end is no comment; `#{` never starts one, even
  without a `}` (it is not an interpolation either then). Not greedy: a comment inside a string
  is cut out by the string only because strings are greedy and come later (rematch).
- `###[\s\S]+?###`: the closing `###` starts at least four characters after the opening one, so
  `######` is no comment and `#######` is one. `\/{3}[\s\S]*?\/{3}`: `//////` is a block regex.
  Both are found as "first opener, first closer far enough after it": without a closer for the
  first opener, no later opener has one.
- Block strings `'''…'''` and `"""…"""` are lazy (the first closer at least three after the
  opener: `''''''` is one, `'''''` isn't). Inside `"""` only `#{…}`; inside `'''` nothing.
- Strings `'(?:\\[\s\S]|[^\\'])*'` span lines, and `\` escapes anything including a line
  terminator (`\` + CR LF escapes the CR only). A trailing `\` fails the string. If the first
  quote has no close, no later one does (each later quote was escaped in the first scan, and its
  scan continues from the same place), so the matcher gives up at once. Inline JavaScript's
  backticks have the same rule. Scans are memoized (`coffee-single`, `coffee-double`,
  `coffee-inline-js`) on the whole text (`located`), since inline JavaScript isn't greedy.
- `#\{[^}]+\}`: no nesting, the first `}` closes; `#{}` is none (and a later `#{` can still
  match with the same `}`).
- `property` `(?!\d)\w+(?=\s*:(?!:))`: starts at the first non-digit of a word (`1x:` gives `x`,
  `12:` nothing); `a::` is no property, `a ::` neither; `a :` across any whitespace, line breaks
  included. `class-member` `@(?!\d)\w+`: `@1` nothing.
- `keyword` comes after `property` and `constant`, so `yes:` is a property; `boolean` is never
  reached (`true`/`false` are keywords first), but its matcher is compared on its own.
- Inline JavaScript: ``^`|`$`` delimiters (the last backtick, also when it is the only
  character after `from`), and the rest as JavaScript.

## Planted bugs

Each bug was planted alone in a copy of `coffeescript.ts`, the suite run, and the file restored
from the copy (`cp`, checked with `cmp`):

| Bug                                                                        | Caught by                                                                                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `###…###`: closer searched from 3 after the opener (lazy `+?` minimum)     | `multiline-comment[0]`, random tokens, real files                                                            |
| comment: `#` before a line terminator accepted (`.+` line-terminator rule) | `comment[0]`, `block-regex > comment[0]`, random tokens                                                      |
| strings: `\` doesn't escape LF (escape rule)                               | `inline-javascript[0]`, `string[0]`, `string[1]` (after adding `'a\\\nb'` pieces), random tokens, real files |
| property: starts at a digit (`(?!\d)` edge)                                | `property[0]`, random tokens                                                                                 |
| property: `a::` accepted (lookahead `(?!:)`)                               | `property[0]`, random tokens, real files                                                                     |
| interpolation: `#{}` accepted (`[^}]+` minimum)                            | both `interpolation[0]`, random tokens                                                                       |
| fragment mapping: an end at the fragment's end rejected (`<` for `<=`)     | `inline-javascript[0]`, `string[0]`, `string[1]`, random tokens                                              |
| delimiter: `` `$ `` not at `from` (`last > from`)                          | `inline-javascript > delimiter[0]` (matcher comparison only)                                                 |
| scans memoized on the fragment instead of the whole text (no `located`)    | not caught: equivalent (only where the memo lives changes, not the result)                                   |
| `parameter[0]` (function) inside = JavaScript instead of CoffeeScript      | random tokens (after adding parameter pieces, below)                                                         |
| `parameter[1]` (before arrow) inside = JavaScript                          | random tokens, real files                                                                                    |
| `parameter[2]` (arrow) inside = JavaScript                                 | random tokens (after adding parameter pieces), real files                                                    |
| `parameter[3]` (method) inside = JavaScript                                | random tokens (after adding parameter pieces)                                                                |

The first round (before the `\`-newline pieces) caught the escape bug only through the token
comparisons; the pieces `'a\\\nb'`, `"a\\\nb"`, `` `a\\\nb` `` and `\\\n` were added for it.

A review round found the `parameter[0]` and `parameter[3]` plants surviving (and `parameter[2]`
caught by the real files only): no piece put a CoffeeScript-only token (`yes`, `isnt`, `@b`, a
`#` comment, `'''`) between a parameter's parentheses, where JavaScript's tokens differ. Pieces
such as `function (yes, @b) `, `m(isnt) {`, `foo (yes, @b) {`, `(yes, @b) =>` and `yes =>` were
added; all four parameter plants are now caught by the random-token tests.

## Growth

`scripts/growth.ts` (via check-language): nothing above 8x in the first run; the second run
listed 12 inputs at 8 to 10.5x with 6 to 9 ms at 16k. Measured again at 16k/64k/256k they are
linear (about 4 to 6x per 4x, 17 to 50 ms at 256k): timer and GC noise at a few milliseconds.
The final run (REVIEW) lists two inputs, both quote-mix cascades (recorded below):

| Input           | Ours          | Prism            | Ours at 4k / 16k / 32k |
| --------------- | ------------- | ---------------- | ---------------------- |
| `''''///'#{x}'` | 16.9x, 887 ms | 43.6x, 10,863 ms | 70 / 1,085 / 3,571 ms  |
| `""""'debugger` | 22.6x, 470 ms | 39.0x, 4,746 ms  | 33 / 410 / 1,653 ms    |

From 16k to 32k ours grows 3.3x and 4.0x for 2x the text: quadratic, like Prism's cascade
(which grows faster still).

After the review round (parameter pieces added), the growth search listed 8 inputs at 8.3 to
13.3x with 6 to 11 ms at 16k (`'s'`, `{'k': 1}`, `""`, `Foo`, `//$(a) ->`, `\r\n`, `**` and a
keyword-string mix). Measured again at 16k/64k/256k they grow 2.0 to 4.8x per 4x (43 to 152 ms
at 256k): linear, timer and GC noise.

Probed by hand (repeat units at 4k and 16k characters, best of three, ms):

| Unit             | Ours 4k | Ours 16k | Prism 4k | Prism 16k | Note                                     |
| ---------------- | ------- | -------- | -------- | --------- | ---------------------------------------- |
| `"'`             | 170     | 3,260    | 1,415    | 72,860    | rematch cascade (recorded, below)        |
| `'"`             | 173     | 2,976    | 1,394    | 68,380    | same                                     |
| `'''"`           | 45      | 809      | 240      | 11,048    | same                                     |
| `"""'`           | 44      | 744      | 335      | 15,311    | same                                     |
| `'"""`           | 48      | 799      | 325      | 15,232    | same                                     |
| `"'''`           | 55      | 1,297    | 414      | 11,415    | same                                     |
| `'''"""`         | 18      | 291      | 112      | 4,941     | same                                     |
| `'\n"` ¹         | 96      | 1,118    | 402      |           | same (review round)                      |
| `"/a/'`          | 54      | 757      | 239      | 8,852²    | same (review round)                      |
| `"""'''`         | 24      | 438      | 142      |           | same (review round)                      |
| `"#{'`           | 80      | 1,420    | 1,036    |           | same (review round)                      |
| `"""'"`          | 183     | 3,001    | 1,120    | 56,021    | same                                     |
| `` `' ``         | 1.6     | 5.3      | 9.6      | 77        | linear (growth test)                     |
| `` `\ ``         | 1.0     | 2.2      | 4.8      | 77        | linear (growth test)                     |
| `///'`           | 3.4     | 12.6     | 13.8     | 163       | linear (growth test)                     |
| `"""` + backtick | 0.8     | 3.4      | 5.0      | 40        | linear (growth test)                     |
| `1a`             | 0.6     | 0.7      | 35       | 590       | linear (growth test): Prism's `property` |
| `1x:''''`        | 4.3³    | 8.5³     | 18.5³    | 239³      | ³ at 16k and 64k; linear (growth test)   |

¹ the four characters `'`, `\`, `n`, `"` (a backslash, not a line feed). ² the reviewer's
measurement; the other Prism cells at 16k were not measured (Prism is already slower at 4k).

Also linear for both: `'#`, `###'`, `"###`, `#{"`, `"#{`, `'\\`, `a:"`, `'/x/`, `` `#  ``,
`'''#`, `###"""`, `'''\`, `"""#{`, `#{a`, `@`, `@1`, `a::`, `(a`, `function(`, `a =>`, mixed
quote/backtick triples, `'''''`, `"""""`.

**Recorded, not fixed: quote mixes** (`"'` and the like, with block strings too). Each string
of one quote kind swallows the other kind's tokens, every greedy match makes Prism rematch the
earlier patterns over the rest, and the cascade is O(n) steps over O(n) nodes. Prism grows
about 50x for 4x the text (cubic-ish: 73 s at 16k characters), ours about 17 to 19x
(quadratic: 3.3 s at 16k). A CPU profile of ours at 8k: ~80% in `matchGrammar` (the engine's
node walk, `core/tokenize.ts`), matchers a few percent (`nextOccurrence` lookups). The
matchers are linear; the rest is Prism's algorithm itself, the same kind as SQL's and
JavaScript's known cascades. Making it linear would need a single-pass CoffeeScript stage that
reproduces the cascade's result.

## Speed

check-language, 348 real files (257,600 characters), final run:
`"coldMs":{"ours":79,"prism":60.8},"warmMs":{"ours":29.7,"prism":29.5},"warmRatio":1.01`
(earlier runs: warm ratio 0.99, 0.99, 1.01). The two growth REVIEW inputs measured 17.2x and 19.5x
in this run (Prism 41.1x and 45.1x).

## For a reviewer

- The corpus is RosettaCode's 293 solutions, Prism's 7 fixtures and 48 local files (bottleneck,
  pretty-error, netmask, utila, chroma-js, xmlbuilder, …: most from `node_modules` folders under
  `~/Repos` and `~/.cache`, deduplicated by content). `test/corpus/github.json` has no
  CoffeeScript files; real-world CoffeeScript beyond these is thin.
- The quote-mix cascade above is the one superlinear input left.
