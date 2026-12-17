# django

`src/languages/django.ts`: prism-django.js as Obsidian loads it. No other component changes it;
the effective grammar (`scripts/dump-grammar.ts django 3`) is prismjs 1.30.0's file. Prism knows
it as `django` and `jinja2` (`Prism.languages.jinja2 = Prism.languages.django`: one grammar
object). Only `string` is greedy; no pattern has an `inside` grammar.

## Two names, two sets of hooks

prism-django.js adds markup-templating's hooks (`docs/languages/markup-templating.md`) **twice**:
once for `django`, once for `jinja2`, each checking `env.language` against its own name. So,
unlike Handlebars' aliases, both names tokenize through the placeholders:

- **`django`**: every `{{…}}`, `{%…%}` and `{#…#}` becomes `___DJANGO<i>___`, the code is
  tokenized as markup, and each tag is put back as a `django` token (alias `language-django`).
- **`jinja2`**: the same with `___JINJA2<i>___` and a `jinja2` token (alias `language-jinja2`).
  A `___DJANGO0___` in the code doesn't shift jinja2's indices, and the other way round.

`definition.tokenize` passes the fence's name as the templating language for both names
(`tokenizeTemplating`). The suite compares both names (`under its other names (jinja2)` and the
long-input tests for each).

## The tag pattern

`\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{#[\s\S]*?#\}` with `g` (`djangoTags`): at the first `{`
followed by `{`, `%` or `#` whose close (`}}`, `%}`, `#}`) comes after the opener, the tag up to
the first such close. The close can't overlap the opener: `{%}` and `{#}` are no tags, `{%%}` and
`{{}}` are. An opener without its close is skipped and the search goes on at the next `{`
(`{{ a {% b %}` is the tag `{% b %}`). Each kind remembers when it has no close left (-1), so a
run of unclosed openers doesn't search to the end each time.

## Prism quirks reproduced

- `comment` (`^\{#[\s\S]*?#\}$`, no `m`): the whole tag or nothing. It needs four characters
  (`{#}` is not a comment); `{# a #} b #}` can't occur (the tag ends at the first `#}`).
- `tag` (`(^\{%[+-]?\s*)\w+`, lookbehind, no `m`): only the first word of a `{%` tag, after one
  optional `+`/`-` and any spaces (U+00A0, U+2028 too). `{% 1 %}` gives the tag `1`; `{%  %}`
  none. As a lookbehind starting at 0 it only matches from 0. `{{` tags have no `tag`.
- `delimiter` (`^\{[{%][+-]?|[+-]?[}%]\}$`, no `m`): `{{`/`{%` with an optional sign at the start,
  else the leftmost close at the very end: `-%}` one character before `%}`. Since `tag` comes
  first, the fragment the delimiter sees is cut at the tag: in `{%- if a -%}` the opener is
  `{%-` and the close `-%}`. Neither alternative has `#`: in a `{#` tag that isn't a comment
  there is none. `{% %}}` ends with `%}}`, so `%}`… is no close (`}}` is: the leftmost start
  with `[}%]\}$`).
