# t4-cs

`src/languages/t4-cs.ts`: prism-t4-cs.js, `Prism.languages['t4-templating'].createT4('csharp')`.
Prism's `t4` is the same object (an alias). The grammar is built by `createT4` in
`src/languages/t4-templating.ts`, a port of prism-t4-templating.js's function: a pure function of
the inner grammar and its Prism id (t4-vb builds on it with VB.NET). Each call makes new grammar
objects, as Prism's does; only the inner language (C#) is shared, by reference
(`scripts/dump-grammar.ts t4-cs 3` shows `inside=csharp`).

| Token type                   | Pattern                                                 | Notes                                            |
| ---------------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| `block`                      | `/<#[\s\S]+?#>/`                                        | not greedy; no alias                             |
| › `directive`                | `/<#@[\s\S]*?#>/`                                       | alias `block`                                    |
| › `expression`               | `/<#=[\s\S]*?#>/`                                       | alias `block`                                    |
| › `class-feature`            | `/<#\+[\s\S]*?#>/`                                      | alias `block`                                    |
| › `standard`                 | `/<#[\s\S]*?#>/`                                        | alias `block`                                    |
| ›› `delimiter`               | `/^<#X\|#>$/`                                           | alias `important`                                |
| ›› `content`                 | `/[\s\S]+/`                                             | C# (alias `language-csharp`), or the directive's |
| ››› `attr-value` (directive) | `/=(?:("\|')(?:\\[\s\S]\|(?!\1)[^\\])*\1\|[^\s'">=]+)/` | inside `punctuation` `/^=\|^["']\|["']$/`        |
| ››› `keyword`, `attr-name`   | `/\b\w+(?=\s)/`, `/\b\w+/`                              |                                                  |

Every pattern is not greedy, so each runs on the text between the tokens before it.

## Prism quirks reproduced

- `block` needs a character between `<#` and `#>` (`+?`): `<#>` is no block; `<#>x#>` and
  `<##>#>` are, and in `<##>#>` the inner `standard` (`*?`) stops at the first `#>`, leaving `#>`
  as text in the block.
- The inner patterns search the whole block, not only its start: in `<#x<#@a#>` the directive is
  `<#@a#>` and `<#x` stays plain text inside the block.
- `delimiter`'s `^` is the fragment's start: after `<#@` is cut off, a second `<#@` right after it
  (`<#@<#@#>`) is a delimiter too.
- `punctuation`'s `^=` and `^["']` apply to each fragment: in `="=a"` the `=` after the opening
  quote is punctuation, in `="'a'"` the `'` after `"` is.
- A quoted value ends at the first quote of its kind not escaped; a backslash at the end of the
  text, or no closing quote, is no value (the unquoted branch takes no quote), and the search
  goes on at the next `=`.
- `keyword` is a whole word followed by any `\s` (U+00A0, U+2028, U+FEFF, …), ASCII `\w` only.

## Planted bugs (all caught)

1. `block`'s lazy body from `s + 2` instead of `s + 3` (`<#>` as a block): block matcher test and
   every token test.
2. `delimiter`'s `^<#…` without `from === 0`: the four delimiter matcher tests.
3. A backslash not taken as an escape in a quoted value: attr-value matcher test and token tests.
4. `keyword`'s lookahead with ASCII whitespace only: keyword matcher test and the token tests
   (also with other whitespace).
5. An unquoted value that runs through `>`: attr-value matcher test and token tests.
6. `\b` dropped before a word (a match inside a word for `from` inside it): keyword and
   attr-name matcher tests.

## Growth

`scripts/growth.ts`: 0 of 643 inputs grow faster than 8x. Probed by hand (milliseconds, warm,
4k → 16k characters): Prism is quadratic where an opener has no `#>` after it (the lazy regex
scans to the end from each `<#`); ours searches for `#>` once (a later opener has no `#>` after
it either, `nextOccurrence`).

| Repeated  | Prism 4k → 16k | Ours 4k → 16k |
| --------- | -------------- | ------------- |
| `<#`      | 3.2 → 30.9     | 0.1 → 0.1     |
| `<#@`     | 2.5 → 27.4     | 0.1 → 0.0     |
| `<#=`     | 1.4 → 21.9     | 0.0 → 0.0     |
| `<#+`     | 1.2 → 20.0     | 0.0 → 0.0     |
| `<#@<#`   | 1.5 → 26.1     | 0.0 → 0.0     |
| `<#@ a="` | 0.7 → 12.7     | 0.0 → 0.0     |

These are in `test/parity/t4-cs.test.ts` (`growth`). Closed blocks with C# inside (`<#"#>`,
`<#/*#>`, `<# " #>` with one block around many strings, a directive with many `="` or `='"`)
are linear in both; their cost is C#'s own. No rematch cascades: every pattern is not greedy.

## Speed

`check-language`: `"warmMs":{"ours":9.3,"prism":5.9}`, ratio 1.58 (an earlier run: 1.77) (70 files, 579k characters,
mostly C# and PowerShell files where the block's search is the only work).

## For a reviewer

- Real code is thin: no T4 templates on this machine, none for t4-cs in `test/corpus/github.json`
  and no RosettaCode language. `test/corpus/t4-cs.txt` lists PowerShell files with `<# … #>`
  block comments (real `<# … #>` blocks, C# tokens inside) and the C# corpus as plain text;
  Prism's fixtures add its two t4-cs tests.
- `t4-templating.ts` exports no `definition`: Prism's `t4-templating` language is an empty grammar
  (only the non-enumerable `createT4`), left to whoever adds it.
