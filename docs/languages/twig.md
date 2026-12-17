# twig

`src/languages/twig.ts`: prism-twig.js as Obsidian loads it. No other component changes it; the
effective grammar (`scripts/dump-grammar.ts twig 3`) is prismjs 1.30.0's file. Prism knows it as
`twig` only (no aliases). No pattern is greedy, so there are no rematches; the only inside grammar
is `string`'s own (`punctuation`, not another language's).

## How it is tokenized

prism-twig.js adds markup-templating's hooks (`docs/languages/markup-templating.md`), and with no
alias they always apply: every tag becomes a placeholder (`___TWIG0___`), the code is tokenized as
**markup**, and each tag is put back as a `twig` token (alias `language-twig`) holding the tag
tokenized with this grammar. `definition.tokenize` is `tokenizeTemplating` with `twigTags`.

## The tag pattern

`\{(?:#[\s\S]*?#|%[\s\S]*?%|\{[\s\S]*?\})\}` with `g` (`twigTags`): at a `{` followed by `#`, `%`
or `{`, the tag up to the first `#}`, `%}` or `}}` that starts two characters after the `{` or
later (the second character is taken by the opening, so `{#}`, `{%}` and `{{}` close nothing,
while `{{}}`, `{##}` and `{%%}` are tags). With no such close the search goes on at the next `{`:
`{{#a#}` is the comment `{#a#}` one character in. Each kind closes only at its own close: `{%}}`
is no tag, `{{ '}}' }}` is the tag `{{ '}}` (the pattern knows no strings). The next close of
each kind is kept between calls (the starts only grow), so a run of opens without a close stays
linear (Prism searches to the end from each: quadratic, see Growth).

## Prism quirks reproduced

- `comment` (`^\{#[\s\S]*?#\}$`, no `m`): only a whole fragment; the lazy body still has to reach
  the end, so it is "starts with `{#`, ends with `#}`, at least four characters" (`{#}` is no
  comment: it is no tag either).
- `tag-name` (`(^\{%-?\s*)\w+`, lookbehind, alias `keyword`): only from the start of a `{%` tag;
  `-?` and `\s*` give back only a `-` or spaces, never a word character, so the name is after all
  of them (`{%- if` → `if`; `{%-  -%}` and `{% 'x' %}` have none). `\s` includes U+00A0, U+2028
  and the rest of JavaScript's spaces. As a lookbehind it must start at `from`: from 0 only.
  Expression tags `{{ if }}` get no tag name (`if` is a `keyword` there).
- `delimiter` (`^\{[{%]-?|-?[%}]\}$`, no `m`): `{{`/`{%` (with a `-`) at the start, else `}}`/`%}`
  at the end, from the `-` before it when there is one (the leftmost start). `{#` and `#}` are no
  delimiters (comments are matched whole first). `~` trim markers are not part of it (`{%~` is `{%`
  then the operator `~`).
