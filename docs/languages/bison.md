# bison

`src/languages/bison.ts`: prism-bison.js as Obsidian loads it. No hook, no alias. Bison extends
C: it reuses C's matchers (`cMatchers`: comment, char, string, macro and its inside patterns,
class-name, keyword, constant, function, number, operator, punctuation) and C's grammar object
(`c`) as the `rest` of the code blocks. No shared file changed.

## Obsidian's grammar: two copies of C

`scripts/dump-grammar.ts bison 3`, and the identity of the grammar objects:

- **The top level** is `Prism.languages.extend('c', {})` made when prism-bison.js ran, with
  `bison` inserted before `comment`. Obsidian loads prism-opencl.js and prism-cilkc.js later, so
  the copy has none of their types (`type-opencl-host`, …, `parallel-keyword`): Bison's top
  level is C without them. `extend` clones C's reference to itself too, so a macro's
  `expression` is **Bison** (not C). In practice a macro never holds two `%%`: the bison
  pattern runs first and takes any fragment that does (below). C's macro grammar object can't be shared
  (Prism's copy differs from C's), so Bison builds its own from C's matchers, as C++ does.
- **The `c` token** (`%{…%}` and `{…}` blocks inside the bison token) has `rest:
Prism.languages.c`, merged into the grammar the first time it is used: C as it is in the end
  (opencl and cilk included, and C's own macros, whose expression is C). Here that is `rest: c`
  from c.ts, the same object.

## Prism quirks reproduced

- `bison` (`^(?:[^%]|%(?!%))*%%[\s\S]*?%%`, not greedy, no `m`): only at the start of the text,
  from there to the **second** `%%` (the first `%%` is the first occurrence anywhere; the second
  is the next one after it). `%%%` has no token, `%%%%` is one. Everything after the second `%%`
  (the epilogue) is plain C. A text with one `%%` has no bison token at all. Because the pattern
  isn't greedy, Prism tries it again on the fragment after its match, where `^` is that
  fragment's start: `%%%%` LF `#define X %% a %%` is two bison tokens (the second from the line
  break to the last `%%`), and no macro. It also runs at the start of fragments after a rematch.
- `c` (`%\{[\s\S]*?%\}|\{(?:\{[^}]*\}|[^{}])*\}`): a `%{` to the first `%}` (which may be inside
  a nested brace or a string: `%{ "%}" %}` ends at the first `%}`); a brace block allows one level
  of nesting, and the nested group runs to the first `}` whatever it holds (`[^}]` takes `{`): `{
{ { } } }` is the block `{ { { } }` with ` }` left over. An unclosed `%{` falls back to the brace
  block starting at its `{`. Strings, comments and chars inside blocks don't protect braces
  (`{ "}" }` is the block `{ "}`).
- `delimiter` (`^%?\{|%?\}$`, not `m`): runs on the block's text, then on each fragment Prism
  leaves after a match, where `^` is the fragment's start again: `{{a}}` has delimiters `{`, `{`
  and the last `}`.
- `bison-variable` (`[$@](?:<[^\s>]+>)?[\w$]+`): the tag is taken only with a name after it;
  otherwise `$<…` is no variable at all (`<` is no name). `$$`, `$1`, `@$`, `$<t>$`, `$a$b`.
- `property` (`\S+(?=:)`): from a run's start to its **last** `:` (`a::` is the property `a:`);
  a run whose only `:` is its first character has none. `\S` is JavaScript's (U+00A0, U+2028 are
  spaces).
- `number` (`(^|[^@])\b(?:0x[\da-f]+|\d+)`, `i`): not after `@` (`@1` has no number), `0X1F`
  too, no `\b` after (`12ab` is `12`, `0xg` is `0`).
- `punctuation`: `%%`, `%?` and `|:;[]<>`.

## Planted bugs

Each planted alone (the module saved with `cp` and restored from the copy), against
`test/parity/bison.test.ts`:

| Plant                                                                   | Caught by                                          |
| ----------------------------------------------------------------------- | -------------------------------------------------- |
| property to the first `:` in the run instead of the last (backtracking) | `property[0]`, random/long/other-whitespace tokens |
| number's lookbehind character allowed before `from` (lookbehind edge)   | `number[0]`                                        |
| `%}` searched from two characters after `{` (`%{%}` missed)             | `c[0]`, random/long tokens                         |
| `0x` only in lower case (case folding with `i`)                         | `number[0]`, random/long tokens                    |
| property's `\S` as ASCII only (line terminators, U+00A0)                | `property[0]`, random/other-whitespace tokens      |
| an empty type tag `$<>x` accepted                                       | `bison-variable[0]`, long tokens                   |
| `%}` at the end not preferred over `}` (delimiter's leftmost order)     | `delimiter[0]`, random/long tokens                 |
| the brace-block memo's end not mapped back to the fragment              | long random tokens                                 |
| the type-tag memo's end not mapped back to the fragment                 | not caught: equivalent (below)                     |

The last one is unreachable: the fragments `bison-variable` sees are the block's text between
its delimiters, and a block always ends with `}`, which stops no tag scan (`[^\s>]`) but holds no
`>` either, so a tag's `>` is never past the fragment's end. The check stays for safety.

## Growth

Bison's own patterns only run inside the bison token, so the growth search (which repeats pieces
alone) never builds them; these were probed by hand as `%%` + unit repeated + `%%`, at 4k and 16k
characters (best of three, one run on this machine; times at 16k):

