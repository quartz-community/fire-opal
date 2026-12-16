# c

`src/languages/c.ts`: prism-c.js as Obsidian loads it. Prism knows it only as `c`, and it has no
hook. C extends clike, and it is the base of C++ and Objective-C, so its matchers are exported as
`cMatchers` (with `charEnd` and `macroBodyEnd`, the character-constant and macro-body scans).

## Obsidian's grammar is not prism-c.js alone

Two components loaded after C insert token types into it (`scripts/dump-grammar.ts c 3`):

- prism-opencl.js inserts its host API before `keyword`: `type-opencl-host` (alias `keyword`),
  `boolean-opencl-host` (`boolean`), `constant-opencl-host` (`constant`) and
  `function-opencl-host` (`function`). So `cl_int`, `CL_TRUE`, `CL_SUCCESS` and `clFinish` are
  highlighted in plain C.
- prism-cilkc.js inserts `parallel-keyword` (alias `keyword`) before `function`: `cilk_for`,
  `cilk_spawn`, `cilk_sync`, `cilk_scope`, `cilk_reducer`.

prism-c.js deletes clike's `boolean`, so `true` and `false` get no token. Only clike's
`punctuation` survives unchanged; C reuses its matcher (`clikeMatchers.punctuation`) and the
string body scan (`quotedEnd`, whose `"` branch is exactly C's string). No other file changed for
that.

The seven word patterns (`\b(?:…)\b`, every alternative made of word characters only) are
expanded into word lists by `scripts/c-words.ts` from the oracle's regexes, into
`src/languages/c-words.ts` (generated; the script checks each word against the regex). Such a
pattern matches a whole word exactly when the word is in the list. The four opencl patterns
(105, 2, 425 and 110 words) use a set and jump to their prefix (`cl_`, `CL_`, `cl`); the C
keywords, constants and cilk keywords use `words()`.

## Prism quirks reproduced

- `comment` is one greedy pattern for both kinds, without clike's lookbehind: `\//` and `://`
  start comments. A line comment continues over a backslash and a line break (`\r\n`, `\r` or
  `\n`), and a backslash takes nothing else, so `\\` + LF continues it too (the second backslash
  takes the line break). U+2028 and U+2029 don't end it. A block comment is unclosed to the end
  of the text (`$` without `m`).
- `char` (`'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n]){0,32}'`): at most 32 units, an escape being one.
  `'` followed by 33 characters and a quote is no char (the quote then starts its own search).
  Units never start with `'`, so backtracking never finds another closing quote.
- `macro` (`(^[\t ]*)#\s*[a-z]…`, flags `im`): only tabs and spaces may precede `#` on its line
  (`^` after `\n`, `\r`, U+2028 and U+2029); `\s*` after `#` crosses lines (`#` LF ` define D` is
  a macro); the letter is ASCII either case. The body runs to an unescaped `\r`/`\n`, takes a
  closed `/* … */` across lines, and stops before an unclosed `/*` and before a backslash at the
  very end. A backslash takes any character, so `\/*` opens no comment.
- Inside a macro, `^` (no `m`) is the start of the piece being matched: `string[0]` (the
  `<path>` of `#include`, case-sensitive `include`), `macro-name` (`define` in any case, the
  name with and without `(` right after it), `directive` (lower case only: `#If X` gets a
  `directive-hash` but no `directive`) and `directive-hash` only match at the start of the
  macro, or of what is left between tokens. After `#else` the rest `#else…` starts with `#`
  again, so `directive-hash` matches it there too.
- `expression` (`\S[\s\S]*`) is C again: a macro whose expression starts with `#` and a letter
  is a macro inside it (`#a #b #c …` nests one level per `#`). Prism recurses as deep, and runs
  out of stack; ours doesn't (see "Stack depth").
- `class-name`, first alternative: `enum`/`struct` need `\b` before them but none after, then
  `\s+`. With `__attribute__((`, the lazy `[\s\S]*?` stops at the first `))` that `\s*` and a
  word character follow, across lines and to the end of the text; if there is none, the group
  is skipped and the name is `__attribute__` itself. The second alternative
  (`\b[a-z]\w*_t\b`) needs a lower-case first letter and the whole word to end in `_t`
  (`size_t`, not `Foo_t`, not `x_t1`).
- `function` (`\b[a-z_]\w*(?=\s*\()`, `i`): spaces and line breaks may come before the `(`; a
  word starting with a digit (`1a(`) gets nothing.
- `number` (`i`): no `\b` after it, so `0x1g` is `0x1`, `0xg` and `0x` are `0`, `0x1.` and
  `0x.8` are hex, `0x1p` is `0x1` (an exponent needs digits), and `[ful]{0,4}` takes up to four
  suffix letters in either case (`10fffff` is `10ffff`). `0x1e+5` is `0x1e`: hex has a `p`
  exponent only.
- `operator`: `->`, `::`, `>>=`, `<<=` are one token; `:=` is `:` and `=`.

## Planted bugs

Each bug was planted alone in a copy of `c.ts` (saved first, restored from the copy). The suite
(`test/parity/c.test.ts`) caught each one on the first run:

| Bug                                                                                      | Caught by                                         |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------- |
| char: a quote accepted after 33 units (the `{0,32}` bound, backtracking)                 | `char[0]`, `macro > char[0]`, random tokens       |
| macro: the lookbehind's line start may lie before `from` (lookbehind edge)               | `macro[0]`                                        |
| line comment: a backslash before `\r\n` leaves the `\n` unescaped (escape rule)          | `comment[0]`, `macro > comment[0]`, random tokens |
| macro-name: `define` matched case-sensitively (case folding)                             | `macro-name[0]`, `macro-name[1]`, random tokens   |
| macro: `^` holds only after `\n` (line terminators `\r`, U+2028)                         | `macro[0]`, random tokens                         |
| class-name: the lazy attribute body stops at the first `))` (lazy backtracking)          | `class-name[0]`, random tokens                    |
| number: suffix letters lower case only (case folding)                                    | `number[0]`, random tokens, real files            |
| attribute: a close found on the whole text counts though its name lies past the fragment | random tokens (short and long)                    |
| line comment and macro body share one memo                                               | long random tokens                                |
| class-name: `))`, a line break, then a name is not the attribute's close (`\s*` and LF)  | `class-name[0]`, random tokens (short and long)   |

The class-name bug survived a first version of the pieces (found by review): no piece had `))`
followed directly by a line break and a name. `struct __attribute__((a))` LF `b`,
`enum __attribute__((x))` LF `  y {` and their CRLF and tab variants now cover it.

The attribute and memo bugs exercise the text index: the attribute close is memoized on the text the fragment
is part of (see "Growth"), and a macro's expression is such a fragment, whose `))` may have its
name on the next line, outside the macro.

## Growth

The growth search (`scripts/growth.ts c`, 753 inputs; an earlier piece list gave 1,147: it samples
pairs and triples of pieces, so the count follows the pieces) and probes by hand (units mixing
string, char and comment openers, macros, unclosed constructs) found these. Times at 16k / 64k /
256k characters, ours then Prism, tokens equal.

Fixed: ours was superlinear, now linear (all in `growth("c", …)`):

- `struct __attribute__((a)) ;`: the lazy attribute body scans to the end of the text from each
  `__attribute__((` whose `))` has no name after it. Memoized per fragment it stayed quadratic
  (`class-name` isn't greedy, and each match leaves a new fragment): 4k 1.5 ms, 16k 13 ms, 64k
  214 ms, 128k 1,022 ms, against Prism's 0.6 / 2.5 / 36 / 144 ms (Prism is quadratic too, in
  native code). Now memoized on the text the fragment is part of: 2.5 / 10.8 / 23.9 ms at 16k /
  64k / 128k.
- Line comments and macro bodies were memoized character by character: one long line cost a map
  entry per character (`"//*/` repeated: 19 ms at 256k, Prism 0.6 ms). They now step by lookup
  from one line break (or backslash, or `/*`) to the next: 0.1 ms.

Linear here, quadratic in Prism:

| Unit                   | Ours (16k / 64k / 256k) | Prism (16k / 64k / 256k) |
| ---------------------- | ----------------------- | ------------------------ |
| `'/*'`                 | 1.3 / 4.2 / 22.5 ms     | 34 / 522 / 8,170 ms      |
| `"//"`                 | 2.8 / 13 / 68 ms        | 49 / 763 / 12,233 ms     |
| `//"` LF `"`           | 4.9 / 12.6 / 51 ms      | 26 / 353 / 5,561 ms      |
| LF `#a'/*'`            | 1.0 / 2.1 / 11.8 ms     | 20 / 286 / 4,544 ms      |
| LF `#a'"'`             | 3.6 / 19 / 91 ms        | 13 / 171 / 2,417 ms      |
| LF `#a//"` LF `"`      | 2.5 / 14 / 56 ms        | 9.4 / 124 / 1,805 ms     |
| LF `#a /*/` LF `*/`    | 3.3 / 10 / 52 ms        | 7.6 / 100 / 1,440 ms     |
| LF `#a"/*"*/`          | 5.1 / 27 / 109 ms       | 11 / 124 / 1,643 ms      |
| `enum __attribute__((` | 0.9 / 2.5 / 11 ms       | 1.7 / 24 / 357 ms        |

Quadratic in both, Prism's own rematch cascades (`CASCADES` in `test/parity/c.test.ts` checks
that the tokens are Prism's at 1, 2, 5 and 300 repetitions; no timing test). From 4k to 16k
characters, ours then Prism:

| Family                                               | Unit                           | Ours           | Prism            |
| ---------------------------------------------------- | ------------------------------ | -------------- | ---------------- |
| char and string start inside each other (one line)   | `"it's"`                       | 16.6x, 197 ms  | 45x, 2,381 ms    |
|                                                      | `'"`                           | 17.8x, 585 ms  | 47.6x, 7,523 ms  |
|                                                      | `"'`                           | 17.1x, 594 ms  | 46x, 7,357 ms    |
| block comment and string or char inside each other   | `*/*"`, `"*/*`, `'*/*`, `*/*'` | 18–19x, 205 ms | 16–17x, 188 ms   |
| string or char swallows a comment ending in the next | `'/*/'`, `"/*/"`               | 17–19x, 385 ms | 16.5–17x, 350 ms |
| the same inside one macro line                       | `#a'"'`                        | 17.2x, 449 ms  | 15.8x, 499 ms    |
|                                                      | `#line 12'"'`                  | 16x, 111 ms    | 16x, 109 ms      |

`char` comes before `string` (and `macro`) in C's grammar, and both are greedy: a char `'…'`
spans into a string, the string swallows it, the rematch finds the next char from the rest, and
so on, once per unit. The comment families are clike's (docs/languages/clike.md). The engine
follows Prism's algorithm step by step, so it reproduces them; Prism is worse than quadratic on
the char/string family (about 45x for 4x the text), ours quadratic.

`check-language.ts c` reports the growth gate as REVIEW. The inputs it lists follow the
pieces; all are the cascades above, combined with other pieces. The last run listed six:
`"it's"`, `+="it's"`, `"it's"'1e+` and `[#define Q(a) #a"it's"` (char and string, Prism 39–45x),
`#If X'"'` (the same inside a macro line, as `#a'"'`: ours 15.8x, Prism 14.7x) and
`#x /*/ z'\<<` (a block comment and a char each starting inside the other: ours 15.7x, 57 ms;
Prism 42x, 372 ms). An earlier run also listed `# if/` (ours 8.2x, 6 ms at 16k), timing noise:
by hand, ours / Prism at 16k, 64k and 256k are 1.5 / 0.9, 6.1 / 4.3 and 29 / 31 ms (linear in
both, as `#if /` and LF `# if/`).

## Stack depth

A macro's `expression` is tokenized as C, so `#a #b #c …` on one line (or `\t#endif` repeated)
nests one level per `#`. Prism tokenizes a token's `inside` as soon as it makes the token, a
recursion per level, and runs out of stack (in Node with its default stack, at about 1,300
levels of `#a ` and 1,570 of `\t#endif`; the numbers depend on the environment). Our engine
(`core/tokenize.ts`) used to recurse the same way with bigger frames, and threw `RangeError`
from about 890 levels of `#a `, where Prism still highlights. It now keeps the tokens whose
inside is still to tokenize in a list and tokenizes them after the pattern loop (each inside is
tokenized on its own text alone, so the order changes nothing): nesting costs no stack, and
ours gives tokens at any depth (`#a ` × 5,000: 160 ms; × 20,000: 1.7 s, quadratic in the
nesting as in Prism). Beyond Prism's limit Prism throws and ours highlights.
`C: deeply nested macros` in `test/parity/c.test.ts` checks Prism's tokens at 500 levels and no
overflow at 5,000 (it fails with the recursive engine). The fuzz pieces that end in a directive
(`\t#endif`, ` # x`) end with a line break so the growth search doesn't build such nests.

## Speed

From `scripts/check-language.ts c`, on 231 corpus files (2.04 M characters):
`{"language":"c","files":231,"chars":2037735,"coldMs":{"ours":114.7,"prism":83.9},"warmMs":{"ours":78.1,"prism":63.6},"warmRatio":1.23}`.
Earlier runs gave warm ratios of 1.2 and 1.22 (the tokenize change below made no difference).

## For a reviewer

- `src/core/textindex.ts`: `located` is now exported (one word and its doc comment, no
  behaviour change). `attributeClose` memoizes on the text a fragment is part of, which the
  per-fragment `memo` can't do for a pattern that isn't greedy.
- `src/core/tokenize.ts`: a token's `inside` is tokenized after the pattern loop, from a work
  list, instead of by recursion (see "Stack depth"). It affects every language with `inside`
  grammars; the whole test suite (every language's parity) passes unchanged. These two are the
  only changes outside C's own files.
- The corpus is 190 `.c` and 41 `.h` files from `/nix/store` (at most 8 per package); some
  headers are C++, highlighted as C as Obsidian would.
- `scripts/c-words.ts` regenerates `src/languages/c-words.ts` from the oracle.