- `string` (`("|')(?:\\.|(?!\1)[^\\\r\n])*\1`, the same regex as Handlebars'): a backslash takes
  any character but a line terminator (`.`), so `'\` + U+2028 fails, while a bare U+2028 inside
  the string is fine. The first quote the body reaches closes it. Inside, `^['"]|['"]$` gives the
  first quote and the last (on the string's own text).
- `number`: unlike Handlebars', the hex alternative has no `\b` after it, so `0x1fz` is `0x1f`
  then `z`; `0xg` falls back to `0`. `1.`, `1.e5`, `.5` (no word character before the dot), `2e`
  is `2`. Inside a word nothing matches.
- `operator[0]` (`(\s)(?:and|…|starts with)(?=\s)`, lookbehind): a word operator needs a space
  (any `\s`) right before and after it; the spaces inside `ends with`, `same as`, `starts with`
  are a single ASCII space (`ends\twith` is no operator: plain text). The lookahead space isn't
  consumed, so it serves as the next operator's lookbehind: `in in` gives two operators.
- `operator[1]`: `!` alone is no operator (nor punctuation: plain text); `===` is `==` `=`,
  `***` is `**` `*`, `?:` is one operator but `??` two.
- `keyword` is `even`, `if`, `odd` only; `boolean` includes `null`.

## Planted bugs

Each bug was planted alone in a copy of `twig.ts`, `test/parity/twig.test.ts` run, and the file
restored from the copy (`cp`):

| Bug                                                                               | Caught by                         |
| --------------------------------------------------------------------------------- | --------------------------------- |
| hex number keeps Handlebars' `\b` after the run (backtracking: `0x1g`)            | `number[0]`, random tokens        |
| `string`: a backslash escapes a line terminator (escape rule)                     | `string[0]`, random tokens        |
| `string`: U+2028 ends it like CR and LF (line terminator)                         | `string[0]`, random tokens        |
| word operator: the lookbehind space may be at `from - 1` (lookbehind edge)        | `operator[0]`                     |
| closing delimiter without its `-` (leftmost start)                                | `delimiter[0]`, random tokens     |
| tag pattern: the close searched from the `{` + 1 (`{#}` closes)                   | random tokens, long random tokens |
| exponent: only a lower-case `e` (case)                                            | `number[0]`, random tokens        |
| `tag-name`: only ASCII whitespace skipped (U+00A0 etc.)                           | `tag-name[0]`, random tokens      |
| `string`: an end past the fragment is taken (whole-text memo mapped back wrongly) | not caught: equivalent (below)    |

The last one is equivalent: a string fragment of a tag is only ever cut off by `delimiter`
(`{{`, `{%`, `}}`, `%}` and a `-`) and `tag-name` (word characters) before `string` runs, so no
quote lies past the fragment in the tag it is part of. The check is kept because the matcher is
also correct for any text (it is the Handlebars matcher's rule).

## Growth

`scripts/growth.ts twig`: 0 of 649 inputs grow faster than 8x. Repeated units probed by hand
(ours vs Prism, ms, one process, warm; "overflow" = Prism's walk overflows the stack):

| Unit            | 16k: ours | 16k: Prism | 64k: ours | 64k: Prism |
| --------------- | --------- | ---------- | --------- | ---------- |
| `{{a}}`         | 11.3      | 138        | 22.6      | overflow   |
| `{% a %}`       | 4.9       | 42         | 21.5      | overflow   |
| `"{{a}}"`       | 6.6       | 84         | 27.0      | overflow   |
| `<!--{{a}}`     | 3.0       | 51         | 16.6      | overflow   |
| `{{'}}`         | 6.5       | 93         | 25.4      | overflow   |
| `{{a}}"`        | 3.5       | 133        | 17.0      | overflow   |
| `{#{{}}`        | 7.3       | 138        | 15.1      | overflow   |
| `{#`            | 0.5       | 15         | 0.8       | 255        |
| `{%`            | 0.2       | 15         | 0.7       | 230        |
| `{%}}`          | 3.6       | 66         | 16.6      | overflow   |
| `{{%}`          | 3.4       | 71         | 19.6      | overflow   |
| `<b>{% if a %}` | 6.3       | 10         | 22.4      | 21.5       |

Prism's quadratic cases are its tag regex (an open without a close searches to the end each
time) and markup-templating's placeholder walk (one recursion level per placeholder in a string;
it overflows near 64k characters). Both are linear here; each is a `growth()` case in
`test/parity/twig.test.ts`. Also probed, linear on both sides or linear here: `{{"`, `{%'`,
`{{ "{#`, `{{ '"`, `<!--{%`, `{{{%}`, `{% a {{`, `{{ a %}`, `<a href="{{`, `{% "%}`, `in`,
`{{ 0x`, `{{ ' ' }}`, `{%-`, `{{ -}}`, `{{ \'`, `'{{`, `{{"'a'`, `___TWIG0___{{a}}`.

## Speed

`check-language` (final run): 165 files, 639,491 characters: cold ours 212.6 ms, Prism 122.1 ms;
warm ours 87.5 ms, Prism 66.4 ms (1.32x; an earlier run gave 1.27x). Not profiled further: within
the 2x target. The cold gap (1.7x) was not investigated (presumably first-call JIT of the markup and Twig
matchers).

## For a reviewer

- No RosettaCode task exists for Twig; the corpus is 107 GitHub files (`test/corpus/github.json`),
  51 local phpactor templates (`test/corpus/twig.txt`, mostly PHP code generation templates) and
  Prism's fixtures. Real HTML-heavy Twig comes mostly from the GitHub files.
- The string matcher is a copy of Handlebars' (same regex) with its own memo names, rather than
  an export from `handlebars.ts`, to keep this module self-contained.
