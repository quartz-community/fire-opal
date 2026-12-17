# liquid

`src/languages/liquid.ts`: prism-liquid.js as Obsidian loads it. No other component changes it;
the effective grammar (`scripts/dump-grammar.ts liquid 3`) is prismjs 1.30.0's file. Prism has
no alias for it. Only `string` is greedy; there is no inside grammar.

## How it is tokenized

prism-liquid.js adds markup-templating's hooks (`docs/languages/markup-templating.md`): every tag
becomes a placeholder (`___LIQUID0___`), the code is tokenized as **markup**, and each tag is put
back as a `liquid` token (alias `language-liquid`) holding the tag tokenized with this grammar.
`definition.tokenize` runs `tokenizeTemplating` with the tag matcher (`liquidTags`) and a new
`rawFilter()` per code (Prism declares `insideRaw` inside its before-tokenize hook, so it starts
false for every code). markup-templating.ts already took a filter: no shared file changed.

### The tag pattern

`\{%\s*comment\s*%\}[\s\S]*?\{%\s*endcomment\s*%\}|\{(?:%[\s\S]*?%|\{\{[\s\S]*?\}\}|\{[\s\S]*?\})\}`
with `g`. At each `{`, in order:

1. `{%\s*comment\s*%}` (no `-` allowed: `{%- comment -%}` is an ordinary tag) up to the first
   `{%\s*endcomment\s*%}` after it: the whole comment, with everything inside, is one tag.
2. `{%` up to the first `%}` whose `%` isn't the opening one (`{%}` is no tag; `{%%}` is).
3. `{{{` up to the first `}}}` after it (`{{{}}}` is a tag).
4. `{{` up to the first `}}` after it (`{{}}` is a tag; `{{{a}}` is the tag `{{{a}}` when no
   `}}}` follows).

A comment opener without an endcomment falls back to alternative 2 (the opener alone). The next
endcomment, `%}`, `}}}` and `}}` are kept between calls (the starts only grow; none after one
position means none after a later one), so runs of openers without closes stay linear.

### The raw filter

`/^\{%-?\s*(\w+)/` names a `{%` tag. `raw` (outside a raw section) opens one and stays a tag;
`endraw` closes one (inside or not) and stays a tag; inside a section every other match is left
as text, including a second `{% raw %}` and `{% comment %}…{% endcomment %}`. The tag pattern
still consumes the matches it leaves (the `g` regex moves on past them), so text inside a raw
section is never re-matched from inside a skipped tag. `{% -raw %}` has no name (`-?` then `\s*`
then `\w+` fails at `-`), so it is a tag outside a raw section and text inside one.

## Prism quirks reproduced

