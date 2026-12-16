# handlebars

`src/languages/handlebars.ts`: prism-handlebars.js as Obsidian loads it. No other component
changes it; the effective grammar (`scripts/dump-grammar.ts handlebars 3`) is prismjs 1.30.0's
file. Prism knows it as `handlebars`, `hbs` and `mustache` (one grammar object). No pattern is
greedy, so there are no rematches; the only inside grammar is `brackets`' own (not another
language's).

## Two ways to tokenize

prism-handlebars.js adds markup-templating's hooks (`docs/languages/markup-templating.md`):

- **Under `handlebars`**: every `{{…}}` / `{{{…}}}` becomes a placeholder
  (`___HANDLEBARS0___`), the code is tokenized as **markup**, and each tag is put back as a
  `handlebars` token (alias `language-handlebars`) holding the tag tokenized with this grammar.
  A code with no tag is tokenized as markup all the same (Prism switches the grammar before it
  knows).
- **Under `hbs` and `mustache`**: the hooks check `env.language === 'handlebars'`, so they don't
  apply. The grammar runs on the whole code: `delimiter` only finds `{{` at the very start and
  `}}` at the very end, `block` only at the very start, and markup is `punctuation` and
  `variable`. The parity suite compares the aliases too.

`definition.tokenize` picks between the two by the fence's name (`tokenizeTemplating`).

## The tag pattern

`\{\{\{[\s\S]+?\}\}\}|\{\{[\s\S]+?\}\}` with `g` (`handlebarsTags`): at the first `{{`, a triple
tag up to the first `}}}` at least one character after `{{{`, else a double one up to the first
`}}` at least one character after `{{`. A `{{` with no `}}` after it means no tag after it either.
`{{{}}}}` is one triple tag (the body is `}`); `{{{a}}` is a double tag `{{{a}}` (body `{a`);
`{{}}` is no tag (`{{}}}` is: the body is `}`). The next `}}}` and `}}` are kept between calls
(the starts only grow), so a run of `{{{` without `}}}` doesn't search to the end every time.

## Prism quirks reproduced

- `comment` (`\{\{![\s\S]*?\}\}`) is a tag's comment, and it isn't greedy: a later `{{!` can only
  close at the same `}}` or none. `{{!-- a }} b --}}` is the comment `{{!-- a }}`.
- `delimiter` (`^\{\{\{?|\}\}\}?$`, no `m`): the leftmost start wins, so at the end `}}}` is found
  one character before `}}` (`}}}}` gives `}` then the delimiter `}}}`). At the start `{{{` is
  tried before `{{` (and before any closing delimiter).
