# ejs

`src/languages/ejs.ts`: prism-ejs.js as Obsidian loads it. No other component changes it; the
effective grammar (`scripts/dump-grammar.ts ejs 3`) is prismjs 1.30.0's file:

| Token type            | Pattern                 | Notes                                        |
| --------------------- | ----------------------- | -------------------------------------------- |
| `delimiter`           | `/^<%[-_=]?\|[-_]?%>$/` | alias `punctuation`, no `m`                  |
| `comment`             | `/^#[\s\S]*/`           |                                              |
| `language-javascript` | `/[\s\S]+/`             | inside `Prism.languages.javascript` (shared) |

No pattern is greedy, so the grammar itself causes no rematches. The JavaScript inside is our
`javascript` grammar object (Prism's is the same object; the suite checks it in JavaScript's own
suite).

## Two ways to tokenize

prism-ejs.js adds markup-templating's hooks (`docs/languages/markup-templating.md`):

- **Under `ejs`**: every match of `<%(?!%)[\s\S]+?%>` becomes a placeholder (`___EJS0___`), the
  code is tokenized as **markup**, and each tag is put back as an `ejs` token (alias
  `language-ejs`) holding the tag tokenized with this grammar.
- **Under `eta`** (`Prism.languages.eta = Prism.languages.ejs`): the hooks check
  `env.language === 'ejs'`, so they don't apply. The grammar runs on the whole code: `delimiter`
  only finds `<%` at the very start and `%>` at the very end, `comment` only a `#` at the very
  start, and everything else is one `language-javascript` token. The parity suite compares the
  alias too.

`definition.tokenize` picks between the two by the fence's name (`tokenizeTemplating`).

## The tag pattern

