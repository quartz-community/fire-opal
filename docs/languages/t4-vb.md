# T4 (VB)

`src/languages/t4-vb.ts`, from `prism-t4-vb.js`: `Prism.languages['t4-templating'].createT4('vbnet')`.
The builder is `src/languages/t4-templating.ts` (`createT4(inner, insideLang)`), a pure function
that mirrors `prism-t4-templating.js` pattern for pattern; T4 (C#) is built with it too. No hook.
`Prism.languages['t4-templating']` itself has no token types (only the non-enumerable
`createT4`), so it gets no `definition` of its own.

Grammar (`npx tsx scripts/dump-grammar.ts t4-vb 3`): one token type, `block` `<#[\s\S]+?#>` (not
greedy), whose inside tries, in order, `directive` `<#@…#>`, `expression` `<#=…#>`,
`class-feature` `<#+…#>` and `standard` `<#…#>` (each `<#X[\s\S]*?#>`, alias `block`), each with
`delimiter` `^<#X|#>$` (alias `important`) and `content` `[\s\S]+`. A directive's content has
`attr-value` (with `punctuation` `^=|^["']|["']$`), `keyword` `\b\w+(?=\s)` and `attr-name`
`\b\w+`; the other blocks' content is VB.NET (alias `language-vbnet`), Obsidian's
`Prism.languages.vbnet` object itself, i.e. ours (`src/languages/vbnet.ts`, with xml-doc's
`doc-comment`): the suite checks Prism's copy is alike and stops there (VB.NET has its own suite).
No shared file was changed (`registry.ts` is generated).

## Prism quirks reproduced

- **`block` needs one character between `<#` and `#>`** (`+?`): `<##>` is no block, `<#>a#>` is
  one (the `#>` overlapping the opener doesn't close it). The inner patterns take zero (`*?`):
  `<#@#>`, `<#=#>` and `<#+#>` are blocks whose only tokens are their two delimiters.
- **The first `#>` closes**, also inside a VB string or comment: `<# Dim s = "#>" #>` is the block
  `<# Dim s = "#>` (its content ` Dim s = "` holds no string) and ` #>` is text.
- **Inner patterns run on fragments**: a block `<# x <#@ a #>` is matched as a whole, then
  `directive` takes `<#@ a #>` out of it and `<# x` is left as plain text (no `#>` after it).
  `delimiter`'s `^` holds at each new fragment's start, so `<#<# x #>` has two opening delimiters.
- **`attr-value`**: a quoted value takes `\` escapes (`="a\"b"` is one value); an unclosed quote
  or one ending in a lone `\` is no value, and the bare alternative can't start at a quote, so
  the next `=` is tried. A bare value stops at whitespace (JavaScript's `\s`: U+00A0, U+2028 too),
  quotes, `>` and `=` (`==x` gives the value `=x` at the second `=`).
- **`keyword` vs `attr-name`**: a word followed by whitespace is a keyword (`template `), one
  followed by anything else (`=`, end of the directive's content) an attribute name. `\b` before
  `\w`: only whole words.

## Planted bugs (recipe step 5)

Each planted alone into a saved copy of `t4-templating.ts`, restored with `cp`:

| Bug                                                                              | Caught by                                                                               |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `block` closes on a `#>` right after `<#` (`+?` read as `*?`: backtracking/edge) | `block[0]`, random input (all kinds)                                                    |
| `keyword`'s lookahead `(?=\s)` holds at the fragment's end                       | `keyword[0]`, random input (all kinds), real files                                      |
| a `\` escape skips only itself (escape rule: `\"` closes the value)              | `attr-value[0]`, random input (all kinds)                                               |
| bare values stop only at ASCII whitespace (U+00A0, U+2028, `\v` accepted)        | `attr-value[0]`, random input (all kinds)                                               |
| `\b` before a word dropped (a word may start inside a word)                      | `keyword[0]`, `attr-name[0]` (matcher level only; at token level both scan whole words) |
| closing `punctuation` only for `"` (not `'`)                                     | `punctuation[0]`, random input (all kinds)                                              |
| `delimiter`'s `#>$` accepted anywhere in the fragment                            | all four `delimiter[0]`                                                                 |

## Growth

The growth search (`check-language`) reported one input over 8x, `#End<# Dim s = "#>" #>`
(ours 9.2x, Prism 7.1x, both at 6 ms for the large text): measuring by hand it is linear for both
(64k characters: ours 8.6 ms, Prism 8.2 ms; 16k: 2.7 and 2.2 ms), noise at a few milliseconds.

Probed by hand at 4k, 16k and 64k characters, ours against Prism: unclosed openers (`<#`, `<#"`,
`<#'`, `"<#`, `<#="`, `<# REM`, `<#@ a="`), closed blocks with VB strings and comments inside
(`<# "x #>`, `<#''' #>`, `<#=#>"`, `x #> <#`), and one long directive (`<#@ ` + unit + ` #>`) with
open, escaped and bare attribute values (`="`, `='`, `='a\`, `="\"`, `a=`, `==' `, `x='"`). All are
linear here. Prism is quadratic on unclosed openers, which its `block` regex scans to the end
from each `<#`, at 64k characters:

| Input (repeated) | Prism  | ours   |
| ---------------- | ------ | ------ |
| `<#`             | 244 ms | 0.2 ms |
| `<#"`            | 319 ms | 0.1 ms |
| `<#="`           | 123 ms | 0.1 ms |
| `<#@ a="`        | 126 ms | 0.0 ms |

Ours finds the first `<#` and the first `#>` after it with `nextOccurrence`; if that `<#` has no
`#>` after it, no later one has. These four are in `test/parity/t4-vb.test.ts` as growth cases.

## Corpus

Thin: RosettaCode has no T4, `test/corpus/github.json` lists no T4 (VB) files, and there are no
T4 templates on this machine (the `.tt` files found are Ruby bundler templates), so the real
files are Prism's one fixture (`tests/languages/t4-vb/`). The random inputs carry the coverage
(every matcher over 1,000 hits); VB.NET's own corpus tests the inner grammar.

## Speed

`check-language` (Prism's one fixture, 208 characters): warm, ours 0.1 ms and Prism 0.1 ms
(ratio 1.47); cold, ours 6.1 ms and Prism 4.1 ms. On the growth inputs above ours is as fast as
Prism or faster (64k characters of closed blocks: 8 to 28 ms for both).