- `string` (`(["'])(?:\\.|(?!\1)[^\\\r\n])*\1`, no lookbehind: the group is the quote): a
  backslash takes any character but a line terminator (`.`), so `'\` + U+2028 fails, while a bare
  U+2028 inside the string is fine (`[^\\\r\n]`). Giving units back leaves a backslash or a
  character that isn't the quote next, so the first quote the units reach closes it, or nothing.
- `number`: a digit with no word character before it always matches (`\b\d+…` has nothing after
  it to fail). `0x` takes hex digits only if a non-word character follows the whole run (giving
  digits back leaves a word character next): `0x1g` is the number `0` (then `x1g` is a
  variable). `0X1` is `0`. `1.` and `1.e5` are numbers (`\.\d*`), `2e` is `2`, `2e+` is `2`,
  `3e+4` is one number, `E` too. `.5` needs no word character before the dot (`\B`): `a.5` has
  no `.5`; inside a word nothing matches (`x1`, `a1.5`'s `1`).
- `block` (`^(\s*(?:~\s*)?)[#\/]\S+?(?=\s*(?:~\s*)?$|\s)`, lookbehind, no `m`): only from the
  start of the text (of a tag, once the delimiter is cut off: `{{#if a}}` → `#if`; `{{~#if}}` →
  `#if` after the `~`, which is left for `punctuation`). Giving spaces back leaves a space or a
  `~` next, never `#` or `/`, so the `#` or `/` sits after the spaces and the one optional `~`.
  The lazy `\S+?` takes at least one character (`#~` alone is a block; `#` alone is not), then stops before a space, the end, or a `~` with only spaces after it
  (`{{#with~}}` → `#with`). As a lookbehind, it must start at `from`: the matcher only matches
  from 0.
- `brackets` (`\[[^\]]+\]`): `[]` is no bracket (the search moves on to the next `[`); a bracket
  spans line breaks. Inside, `[` and `]` are punctuation and the rest one variable.
- `punctuation` has `:` and `.`, `variable` doesn't exclude them: `punctuation` comes first, so
  `x:y` is `x`, `:`, `y`. `-`, `?`, `$` and `_` are no punctuation (variables).
- `boolean`: `true` and `false` as words (`trueish` is a variable).

## Planted bugs

Each bug was planted alone in a copy of `handlebars.ts`, the suites run
(`test/parity/handlebars.test.ts`, `test/parity/markup-templating.test.ts`), and the file restored
from the copy (`cp`):

| Bug                                                                                       | Caught by                                                       |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `0x` with a word character after the hex run: no fallback to the decimal (backtracking)   | `number[0]`, random tokens (all kinds, aliases too)             |
| `block`'s lookbehind may start before `from` (within the leading spaces; lookbehind edge) | `block[0]`                                                      |
| `string`: a backslash escapes U+2028 (escape rule, line terminator)                       | `string[0]`, random tokens (all kinds, aliases too)             |
| `string`: U+2028 ends it like CR and LF (line terminator)                                 | `string[0]`, random tokens (all kinds, aliases too)             |
| exponent: only a lower-case `e` (case)                                                    | `number[0]`, random tokens (all kinds, aliases too)             |
| `string`: an end past the fragment is taken (whole-text memo mapped back wrongly)         | long random tokens (both suites of long texts, every name)      |
| tag pattern: a triple tag with an empty body (`{{{` + `}}}` at `p + 3`)                   | `buildPlaceholders` random cases, random and long random tokens |

All were caught on the first run. markup-templating's helpers have their own planted bugs
(`docs/languages/markup-templating.md`).

## Growth

`check-language.ts` (its growth search times Prism's tokenize **without** the hooks, i.e. the
grammar on the whole code) found, before the fixes below, a dozen inputs where ours grew 17x to
28x from 4k to 16k characters: every unit with tags, which Prism's walk (and our first port of
it) handles in O(n²) copying, with one recursion level per placeholder. After the fixes it
reports 0 of 565.

Timed by hand against Prism **with** its hooks (the way Obsidian runs it), at 4k, 16k and 64k
characters (ours, then Prism; growth for each 4x of the text):

| Name         | Unit repeated  | Ours (16k → 64k)    | Prism (4k → 16k → 64k)                  |
| ------------ | -------------- | ------------------- | --------------------------------------- |
| `handlebars` | `{{a}}`        | 4.1 → 19.5 ms, 4.7x | 3.8 → 72.9 ms (18.9x) → stack overflow  |
|              | `"{{a}}"`      | 2.0 → 10.3 ms, 5.1x | 3.1 → 64.7 ms (20.8x) → stack overflow  |
|              | `<!--{{a}}`    | 2.8 → 8.6 ms, 3.1x  | 1.6 → 37.2 ms (22.7x) → stack overflow  |
|              | `<a b='{{c}}`  | 8.1 → 30.3 ms, 3.8x | 5.6 → 100.3 ms (18.0x) → stack overflow |
|              | `{{'}}`        | 2.5 → 12.6 ms, 5.1x | 2.9 → 71.0 ms (24.1x) → stack overflow  |
|              | `{{{a}}`       | 2.6 → 10.8 ms, 4.1x | 2.3 → 47.0 ms (20.2x) → stack overflow  |
|              | `{{"`          | < 0.1 ms            | 0.7 → 8.6 → 137.3 ms (12.0x, 15.9x)     |
|              | `<a href="{{`  | 4.9 → 18.0 ms, 3.7x | 2.1 → 33.0 → 545.7 ms (15.3x, 16.5x)    |
|              | `<b>{{a}}</b>` | 5.2 → 25.7 ms, 4.9x | 1.7 → 6.0 → 27.0 ms (3.5x, 4.5x)        |
| `hbs`        | `\'`           | 4.6 → 20.1 ms, 4.4x | 10.6 → 153.0 → 2,412 ms (14.4x, 15.8x)  |
|              | `\"`           | 3.3 → 18.0 ms, 5.5x | 9.5 → 150.0 → 2,396 ms (15.8x, 16.0x)   |
|              | `\"'a'`        | 3.1 → 15.8 ms, 5.1x | 5.6 → 79.6 → 1,250 ms (14.2x, 15.7x)    |
|              | `[`            | 1.6 → 8.0 ms, 4.9x  | 9.8 → 144.6 → 2,339 ms (14.7x, 16.2x)   |
|              | `{{!`          | 1.6 → 8.5 ms, 5.5x  | 6.4 → 23.4 → 373.2 ms (3.6x, 15.9x)     |
|              | `{{!"`         | 5.3 → 7.8 ms, 1.5x  | 2.3 → 16.5 → 252.5 ms (7.1x, 15.3x)     |