`<%(?!%)[\s\S]+?%>` with `g` (`ejsTags`): at the first `<%` not followed by `%`, up to the first
`%>` at least one character after the `<%` (that character isn't `%`, so the first `%>` from
`<%` + 3). `<%%` (EJS's literal `<%`) is no tag, and the search moves on by one character only:
`<%%<%a%>` keeps `<%%` as markup and has the tag `<%a%>`. `<%<%%>` is one tag (the first `<%`
is followed by `<`). `<%>%>` is a tag (body `>`); `<%%>` is none. A `<%` with no `%>` after it means no tag
after it either. The next `%>` is kept between calls (the starts only grow), so a run of `<%`
without `%>` doesn't search to the end every time.

## Prism quirks reproduced

- `delimiter` has no `m`: `^` and `$` are the fragment's start and end. Under `ejs` the
  fragment is first the tag; `<%=`, `<%-` and `<%_` are opening delimiters, `<%#` is `<%`
  and then a `comment`: `delimiter` runs over every fragment before `comment` does, so the
  comment (`^#[\s\S]*`) is `#` up to the closing delimiter (`<%# c %>` → `<%`, `# c `,
  `%>`). At the end the leftmost start wins: `-%>` and `_%>` are one delimiter, `=%>` is `=`
  (JavaScript's operator) then `%>`.
- The fragment after a delimiter starts a new text, so `^<%` can match again: `<%<%%>` is
  `<%`, `<%`, `%>` (three delimiters).
- `<%-%>`: the opening delimiter `<%-` leaves `%>`, which is then the closing delimiter: there is
  no `-%>`. `<%_ a _%>` → `<%_`, `a`, `_%>`.
- `comment` needs the `#` right at the fragment's start: `<% # x %>` is JavaScript (a space comes
  first), `<%=#a%>` is a comment `#a`.
- Under `eta`, `%>` in the middle of the code is JavaScript (`%` and `>` operators), and a
  closing delimiter is only at the very end of the code.

## Planted bugs

Each was planted alone in `src/languages/ejs.ts` (restored from a copy) and the EJS test file run:

| Planted bug                                                             | Caught by                                                  |
| ----------------------------------------------------------------------- | ---------------------------------------------------------- |
| closing `-%>`/`_%>` start allowed before `from` (lookbehind-style edge) | `delimiter[0]` matcher comparison                          |
| `=%>` accepted as one closing delimiter                                 | matcher, random, whitespace, eta, long random (7 tests)    |
| tag body needs two characters (`%>` searched from `<%` + 4)             | random, long, real files, tag pattern, many-tags (9 tests) |
| `comment` stops at the line end (`\n`)                                  | `comment[0]` matcher, random, eta, real files (8 tests)    |
| no `(?!%)` lookahead in the tag pattern                                 | random, long, tag pattern (6 tests)                        |
| `<%#` taken as one opening delimiter                                    | matcher, random, eta, real files, many-tags (9 tests)      |
| closing delimiter always the 2-character `%>` (never `-%>` or `_%>`)    | matcher, random, eta, real files, many-tags (9 tests)      |
| tag pattern also skips `<%` followed by `>` (`<%>%>` no tag)            | random, whitespace, long random, tag pattern (6 tests)     |
| `language-javascript` matches empty at `from == text.length`            | `language-javascript[0]` matcher comparison                |
| opening `^<%` accepted at `from` > 0                                    | `delimiter[0]` matcher comparison                          |
| `^#` accepted at `from` > 0 when `text[0]` is `#`                       | `comment[0]` matcher comparison                            |

The first and the last three are only visible to the matcher comparisons: the tokenizer calls a
non-greedy pattern from a fragment's start, so `from` > 0 never reaches a match before it in
tokens, and an empty fragment is never tokenized.

## Growth

`scripts/growth.ts ejs` (in `check-language`) can report a few inputs as REVIEW at 4k → 16k
characters, where the times are a few milliseconds and warm-up or GC decides the ratio. Two seen
(ours about 10x there) measured at larger sizes (ms, best of three, ours vs Prism):

| Input (repeated) | Name   | 4k → 16k → 64k → 256k → 1M (ours) | Prism                              |
| ---------------- | ------ | --------------------------------- | ---------------------------------- |
| `#</div>`        | ejs    | 17.5 → 7.3 → 28.3 → 143 → 688     | 1.9 → 3.6 → 29.9 → 164             |
| `#</div>`        | markup | 0.9 → 4.3 → 49.1 → 229 → 666      | 0.8 → 6.5 → 56.1 → 331             |
| `/*<%_%>>`       | ejs    | 5.4 → 3.6 → 24.9 → 140 → 530      | 14.9 → 177 → stack overflow at 64k |

Both are linear. `#</div>` has no tag: it is markup alone, with the same curve as under `markup`.
`/*<%_%>>` is one tag per unit; Prism overflows its stack at 64k (markup-templating's recursive
`walkTokens`); ours runs 1M characters in about half a second.

The tests keep the placeholder cases linear (`test/parity/ejs.test.ts`: many tags in one
text, in quotes, after an unclosed comment, between elements, `<%a` never closed).

Rematch cascades probed by hand (ms, Prism vs ours, 4k → 16k characters, one run each):

| Input (repeated) | Name | Prism          | Ours        |
| ---------------- | ---- | -------------- | ----------- |
| `<%'"%>`         | ejs  | 194* → 84      | 13.6 → 24.9 |
| `<%"%>'`         | ejs  | 7.5 → 110      | 3.7 → 17.4  |
| `<%a%>%>`        | ejs  | 5.9 → 84       | 6.0 → 15.9  |
| `<%<%%>`         | ejs  | 2.1 → 48.6     | 0.6 → 7.9   |
| `<a b="<%`       | ejs  | 3.6 → 66       | 8.1 → 16.7  |
| `<%`'%>`         | eta  | 186 → 6,505    | 40 → 326    |
| `<%`"'`          | eta  | 462 → 23,029   | 42 → 845    |
| `` `"' ``        | eta  | 1,468 → 49,645 | 151 → 3,635 |

(\* first run, warming up.) Under `ejs` every case is linear for us. Under `eta` the code is one
JavaScript token, and a template-string opener followed by quotes is JavaScript's own rematch
cascade (backtick strings swallow the quote strings, which are tried again): superlinear in Prism
(about 30x for 4x) and in ours (about 8x-20x for 4x), ours 10-20x faster. Our `javascript`
tokenizer alone gives the same times on these inputs (`` `"' `` at 8k: Prism 7.5 s, ours 0.47
s), so it is not EJS's: it belongs to `src/languages/javascript.ts` and is not fixed here. Inside
an `ejs` tag the same cascade happens only within one tag.

## Speed

From `check-language` (173 files, 578k characters): warm ours 79.9 ms, Prism 60.9 ms (ratio
1.31; an earlier run 91.4 against 77.1, 1.19); cold ours 171.3 ms, Prism 102.3 ms. Most of the time is markup and JavaScript.

## Corpus

No RosettaCode language for EJS. 114 GitHub files (`test/corpus/github.json`), Prism's fixtures,
and 57 distinct local files (`test/corpus/ejs.txt`: mostly create-wdio templates, plus
webpack-bundle-analyzer, html-webpack-plugin and bottleneck templates). Many local ones live in
`~/.cache/.bun` and may disappear; missing files are skipped.