- `string` (`("|')(?:\\.|(?!\1)[^\\\r\n])*\1`, greedy): a backslash takes any character but a
  line terminator (`.`), so `'\` + U+2028 fails, while a bare U+2028 inside the string is fine
  (`[^\\\r\n]`). Giving units back leaves a backslash or a character that isn't the quote next,
  so the first quote the units reach closes it, or nothing. The body scan is memoized per quote
  kind (`django-string-double`, `django-string-single`) on the text a fragment is part of
  (`located`); quotes are found with `nextOccurrence` (the pattern is greedy: searched again
  after every match).
- `filter` (`(\|)\w+`, lookbehind): the word right after a `|` (`||a` gives `a` after the second
  `|`; `| x` nothing).
- `test` (`(\bis\s+(?:not\s+)?)(?!not\b)\w+`, lookbehind): the word after `is` and spaces, or
  after `is not` and spaces. Backtracking: `is not not x` has no test (after `is not `, `not` is
  refused; skipping the optional group leaves `not` + a space, refused too); `is not` at the end
  or before a non-word has none; `is nothing` and `is notx` are tests (`not` without `\b`). `\b`
  before `is` looks at the character before it even before `from` (`this x` has no test).
- `function` (`\b[a-z_]\w+(?=\s*\()`, `i` without `u`): ASCII letters only, at least two
  characters, a whole word (giving word characters back leaves one next, which is neither a space
  nor `(`). `1a(` is no function, `Foo` + U+00A0 + `(` is.
- `number` (`\b\d+(?:\.\d+)?\b`): `1.5x` is the number `1` (the fraction fails at `x`, and the
  integer part ends before `.`, a boundary); `1x`, `x1`, `1_` are no numbers; `1.5.2` is `1.5`
  then `2`.
- `boolean` (`[Ff]alse|[Nn]one|[Tt]rue`) has no `\b`: `Nonesuch`, `untrue`, `falsey` all contain
  a boolean; `TRUE` and `nOne` don't.
- `variable` (`\b\w+\b`) and `punctuation`: `@`, `$`, `?` and non-ASCII letters are left as text.

## Planted bugs

Each bug was planted alone in a copy of `django.ts` (saved first, restored with `cp`) and
`test/parity/django.test.ts` run (without the growth block):

| Bug                                                                                | Caught by                                                                            |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `number`: no fallback to the digits when the fraction fails (`1.5x`; backtracking) | `number[0]`, random, whitespace, long, `jinja2` tokens                               |
| `test`: `\b` before `is` ignores the character before `from` (lookbehind edge)     | `test[0]`                                                                            |
| `string`: a backslash escapes a line terminator (escape rule)                      | `string[0]`, random, whitespace, long, `jinja2` tokens                               |
| `string`: U+2028 ends it like CR and LF (line terminator)                          | `string[0]`, random, whitespace, long, `jinja2` tokens                               |
| `function`: `[a-z_]` without the `i` flag's folding (case folding)                 | `function[0]`, random, whitespace, long, `jinja2` tokens                             |
| tag pattern: the close may overlap the opener (`{%}` a tag)                        | random, whitespace, long, `jinja2` tokens                                            |
| `test`: drop the "`not` with no space after it" early exit                         | not caught: equivalent (the next check fails on the same input)                      |
| tag pattern: a remembered close one position before the needed one reused          | not caught: equivalent (a close found was returned, and the search goes on after it) |

The last two are equivalent rewrites: after `not` with a non-space non-word next, `\w` fails at
the same position; and a close of a kind is only remembered when it was returned with its tag,
after which the search continues past it, so only "no close left" (-1) is ever reused.

## Growth

`check-language.ts`'s growth search: 0 of 630 inputs grow faster than 8x for 4x the text on a
quiet run. On a run while other jobs loaded the machine (cold speed 6x slower than the quiet run)
it reported 9 of 630 as REVIEW, all at 6 to 15 ms for 16k characters, where timer noise decides
the ratio: `/\"{% if a %}` (ours 12.0x, Prism 38.8x), `</style>is  not  {% for i in range(10) %}`
(11.2x, Prism 0.9x), `<a href="'\ 'important` (9.2x, 20.7x), `{%%}'>-` (9.0x, 11.2x),
`{% for i in range(10) %}{%+*` (10.7x, 1.1x), `___~{% endfor %}` (8.0x, 27.8x),
`{%block content%}.` (8.6x, 17.3x), `truein<div>` (9.3x, 1.8x), `{# c #}` (9.2x, 12.9x). Each
was rerun with `growth()` (CPU time, from 16k characters up to where the small text takes 20 ms,
best of five): all nine under 10x for 4x, i.e. linear. A second loaded run flagged six others (`,<a b=false` ours 8.1x /
Prism 8.2x, `_a(<style>` 12.2x / 1.4x, `<style>&amp;` 11.0x / 10.6x, `{{-\t{#}#}` 16.4x / 19.4x,
`{%%}'>-` 8.5x / 26.3x, `{% include "x.html" with a=b %}|1.5` 11.6x / 2.6x, at 8 to 31 ms):
all six linear under `growth()` too. The flagged set changes from run to run. Those where Prism grows are `growth()`
cases in `test/parity/django.test.ts`.

Probed by hand against Prism **with** its hooks (as Obsidian runs it), 4k → 16k characters
(best of three; ours from `dist/`): units repeated in the code, and units repeated inside one
tag. Prism is quadratic on all of these; ours is linear:

| Input                         | Ours (4k → 16k)                                  | Prism (4k → 16k)       |
| ----------------------------- | ------------------------------------------------ | ---------------------- |
| `{{\|}}x` repeated            | 2.2 → 5.1 ms, 2.3x                               | 6.9 → 189.1 ms, 27.6x  |
| `{{'}}x` repeated             | 1.7 → 7.1 ms, 4.2x                               | 6.1 → 126.8 ms, 20.7x  |
| `{{{%}}x` repeated            | 1.4 → 4.5 ms, 3.2x                               | 3.4 → 111.0 ms, 32.6x  |
| `{{is }}x` repeated           | 1.8 → 14.6 ms (noise; 4.x in `growth()` at 64k+) | 7.1 → 74.6 ms, 10.5x   |
| `{{ ` + `\'` repeated + ` }}` | 2.4 → 5.8 ms, 2.4x                               | 11.7 → 202.2 ms, 17.2x |
| `{% ` + `'\` repeated + ` %}` | 1.7 → 8.4 ms, 5.0x                               | 12.7 → 193.2 ms, 15.2x |
| `{{ ` + `\"` repeated + ` }}` | 2.1 → 5.8 ms, 2.8x                               | 11.2 → 177.3 ms, 15.9x |

- **Many tags in one string**: Prism's placeholder walk recurses once per placeholder (and
  overflows its stack at a few thousand); markup-templating's port puts them back in a loop.
- **Strings from every quote inside one tag** (`\'` repeated): each escaped quote opens a string
  that fails at the end of the line; the body scan is memoized per quote kind on the whole text.
- **Unclosed openers** (`{%{{{#` repeated): the tag pattern remembers that a kind has no close
  left.

Also probed (all linear for ours, 1.6x to 6x): every unit of `'`, `"`, `\'`, `\"`, `'"`, `"'`,
`'a`, `'\`, `is not `, `is not not `, `|`, `f (`, `1.5.`, `{#`, `{{`, `{%`, `'{#`, `"{{`, `'#}`,
`'%}`, `%}'`, `{%-`, `'\n` and others, alone, inside one `{{ }}`, `{% %}` or `{# #}`, as whole
tags, and after an unclosed `{% `. No input was found where ours is quadratic. The repeated-tag
units and `{%{{{#`, `"{% a %}` are `growth()` cases in `test/parity/django.test.ts` (both names).
The single-tag cases can't be written as `growth()` units (a unit is repeated whole).

## Speed

From `scripts/check-language.ts django`, on the 207 corpus files (709 k characters), final run:
`{"coldMs":{"ours":114,"prism":59.8},"warmMs":{"ours":26.6,"prism":23},"warmRatio":1.16}` (earlier
runs: 1.24 quiet, 1.33 and 1.53 while other jobs loaded the machine).
Against Prism with its hooks (by hand): warm 27.0 ms against 21.9 ms (1.23x), `jinja2` 26.2 ms
against 21.2 ms (1.24x). Most of the time is markup on the code with placeholders.

## For a reviewer

- No RosettaCode language for Django. The corpus is the 130 GitHub files of `github.json`,
  Prism's fixtures, and 66 local files (distinct by content): diff-cover's and pandas' Jinja
  templates, matplotlib's `all_figures.html`, Sphinx `_templates` (highway, inkscape), the
  rainbow-delimiters and nvim-treesitter Django/Jinja samples, staticjinja's test template, and
  phpactor's Twig templates (Twig, not Jinja, but the same `{{ }}`/`{% %}` syntax: parity holds
  for any input).
- prettier wrote U+00A0 and U+2028 in `django-pieces.ts` as the characters themselves (they were
  `\u` escapes).