What made each linear:

- **Many tags in one string** (`{{a}}`, `"{{a}}"`, `<!--{{a}}`, …): Prism's walk recurses once
  per placeholder and copies each level's result into the level above; it overflows its stack at
  3,000 to 4,000 placeholders in one string (the `RangeError` propagates out of
  `Prism.highlight`). Ours puts them back in a loop (markup-templating's `expand`). Where Prism
  can't tokenize at all, ours gives the tokens Prism's algorithm would give with an unbounded
  stack; the suite compares up to 1,500 repetitions.
- **Tags between tags** (`<b>{{a}}</b>`): Prism is linear, ours wasn't at first (25x from 16k to
  64k): splicing each replacement into a long token list moved the rest of the list every time.
  The walk now rebuilds the list once.
- **The tag pattern** (`{{{a}}`, `{{"`, `<a href="{{`): Prism's regex searches the rest of the
  text for `}}}` from every `{{{`, and the index loop runs `indexOf` over the whole code once per
  tag (O(n) each). Ours keeps the next `}}}` and `}}` between matches and collects the indices
  that occur in one scan.
- **Strings from every quote** (`\'`, `\"`, `\"'a'` under `hbs`): an escaped quote opens a string
  that fails at the end of the line, once per quote. The body scan is memoized per quote kind
  (`handlebars-string-double`, `handlebars-string-single`) on the whole text (`located`): the
  fragments keep changing as `'a'` strings and later tokens cut them, so a memo per fragment
  would die with it. An end inside the fragment stands, one past it is no string there.
- **Unclosed brackets and comments** (`[`, `{{!`): one search for `]` (or `}}`) decides for every
  later `[` (or `{{!`) too: none after the first means none after the later ones.

The first six and `<b>{{a}}</b>` (`handlebars`) and the six `hbs` units are `growth()` cases in
`test/parity/handlebars.test.ts`, with `{{"` and `<a href="{{` (`handlebars`). Hand probes of
markup openers mixed with tags (`<!--{{a}}`, `{{a}}<!--`, `<![CDATA[{{a}}`, `<{{a}}`,
`<script>{{a}}`, `<style>{{a}}`, `{{!--<!--`, `<!--{{!`, placeholder look-alikes such as
`___HANDLEBARS0{{x}}___`) and of quote and comment openers under `hbs` (`"'`, `'"`, `"a`,
`{{!"`, `"{{!`, `["`, `"[`) were all linear for ours (3x to 6x for 4x the text). No input was
found where ours is quadratic.

## Speed

From `scripts/check-language.ts handlebars`, on the 61 corpus files (92 k characters):
`{"coldMs":{"ours":40.7,"prism":7.8},"warmMs":{"ours":10,"prism":2.4},"warmRatio":4.22}`
(REVIEW).

That compares ours, with the hooks (markup on the whole file, then each tag), against
`Prism.tokenize(text, Prism.languages.handlebars)`, which is neither what Obsidian does nor the
same work: `compare-speed.ts` calls Prism without hooks. Against Prism **with** its hooks (the
same passes, `before-tokenize`, tokenize, `after-tokenize`): warm 9.7 ms against 6.0 ms, **1.62x**;
under `hbs` (no hooks on either side) 3.3 ms against 2.8 ms, **1.20x**. Split up: markup on the
codes with placeholders is 5.6 ms (ours) against 2.8 ms (Prism), the 1,155 tags 1.35 ms against
1.17 ms. The difference is markup's (`src/languages/markup.ts`, not changed here).

## For a reviewer

- The corpus is every distinct `.hbs`, `.handlebars` and `.mustache` file under 60 KB on this
  machine (61 after removing duplicates by content): conventional-changelog presets, jsdoc2md
  README templates (in `node_modules` of local repositories and of basedpyright), clang-doc's
  Mustache templates, an mdBook theme's `head.hbs`, a flake template, nvim-treesitter and
  nvim-ts-autotag samples, VSCodium's codicons templates, yargs' completion script, lunr's and
  hogan.js' test templates.
- markup-templating's walk is not a literal port: it gives the same result as Prism's recursion
  in a loop (see `docs/languages/markup-templating.md`), and two of its re-walks could not be
  exercised by any input found.
- Prism throws `RangeError` on a string with more than about 3,000 placeholders; ours returns
  tokens. Obsidian would then show such a block unhighlighted; we highlight it.
