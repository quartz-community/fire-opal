# etlua

`src/languages/etlua.ts`: prism-etlua.js (Embedded Lua templating) as Obsidian loads it. No other
component changes it; the effective grammar (`scripts/dump-grammar.ts etlua 3`) is prismjs
1.30.0's file:

| Token type     | Pattern             | Notes                                 |
| -------------- | ------------------- | ------------------------------------- |
| `delimiter`    | `/^<%[-=]?\|-?%>$/` | alias `punctuation`, no `m`           |
| `language-lua` | `/[\s\S]+/`         | inside `Prism.languages.lua` (shared) |

No pattern is greedy, so the grammar itself causes no rematches. The Lua inside is our `lua`
grammar object (Prism's is the same object; Lua's own suite tests it).

## Tokenizing

prism-etlua.js adds markup-templating's hooks (`docs/languages/markup-templating.md`): every match
of `<%[\s\S]+?%>` becomes a placeholder (`___ETLUA0___`), the code is tokenized as **markup**, and
each tag is put back as an `etlua` token (alias `language-etlua`) holding the tag tokenized with
this grammar. etlua has no other name in Prism, so a fence is always tokenized with the hooks
(`definition.tokenize`, `tokenizeTemplating`); the grammar alone is what a tag's text gets.

## The tag pattern

`<%[\s\S]+?%>` with `g` (`etluaTags`): at the first `<%`, up to the first `%>` at least one
character after it, so the first `%>` from `<%` + 3. Unlike EJS there is no `(?!%)`: `<%%>` is
no tag (no character between), `<%%%>` is one (body `%`), and `<%%` starts a tag like any `<%`.
A `<%` with no `%>` after it means no tag after it either. The next `%>` is kept between calls
(the starts only grow), so a run of `<%` without `%>` doesn't search to the end each time.

The pattern knows nothing of Lua: a `%>` inside a Lua string or comment in a tag ends the tag
(`<%= "a %> b" %>` is the tag `<%= "a %>`, then markup).

## Prism quirks reproduced

- `delimiter` has no `m`: `^` and `$` are the fragment's start and end. Openers are `<%`, `<%=`
  and `<%-`; closers `%>` and `-%>` (the leftmost start wins at the end, so `-%>` is one token).
  `=%>` and `_%>` are `=`/`_` (Lua) then `%>`; `<%_` is `<%` then Lua `_`.
- The fragment after the opening delimiter starts a new text, so `^<%` can match again:
  `<%<%-%>` is `<%`, `<%-`, `%>`.
- `<%-%>`: the opener `<%-` leaves `%>`, which is the closer; there is no `-%>`. `<%--%>` is
  `<%-`, `-%>`. `<%-- c %>` is `<%-`, then Lua `- c ` (an operator and a name, not a comment).
- `language-lua` is the rest of the fragment between the delimiters, including the spaces;
  `<%%>`-like texts never reach the grammar empty (`[\s\S]+` needs a character).

## Planted bugs

Each was planted alone in `src/languages/etlua.ts` (restored from a copy) and
`test/parity/etlua.test.ts` run:

| Planted bug                                                       | Caught by                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------- |
| closing `-%>` start allowed before `from` (lookbehind-style edge) | `delimiter[0]` matcher comparison (1 test)              |
| `<%_` taken as one opening delimiter (EJS's rule)                 | matcher, random, whitespace, long, real files (6 tests) |
| `=%>` accepted as one closing delimiter                           | matcher, random, whitespace, long random (5 tests)      |
| tag body may be empty (`%>` searched from `<%` + 2, lazy `+?`)    | random, whitespace, long, tag pattern (6 tests)         |
| `language-lua` matches empty at `from == text.length`             | `language-lua[0]` matcher comparison (1 test)           |
| `<%%` skipped as a tag start (EJS's `(?!%)`)                      | random, whitespace, long, tag pattern (6 tests)         |

The first and the fifth are only visible to the matcher comparisons: the tokenizer calls a
non-greedy pattern from a fragment's start, and an empty fragment is never tokenized.

## Growth

`scripts/growth.ts etlua` (in `check-language`): 0 of 557 inputs grow faster than 8x for 4x the
text. The tests keep the placeholder cases linear (`test/parity/etlua.test.ts`: many tags in
one text, in quotes, after an unclosed comment, between elements, `<%a` never closed): Prism's
markup-templating walk recurses once per placeholder and grows quadratically on these.

Rematch cascades probed by hand (ms, best of two, one process; 4k → 16k characters):

| Input (repeated)   | Prism       | Ours       |
| ------------------ | ----------- | ---------- |
| `<%[["%>'`         | 4.9 → 75.2  | 2.7 → 11.5 |
| `<%'"%>`           | 2.1 → 51.3  | 1.5 → 5.2  |
| `<%"%>'`           | 5.4 → 106.7 | 1.9 → 6.1  |
| `<% --[[ %>"`      | 2.4 → 58.1  | 2.0 → 11.7 |
| `<%[==[ "%>`       | 1.8 → 20.5  | 2.5 → 4.7  |
| `<%a%>%>`          | 3.4 → 73.2  | 1.8 → 7.6  |
| `<a b="<%`         | 3.4 → 54.0  | 4.3 → 14.2 |
| `<% "a` (no close) | 0.5 → 8.2   | 0.1 → 0.4  |
| `<% -- "\n%>`      | 1.0 → 13.5  | 0.9 → 3.5  |
| `<%="<!--%>`       | 1.1 → 16.4  | 0.9 → 3.7  |

Inside one big tag (`<% ` + unit repeated + ` %>`), Lua's string cascades (`[["'`, `"'[[`,
`[=["]]'`, `--[["`) stay a few milliseconds at 16k for both. Prism grows about 15-25x for 4x the
text on the many-tag inputs (its placeholder walk); ours 3-6x (the larger ratios are timer noise
at a few milliseconds).

## Speed

From `check-language` (208 files, 316k characters): warm ours 23.8 ms, Prism 20.3 ms (ratio
1.17; an earlier run 21.1 against 17.1, 1.23); cold ours 80.4 ms, Prism 53.8 ms. Most of the time is markup.

## Corpus

No RosettaCode language for etlua, no GitHub files in `test/corpus/github.json`, and no `.etlua`
file on this machine (`/nix/store`, `/usr/share`, `~`). Prism's fixture (`delimiter_feature`) is
the only real etlua. `test/corpus/etlua.txt` lists the local EJS and ERB templates from
`test/corpus/ejs.txt` and `test/corpus/erb.txt` (207 files under 60 KB): the same `<% … %>` /
`<%= … %>` / `-%>` tag syntax in real HTML, with JavaScript or Ruby where Lua would be, which the
Lua grammar then tokenizes. Parity holds for any input, so they test the placeholder pattern, the
delimiters and markup on real templates, but they test Lua less than real etlua would.

## For a reviewer

- The corpus is stand-in templates, not etlua (above).
- `etluaTags` is `ejsTags` without the `(?!%)` skip; `delimiter` is EJS's without `_` and the
  `#` comment.