- `comment` (`(^\{%\s*comment\s*%\})[\s\S]+(?=\{%\s*endcomment\s*%\}$)`, lookbehind, no `m`):
  only from the start of the text (in practice the start of a comment tag), and only if the text
  ends with the endcomment tag. The body takes at least one character: `{% comment %}{%
endcomment %}` has no comment token, and its middle `%}{%` stays text (`delimiter` only finds
  the text's two ends). The greedy body gives back to exactly one place: the `{%` right before the
  spaces before `endcomment`. Spaces are `\s` (U+00A0, U+2028, … count).
- `delimiter` (`^\{(?:\{\{|[%\{])-?|-?(?:\}\}|[%\}])\}$`, no `m`): `{{{`, `{%` or `{{` with an
  optional `-` at the start, else the leftmost closing delimiter that ends the text: `-}}}`
  (four from the end) before `-%}`, `-}}` and `}}}` (three) before `%}` and `}}` (two). So a
  `{{{ a }}}` tag ends with the one delimiter `}}}`, and in the comment token's surroundings the opener
  `{% comment %}` gets `{%` and `%}` (each a fragment of its own once the body is cut out).
- `string` (`"[^"]*"|'[^']*'`, greedy): no escapes; a string spans line breaks. A quote with no
  quote of its kind after it is the last of its kind, so only the other kind can still match.
- `keyword`, `object`, `boolean`, `empty`: whole words (`\b…\b`); the order of alternatives
  doesn't matter as each needs a boundary after it. `end` alone is no keyword; `endcomment` is.
- `function` `(\|\s*)\w+` (alias `filter`): after `|` and its spaces, a word run, digits too
  (`| 1` is a function). `(\.\s*)(?:first|last|size)` has no `\b`: `.firstname` gives the
  function `first` (then `name`).
- `number` (`\b\d+(?:\.\d+)?\b`): `1.5a` is the number `1` (the fraction is given back, and the
  `.` is a boundary); `12ab` is nothing, nor is anything inside a word; `3.` is `3`.
- `operator`: `<>`, `<=`, `>=`, `==`, `!=` before the one-character ones; a lone `!` is nothing.
  `contains` needs a `\s` after it (U+00A0 or U+2028 too), `and`/`or` only whole words
  (`android` and `order` are no operators; `order` is an object).

## Planted bugs (recipe step 5)

Each was planted alone in a copy and the suite run (`test/parity/liquid.test.ts`); all were
caught, then the file was restored from the copy:

| Bug                                                                    | Caught by                                     |
| ---------------------------------------------------------------------- | --------------------------------------------- |
| `number`: no fallback to the integer when the fraction fails (`1.5a`)  | `number[0]`, random input, real files         |
| `comment`: lookbehind edge, body allowed to be empty                   | `comment[0]`, random input                    |
| raw filter: a `raw` tag inside a raw section opens it again            | random input, long input, real files          |
| `operator`: `contains(?=\s)` only for a space (not U+00A0, U+2028, \v) | `operator[0]`, random input (with whitespace) |
| tag pattern: `{%}` closes on its own `%` (`%}` from `p + 1`)           | random input, long input                      |

## Growth

The growth search (`check-language`) reported one input above 8x in its first run (none in the
final run):
`{% commentary %}{%  comment  %}\n{{ a }}\n{%  endcomment  %}comment` repeated, at 6 ms (timer
noise at that size). Measured by hand (tsx, best of three):

| Unit (repeated)        | 4k: ours / Prism | 16k: ours / Prism | 64k: ours / Prism  |
| ---------------------- | ---------------- | ----------------- | ------------------ |
| that unit              | 4.4 / 5.0 ms     | 6.4 / 3.8 ms      | 10.0 / 69.6 ms     |
| `{% comment %}{{ a }}` | 2.3 / 4.6 ms     | 6.5 / 24.1 ms     | 17.7 ms / overflow |
| `{{{"{%`               | 0.4 / 2.1 ms     | 0.4 / 30.0 ms     | 2.6 / 323 ms       |
| `{% '""`               | 0.1 / 0.6 ms     | 0.3 / 6.1 ms      | 1.0 / 98.9 ms      |
| `{% "a %}'`            | 2.3 / 3.1 ms     | 6.5 / 56.3 ms     | 22.6 ms / overflow |
| `{{ '{% " }}`          | 1.2 / 1.0 ms     | 3.4 / 14.4 ms     | 15.5 ms / overflow |
| `{% raw %}{{`          | 0.1 / 0.6 ms     | 0.3 / 9.3 ms      | 1.3 / 141 ms       |
| `{% comment %}{%`      | 0.6 / 1.1 ms     | 2.4 / 7.8 ms      | 12.9 / 184 ms      |

Ours is linear on all of them. Prism is quadratic where openers lack closes (its tag regex
searches to the end from every opener) and overflows its stack on many placeholders in one markup
string (markup-templating's `walkTokens` recurses once per placeholder); `test/parity/liquid.test.ts`
has `growth()` cases for these. Inside one long tag (a comment and an output tag of repeated
`'a" `, `"`, `'`, `| `, `. `, `1a`, `a.first`, `-%}`), both are linear: only `string` is greedy,
and the only tokens before it (`comment`, `delimiter`) sit at a tag's two ends, so there is no
rematch cascade.

## Speed

`check-language` (final run): 191 files, 796,738 characters: cold ours 130.9 ms, Prism 165.1 ms;
warm ours 85 ms, Prism 136 ms (ratio 0.63). An earlier run gave warm 95.3 / 145.3 ms (0.66).

## For a reviewer

- No `.liquid` files exist on this machine. `test/corpus/liquid.txt` lists 53 local templates in
  the same tag syntax (Twig from phpactor, Jinja/Django from diff-cover, Sphinx and
  rainbow-delimiters' samples, Vue): they test the tag pattern, the raw filter and the grammar,
  but not Shopify-style Liquid. The real Liquid is the 126 GitHub files in
  `test/corpus/github.json`; RosettaCode has no Liquid.
- The raw filter is only tested through whole-language comparisons (it is no grammar pattern).
