# actionscript

`src/languages/actionscript.ts`: prism-actionscript.js as Obsidian loads it. It extends JavaScript
(`Prism.languages.extend("javascript", ...)`) as JavaScript is when it loads: before js-extras,
jsdoc and js-templates change JavaScript, so there are no doc comments, methods, imports,
tagged templates, `known-class-name`, `spread`, … (`scripts/dump-grammar.ts actionscript 3`). It
replaces `keyword` (one pattern, no lookbehind or lookaheads) and `operator`, deletes `parameter`
and `literal-property`, and, as markup is loaded before it in Obsidian's order, inserts `xml`
before `string` with `inside: Prism.languages.markup` (the full markup: `style` and `script`
included). No hook. Prism knows it only as `actionscript`.

## Reused from JavaScript and markup

Every pattern except `xml`, `keyword` and `operator` is JavaScript's (from `jsMatchers`, which
already exported all of them): comments, hashbang, template strings with interpolations,
`string-property`, `string`, both `class-name` patterns, `regex`, `function-variable`,
`constant`, `boolean`, `function`, `number`, `punctuation`. The grammar objects are
ActionScript's own (as TypeScript does): `extend` clones JavaScript, so the template
interpolation's `rest` is ActionScript itself, and `function` / `function-variable` have no
`maybe-class-name` inside (js-extras adds that to JavaScript later). The `xml` token's inside is
`markup` from `markup.ts` (the same object Prism's grammar points to). No shared file changed
apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`class-name.alias = 'function'` does nothing**: JavaScript's `class-name` is an array of two
  patterns, so the line sets a property on the array, which Prism ignores. Class names have no
  alias (the dump shows none).
- **XML literals** (`(^|[^.])<\/?\w+(?:\s+[^\s>\/=]+=("|')(?:\\[\s\S]|(?!\2)[^\\])*\2)*\s*\/?>`,
  lookbehind, not greedy): a tag needs a `\w` name right after `<` or `</` (`< a>`, `</>`, `<é>`
  are none), attributes only in the `name="value"` / `name='value'` form (`<a b>`, `<a b=c>`
  fail the whole tag, as does an attribute without a space before it: `<a b="c"d="e">`), values
  may span lines and hold `>` and the other quote, a backslash escapes anything (`\"` stays in
  the value; a backslash at the end leaves it unclosed). Not after a `.` (`Vector.<int>` is no
  XML; `x.<a>` neither). The lookbehind `^` is the fragment's start (not greedy), so a tag right
  after a token (a string, a comment) still matches. No quantifier has a choice that matters
  (names, spaces and attribute names each stop at a character the next part can't start with,
  and the tail `\s*\/?>` can't start where an attribute does), so the first parse decides.
  Only opening/closing tags are matched, one at a time: the text between them is ActionScript
  again.
- **Operators** (`\+\+|--|(?:[+\-*\/%^]|&&?|\|\|?|<<?|>>?>?|[!=]=?)=?|[~?@]`): `++` and `--` take
  no `=` (`++=` is `++` then `=`), `===` and `!==` are one token, `====` is `===` then `=`, `@`
  is an operator, `:` and `.` are punctuation (JavaScript has `:`, `=>`, `...`, `?.`, `??`, `**`
  as operators; here `=>` is `=` then `>`).
- **Keywords**: one word list with `\b` on both sides (`each`, `dynamic`, `final`, `include`,
  `internal`, `native`, `override`, `use`, `is`, …; `get`/`set` with no lookahead; no
  `undefined`, `let`, `await`, `yield`, `export`). `catch` after `}` is just the keyword.

## Planted bugs

Each bug was planted alone in a copy of `actionscript.ts`, the suite
(`test/parity/actionscript.test.ts`) run, and the file restored from the copy (`cp`):

| Bug                                                                       | Caught by                                                  |
| ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| lookbehind edge: a tag after `.` accepted                                 | `xml[0]`, random tokens (all three), real files            |
| escape rule: a backslash in an attribute value is an ordinary character   | `xml[0]`, random tokens (all three)                        |
| whitespace rule: attribute spacing takes only ASCII space, tab, LF (`\s`) | `xml[0]`, random tokens with other whitespace, long random |
| backtracking/alternation: `>>>` not taken (`>>?` only)                    | `operator[0]`, random tokens (all three), real files       |
| both quote kinds share one attribute-value memo                           | random tokens (all three), after adding the long pieces    |
| `/` accepted in an attribute name (`<a x/="v">` becomes XML)              | `xml[0]`, random tokens (all three), after adding pieces   |
| whitespace skipped after the self-closing `/` (`<a/ >` becomes XML)       | `xml[0]`, random tokens (all three), after adding pieces   |
| tag name also takes `-` (`<a-b>` becomes XML)                             | `xml[0]`, random tokens (all three), after adding pieces   |

The shared-memo plant survived at first: a memoized scan looks up and records positions only
after 64 steps, so it needs a long value of one quote kind inside a long value of the other.
Three long pieces (`<a b="…<c d='…' >"z`, its mirror, and one with escaped quotes) were added; it
is caught with them, and the suite is green without the plant.

A review planted three more. The first two survived the whole suite and the third was caught only
by "random input with other whitespace": no piece put `/=` after an attribute name, `/` then
whitespace before `>`, or a non-word character right after the tag name. The pieces `<a x/="v">`,
`<a b/='c'>`, `<a b/c="d">`, `<a/ >`, `<a / >`, `<a b="c"/ >`, `<a/\n>`, `/ >`, `<a-b>`,
`<a-b c="d"/>`, `<a.b c="d">`, `<a$b>` and `<a#b>` were added. Each of the three plants now fails
`xml[0]` and all three random-token tests, and the suite is green without them. (The matcher
itself was right on all of these inputs: they are no XML in Prism either.)

## Growth

`check-language` growth search: 0 of 721 inputs above 8x (the first run flagged four inputs at
8.5x to 12.4x with times of 5 to 10 ms; at 16k → 256k characters each grows like Prism, about 4x
per 4x, e.g. `const MAX:uint = 0xFF;\n` ours 4.1 → 50.7 ms, Prism 1.0 → 45.1 ms: noise).

Probed by hand (repeated at 4k and 16k characters, against Prism): unclosed attribute values of
either quote, values of one quote after the other, an XML tag next to string, comment, regex
and template openers (`"<a>`, `<a b="/*`, `<a b="//\n`, `/<a b="/ `, `x.<a>"`, `"//"; `): all
linear.

The attribute value scan is memoized on the whole text (`located`, one memo per quote), as the
pattern runs on fragments that the greedy patterns keep cutting. It isn't needed for linearity
on any input found (each value's scan ends at the next opener of its quote kind, so the scans
don't overlap), but it costs nothing on short values.

**Known quadratic: the template/string cascade of JavaScript.** A backtick and a quote repeated
(`` `" ``, also `` `<a b=" ``, `` `x" ``, and with either quote kind or order: `` `' ``, `` '` ``,
`` "` ``, `` `<a b=' ``, `` <a b="` ``, `` `'<a b=" ``) is the same rematch cascade as in JavaScript
and TypeScript (each greedy string swallows the template after it, each template rematch
re-cuts the strings). Prism is worse than quadratic on it; ours is quadratic, as our JavaScript
and TypeScript are on it (their single-pass stage gives up there):

| Input               | 2k: ours / Prism | 4k: ours / Prism  | 8k: ours / Prism  |
| ------------------- | ---------------- | ----------------- | ----------------- |
| `` `" ``            | 22 ms / 122 ms   | 82 ms / 645 ms    | 336 ms / 4,371 ms |
| `` `<a b=" ``       | 2.5 ms / 9.2 ms  | 9.3 ms / 53 ms    | 35 ms / 334 ms    |
| JavaScript `` `" `` | 37 ms / 283 ms   | 141 ms / 1,591 ms | 574 ms / 9,980 ms |

The other quote kind and the reversed orders, measured later (same process, one run each):

| Input          | 2k: ours / Prism | 4k: ours / Prism | 8k: ours / Prism  |
| -------------- | ---------------- | ---------------- | ----------------- |
| `` `' ``       | 48 ms / 455 ms   | 163 ms / 889 ms  | 519 ms / 5,144 ms |
| `` '` ``       | 31 ms / 141 ms   | 131 ms / 738 ms  | 430 ms / 4,740 ms |
| `` "` ``       | 32 ms / 115 ms   | 111 ms / 785 ms  | 468 ms / 4,987 ms |
| `` `<a b=' ``  | 12 ms / 10 ms    | 17 ms / 80 ms    | 91 ms / 360 ms    |
| `` <a b="` ``  | 4.5 ms / 10 ms   | 16 ms / 58 ms    | 78 ms / 378 ms    |
| `` `'<a b=" `` | 9.2 ms / 16 ms   | 21 ms / 81 ms    | 90 ms / 463 ms    |

A reviewer measured `` `" `` at 16k and 32k: 2,635 / 10,744 ms ours (JavaScript's: 4,105 /
16,264 ms); the single-quote and reversed forms are about 3 s at 16k ours, Prism above 3 s
already at 16k for the `` `<a b=' `` forms.

No `growth()` cases: no superlinear input was fixed (the cascade above is not linear, so it
can't be one).

## Speed

From `check-language` (136 files, 90k characters; same process, alternating):
`{"coldMs":{"ours":27.7,"prism":17.9},"warmMs":{"ours":6.5,"prism":5.9},"warmRatio":1.11}`.

## For a reviewer

- Real code is thin: RosettaCode's 134 ActionScript solutions and Prism's 2 fixtures; no
  ActionScript files on this machine (`*.as`, `*.as3`, `*.mxml` under `/nix/store`,
  `/usr/share`, `~`), and `test/corpus/github.json` lists none. `test/corpus/actionscript.txt`
  only says so.
- The template/string cascade above stays quadratic (Prism's is worse); fixing it is the
  JavaScript family's single-pass work, not this language's.
