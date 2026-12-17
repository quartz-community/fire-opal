# erb

`src/languages/erb.ts`: prism-erb.js as Obsidian loads it. No other component changes it; the
effective grammar (`scripts/dump-grammar.ts erb 3`) is prismjs 1.30.0's file:

```
delimiter[0] /^(\s*)<%=?|%>(?=\s*$)/ lookbehind alias="punctuation"
ruby[0] /\s*\S[\s\S]*/  alias="language-ruby" inside=ruby
```

Neither pattern is greedy, so there are no rematches. `ruby`'s inside is `Prism.languages.ruby`
itself (our `ruby` grammar object, tested in Ruby's suite). ERB has no other name in
components.json, so a fence is always tokenized with the hooks.

## How a fence is tokenized

prism-erb.js adds markup-templating's hooks (`docs/languages/markup-templating.md`): every tag
the pattern below finds becomes a placeholder (`___ERB0___`), the code is tokenized as
**markup**, and each tag is put back as an `erb` token (alias `language-erb`) holding the tag
tokenized with the grammar above: `delimiter` finds `<%` / `<%=` at the start (after spaces) and
the last `%>` (with only spaces after it), and `ruby` takes what is left between them, from its
first character (leading spaces included) to the end, as one `ruby` token with Ruby inside.
`definition.tokenize` is `tokenizeTemplating(…, "erb", erb, erbTags)`.

## The tag pattern

`<%=?(?:[^\r\n]|[\r\n](?!=begin)|[\r\n]=begin\s(?:[^\r\n]|[\r\n](?!=end))*[\r\n]=end)+?%>`
with `g` (`erbTags`). The lazy loop takes one unit at a time and tries `%>` after each (after at
least one). The units are fixed (the three alternatives exclude each other at every position):

- any character but CR or LF, or a CR/LF without `=begin` right after it (U+2028 is an ordinary
  character here);
- a CR/LF with `=begin`, one `\s` (any of JavaScript's spaces, a line break included) and
  everything up to the first CR/LF **after that space** followed by `=end`, plus that `=end`
  (nothing needs to follow it: `=endx` closes). The inner greedy loop stops at the first CR/LF
  - `=end` (the one thing it can't take); giving back can't find an earlier one, so the block is
    atomic. `\n=begin\n=end` is no block: the `\n` before `=end` is the `\s`.
- A CR/LF + `=begin` with no such block fails the loop: no tag from this `<%` (the regex moves on
  to the next `<%`).

So from a position the loop reaches the first `%>` before the next CR/LF + `=begin`, else that
block's end and on from there; a `%>` inside a block doesn't close the tag.

`=?` takes the `=` first; only if that fails does the loop take it as its first unit, which adds
one place for `%>`: right after the `=`. `<%=%>` is a tag (the `=` is the unit), and `<%=%>%>`
is one tag up to the second `%>` (with the `=` taken, `%` and `>` are units). `<%%>` is no tag
(`%` is the unit, then `>`…).

The positions of `%>`, CR/LF + `=begin` and CR/LF + `=end` are listed once per code (binary
search), and where the loop goes on after each block is kept: a `<%` that finds no tag costs a
lookup, where the regex scans to the end from each.

## Prism quirks reproduced

- A `%>` inside a Ruby string or comment ends the tag (`<%= "%>" %>` is the tag `<%= "%>`, then
  `" %>` is markup text).
- `delimiter` without `m`: `<%` only at the very start of the tag text, `%>` only as the last
  one. In a tag `<% a %> %>` (impossible from the pattern, but the grammar alone allows it) only
  the last `%>` is a delimiter. `<%-` / `-%>` (Rails trim mode) have no special case: the `-` is
  Ruby.
- `ruby` keeps the spaces after `<%=` and before `%>` in its token (`\s*\S[\s\S]*` starts at the
  fragment's start); a tag with only spaces between the delimiters (`<% %>`) has no `ruby` token.
- Markup-templating's placeholder indices skip indices whose placeholder occurs in the code
  itself (`___ERB1___` in the text makes the first tag `___ERB0___`, the second `___ERB2___`);
  Prism's fixture `issue1767` covers it.

## Planted bugs

Each planted in `erb.ts` alone, caught by `test/parity/erb.test.ts`, then restored:

| Bug                                                                       | Caught by                                                 |
| ------------------------------------------------------------------------- | --------------------------------------------------------- |
| `=?` backtracking dropped (`<%=%>` no tag)                                | tag-pattern test, random and long random tokens           |
| `delimiter`'s lookbehind group kept (token from 0, spaces included)       | `delimiter[0]` matcher test, all token tests              |
| CR not a line terminator for `=begin` / `=end` (LF only)                  | tag-pattern test, random tokens, long random tokens       |
| `\s` after `=begin` as space, tab or LF only (not U+00A0, \v, U+2028, …)  | tag-pattern test, other-whitespace and long random tokens |
| block close searched from right after `=begin` (`\n=begin\n=end` closing) | tag-pattern test, random tokens                           |
| trailing `\s*` of `%>(?=\s*$)` as ASCII spaces only                       | `delimiter[0]` matcher test                               |

## Growth

The grammar is linear (two patterns, no rematches). Prism's hooks are quadratic in two ways,
both linear here (`growth("erb", …)` in `test/parity/erb.test.ts`). Times on this machine
(Prism / ours, ms, 4k → 16k characters, warm):

| Unit repeated        | Prism     | Ours       | Why Prism grows                                      |
| -------------------- | --------- | ---------- | ---------------------------------------------------- |
| `<%`                 | 9.8 → 154 | 0.9 → 0.8  | each `<%` scans to the end for `%>`                  |
| `<% #\n`             | 5.2 → 70  | 0.1 → 0.4  | the same                                             |
| `<%\n=begin `        | 2.4 → 34  | 0.1 → 0.7  | the same (each block fails at the end)               |
| `<%\n=begin\n=end\n` | 1.1 → 15  | 0.2 → 0.5  | the same, across closed blocks                       |
| `<%= a %>`           | 2.5 → 27  | 3.3 → 7.3  | placeholders: the walk recurses once per placeholder |
| `<!-- <%= a %>`      | 5.8 → 113 | 2.7 → 13.3 | placeholders in one markup comment                   |
| `<%= <<EOS\n`        | 6.9 → 111 | 1.8 → 7.8  | placeholders in one text                             |
| `<%= "a %>`          | 1.8 → 28  | 2.2 → 11.0 | placeholders in one text                             |

`scripts/growth.ts erb` (check-language's growth search) found nothing growing faster than 8x
over its 534 inputs. Probed by hand as well (no quadratic case left): `<%=%>`, `<%= %w( %>`,
`<% /a %>`, `<%= "#{a %>`, `<%= "" %>"`, `<div class="<%= a %>">`.

## Speed

From `scripts/check-language.ts erb` (303 files: 150 local templates, 150 from GitHub, Prism's
3 fixtures): `{"coldMs":{"ours":125.4,"prism":88},"warmMs":{"ours":42.2,"prism":32.6},"warmRatio":1.3}`.
Most of the time is markup's and Ruby's.

## For a reviewer

- The tag matcher isn't in the grammar, so the parity suite doesn't compare it with its regex;
  `erb.test.ts` does (every match `replace` would find, 40,000 random texts, a fifth with other
  whitespace).
- No RosettaCode language for ERB; the corpus is the local templates in `test/corpus/erb.txt`
  (RDoc darkfish, YARD, Solargraph, RBS, RuboCop, debug, an nvim-ts-autotag sample), GitHub's
  files and Prism's fixtures.
- `<div class="<%= a %>">` repeated is about 1.8x slower than Prism at 16k (both linear): the
  cost is markup's and the shared placeholder walk, not ERB's.
