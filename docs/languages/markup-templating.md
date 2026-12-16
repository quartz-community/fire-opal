# markup-templating

`src/languages/markup-templating.ts`: prism-markup-templating.js as Obsidian loads it. It is the
base of the templating languages (Handlebars first; PHP, EJS, ERB, Django, Twig, Smarty, Soy,
Latte, Liquid, TT2, FTL, Etlua and Jinja2 use it too). It exports:

- `definition` for the id `markup-templating` itself. Prism's grammar is an empty object (the
  helpers are non-enumerable properties), so a fence in it is its text: `[text]`, `[""]` for an
  empty text. The definition's `tokenize` returns exactly that, without running the engine.
- `buildPlaceholders(code, language, find, filter?)` and `tokenizePlaceholders(tokens, language,
stack, grammar)`, the two helpers, and `tokenizeTemplating(...)`, which a language's
  `definition.tokenize` calls: under the id (Prism's hooks check `env.language`) placeholders,
  markup, placeholders back; under an alias, the language's grammar on the whole code.

## Ported details

- **Placeholders**: `___` + the id in upper case + the index + `___` (`___HANDLEBARS0___`).
- **Indices**: each match takes the first index, from the sparse array's length on, whose
  placeholder doesn't occur in the code. Prism's check is `env.code.indexOf(placeholder)` on the
  original code (the assignment of the replaced code happens after `replace` returns). Here one
  scan collects every index that occurs (after each `___HANDLEBARS`, the run of digits if `___`
  follows: an index's digits are followed by `_`, so they are the whole run), in place of one
  scan of the code per index tried (Prism's loop is O(n) per tag).
- **The sparse stack**: `Object.keys` of the sparse array is the indices in ascending order,
  which is the order they were given in; `stack` keeps `[index, text]` pairs in that order.
- **`replace` with a global regex**: the pattern is a matcher called with ascending `from` on one
  code (it may keep state between calls); an empty match moves on by one code unit; a match the
  filter rejects stays as it is.
- **The walk**: placeholders are looked for in index order, each in the strings, and tokens'
  non-empty string content, the walk reaches; one not found where it is looked for waits for the
  next string. The text before and after a found placeholder is walked again (it may hold the
  next one), the `language` token (alias `language-<id>`) holds the tag tokenized with the
  language's grammar and no hooks. The walk stops once every placeholder is placed.
- **A placeholder found too early**: Prism finds a placeholder with `indexOf`, so one formed by
  the code's own text next to another placeholder is found first (`___HANDLEBARS0{{x}}___`
  becomes `___HANDLEBARS0___HANDLEBARS0______`, and the tag is put back at offset 0). Reproduced
  (the same `indexOf`).

## Linear where Prism isn't

Prism's walk recurses into the text after each placeholder (`walkTokens([after])`) and copies
each level's result into the level above, and splices each replacement into the token list (which
moves the rest of the list). A string holding n placeholders costs n levels of recursion and
O(n²) copying, and Prism overflows its stack at about 3,000 to 4,000 placeholders in one string
(`{{a}}` repeated to 64k characters throws `RangeError` in Prism; ours tokenizes it). Here:

- the placeholders of one string are put back in a loop into one array (`expand`);
- the list a walk goes over is rebuilt once, with the elements still to visit on a stack, instead
  of splicing each replacement in;
- Prism's loop goes on, after each splice, over the replacement's elements after the first (it
  walks them again), at every level of the recursion, deepest first. That is kept: each level's
  start is recorded and the levels are walked again in that order (`walkFrom` from each start)
  until every placeholder is placed, after which every step stops at once, as in Prism.

Whether walking a replacement again can ever place a placeholder is doubtful: a tag's own text
can't hold a placeholder whose index is in use (the index was chosen because the code doesn't
contain it), and a string walked again was already searched for the placeholder sought (or an
earlier one). 1.5 M random inputs built to form placeholders by accident (pieces such as
`___HANDLEBARS`, digits, `___`, `{{a}}`, `<b>`) never reached it. Two planted bugs that drop
these second walks were therefore not caught (see below); they are kept for fidelity, at no cost
once every placeholder is placed.

## Planted bugs

Each planted alone in a copy of the module, the Handlebars and markup-templating suites run, and
the file restored from the copy (`cp`):

| Bug                                                                             | Caught by                                                            |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| indices whose placeholder occurs in the code are not skipped                    | buildPlaceholders (random and fixed cases), Handlebars random tokens |
| placeholders looked for in strings only, not in a token's string content        | Handlebars random tokens, `<!-- {{a}} -->`, `<![CDATA[{{a}}]]>`      |
| the text after a placeholder is not walked again                                | Handlebars random tokens (all kinds)                                 |
| the replacement's elements are walked again in reverse order                    | Handlebars random tokens and real files, fixed cases                 |
| a `___HANDLEBARS` with no digits followed by `___` counts as an index occurring | not caught: equivalent (no index is written with no digits)          |
| the replacement's elements are not walked again (Prism's loop after a splice)   | not caught: no input found where it changes the tokens (see above)   |
| nested walks don't walk their own replacement again                             | not caught: as above                                                 |

## Growth and speed

The empty grammar is linear trivially. The helpers' growth is tested through Handlebars
(`docs/languages/handlebars.md`, "Growth"). From `scripts/check-language.ts markup-templating`
(61 files, 92 k characters, both well under 0.1 ms):
`{"coldMs":{"ours":0.1,"prism":0.3},"warmMs":{"ours":0,"prism":0},"warmRatio":0.45}`.

## For a reviewer

- The corpus is the Handlebars corpus (61 Handlebars and Mustache templates): any text will do
  for an empty grammar.
- `test/parity/markup-templating.test.ts` doesn't use `paritySuite`: the grammar has no patterns,
  and a `describe` without tests fails in vitest. It compares tokens on random input and the
  corpus, `buildPlaceholders` against Prism's on random input and on placeholder collisions, and
  Handlebars' tokens on cases that put placeholders in strings, token contents, nested tokens
  (script, style, CDATA, attribute values) and found too early.
- Other templating languages pass their own `find` (a stateful matcher, created per code) and
  `filter` (Liquid, Smarty and Soy pass one; Smarty's keeps state across matches, which works as
  it is called once per match, in order). Their hooks differ in what surrounds the helpers: PHP
  builds placeholders only when the code has `<?` (otherwise the PHP grammar runs on the whole
  code), and Django's hooks run for both `django` and `jinja2` with the fence's name as the
  language (`___JINJA2…___`). `tokenizeTemplating` covers Handlebars' plain case; those call
  the helpers themselves.