| Unit       | Ours        | Prism            | What Prism does                                              |
| ---------- | ----------- | ---------------- | ------------------------------------------------------------ |
| `{`        | 3.9x, 3 ms  | 13x, 923 ms      | each `{` scans to the end for its `}`                        |
| `{{`       | 4.0x, 3 ms  | 14.8x, 1,078 ms  | the same, nested                                             |
| `%{`       | 1.2x, 3 ms  | 13.9x, 867 ms    | each `%{` scans to the end for `%}`, then as a brace block   |
| `%{{`      | 3.9x, 3 ms  | 13.9x, 933 ms    |                                                              |
| `{{a}`     | 4.4x, 39 ms | 10.3x, 83 ms     | each outer `{` fails at the end                              |
| `$<`       | 3.7x, 4 ms  | 13.5x, 726 ms    | each tag scans to the end of the run for `>`                 |
| `$<$`      | 4.1x, 1 ms  | 17x, 814 ms      |                                                              |
| `@1`, `0x` | 1–3x, <1 ms | 15x, 715–757 ms  | `\S+(?=:)` runs to the end of the word from every position   |
| `"{/*"`    | 3.9x, 49 ms | 57.8x, 40,755 ms | rematch cascade: each rematch tries every `{` after it again |
| `"%{/*"`   | 3.8x, 46 ms | 54.8x, 28,957 ms | the same                                                     |

Fixes: the brace block's scan is memoized on the text the fragment is part of (`located`, as in
kotlin.ts) and so is the tag's; `%}` is found by lookup; and the leftmost `{` that can start a
block at all (in the whole text) is memoized (`candidateBrace`), so that the rematches of
`"{/*"` (each string swallows the unclosed comment that starts inside it; the rematch runs `c`
on the rest of the text again) skip the `{`s that start nothing instead of trying each once per
rematch (before: ours 22.7x, 1,015 ms at 16k). All are in `test/parity/bison.test.ts`
("tokenizing time grows linearly", a copy of `growth()` that adds the `%%`s).

Quadratic in both, Prism's own rematch cascades (tokens checked at 1, 2, 5 and 300 repetitions
in "Prism's quadratic rematch cascades"; no timing test), 4k to 16k characters:

| Unit                 | Ours            | Prism           | Why                                                                                                                                       |
| -------------------- | --------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `"it's"` (C's)       | 14.6x, 616 ms   | 37.4x, 6,131 ms | C's char/string cascade (docs/languages/c.md)                                                                                             |
| `"it's"$$%{%}`       | 16.7x, 255 ms   | 24.3x, 926 ms   | the same                                                                                                                                  |
| `a'"`                | 17.7x, 665 ms   | 31.3x, 5,435 ms | the same                                                                                                                                  |
| `%%` `"{a}/*"`… `%%` | 16.7x, 1,446 ms | 15.7x, 7,143 ms | the comment swallows every block after it; the string swallows the comment; the rematch makes all the blocks again (O(n) tokens per unit) |

`check-language.ts bison` lists the C cascades as REVIEW (last run: `"it's"` ours 19.8x, 615 ms,
Prism 41.4x, 4,795 ms; `"it's"$$%{%}` ours 16.9x, 200 ms, Prism 41.1x, 1,078 ms), and
`\t#include<a.h>` (ours 11.4x, 43 ms at 16k; Prism throws): one line of macros, each macro's
expression holding the next macro, one nesting level per unit, quadratic in the nesting as in C
(docs/languages/c.md, "Stack depth"); Prism overflows its stack. "Bison: deeply nested macros"
checks Prism's tokens at 500 levels and no overflow at 5,000.

## Speed

From `scripts/check-language.ts bison`, on 131 corpus files (2.36 M characters):
`{"language":"bison","files":131,"chars":2364480,"coldMs":{"ours":281.4,"prism":192.3},"warmMs":{"ours":175.1,"prism":131.6},"warmRatio":1.33}`
(an earlier run, before the `candidateBrace` memo, had a warm ratio of 1.01; the machine was
busy with other jobs, so part of the difference is load).

## Corpus

131 files: 117 from GitHub (test/corpus/github.json), Prism's 7 fixtures, and 7 local files
(Nix's and gettext's grammars, two Ruby racc grammars, which Prism reads as Bison too). There is
no RosettaCode category for Bison. Several GitHub files named `*.bison` are licence texts or
makefiles rather than grammars (`COPYING.bison`, `LICENSE-GPL.bison`, `Makefile.bison`): real
Bison grammars are fewer than the count suggests.
