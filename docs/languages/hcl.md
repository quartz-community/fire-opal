# HCL

`src/languages/hcl.ts`, from `prism-hcl.js` as Obsidian loads it: no other component changes it,
no hook, no other language inside it. The effective grammar (`scripts/dump-grammar.ts hcl 3`) is
prismjs 1.30.0's file. Token types in Obsidian's order: `comment`, `heredoc` (greedy, alias
`string`), `keyword` (three patterns; the first two with a `type` inside, alias `variable`),
`property` (two), `string` (greedy, `interpolation` inside, which has `type`, `keyword`,
`function`, `string` (greedy), `number`, `punctuation`), `number`, `boolean`, `punctuation`. No
shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`(?:\/\/|#).*|\/\*[\s\S]*?(?:\*\/|$)`): every opener matches, so the first one
  wins. A `/*` without its `*/` runs to the end of the fragment (`$` without `m`); `/*/` isn't
  closed. Not greedy: a string or heredoc swallows comments it overlaps.
- **`heredoc`** (`<<-?(\w+\b)[\s\S]*?^[ \t]*\1`, `m`, greedy): the name is the whole word run
  after `<<` or `<<-`; it closes at the first later line (after `\n`, `\r`, U+2028 or U+2029)
  whose text after spaces and tabs starts with the name: no `\b` after it, so `EOFX` closes
  `EOF`, and a plain `<<EOF` closes on an indented `  EOF` too. The line holding the name can't
  close it. `<<<EOF` is a heredoc from the second `<`.
- **`keyword[0]`** (`(?:data|resource)\s+"…"(?=\s+"[\w-]+"\s+\{)`, `i`): no `\b`, so
  `metadata "a" "b" {` has the keyword `data "a"`; the second name must be non-empty `[\w-]+`
  (no escapes). Its `type` is the string (the lookbehind takes the word or the spaces).
- **`keyword[1]`** (`(?:backend|module|output|provider|provisioner|variable)\s+(?:[\w-]+|"…")\s+(?=\{)`,
  `i`): the token includes the spaces before `{`, and its `type` is everything after the word,
  leading and trailing spaces included (`module "vpc" {` → `type` = `"vpc"`). `module m{` is
  no keyword (it needs a space before `{`).
- **`keyword[2]`** (`[\w-]+(?=\s+\{)`): from `from` inside a run, the rest of it.
- **`property[0]`** (`[-\w\.]+(?=\s*=(?!=))`): `a.b =` is one property; `x ==` is none.
  **`property[1]`** needs a non-empty string (`"": ` is a plain `string`).
- **`string`**: deterministic despite the alternation. A `$` is taken alone before `"`, with the
  whole `$` run after it before another `$` (so `$${x}` is no interpolation), as `${…}` before
  `{` (which must close: a `{` or an unclosed inner string inside makes the whole string fail
  from that quote), and with the next character otherwise, a backslash or a line break
  included (`"$\"` is the string `"$\"`). A `$` or `\` at the end fails it.
- **`interpolation`** (`(^|[^$])\$\{…\}`, on the string token's text): any `${` not preceded by
  `$` with a closing `}`, so `"\${x}"` has one although the string's own pattern took `\$` as an
  escape. Inside, `type` is `count|data|local|module|path|self|terraform|var` + `.` + `[\w*]+`
  (`var.` alone is a keyword then punctuation), ASCII case-insensitive (`COUNT.Index`).
- **`number`** (`\b0x[\da-f]+\b|\b\d+(?:\.\d*)?(?:e[+-]?\d+)?`, `i`): `0x1G` is `0`, `1.` keeps
  the dot, `1e+` is `1`, `-2` has no sign.
- `/i` without `u` folds ASCII letters only (`ſ` and the Kelvin sign are not `s` and `k`).

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`):

| Bug                                                                      | Caught by                                                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `0x1G` doesn't fall back to the decimal `0` (backtracking)               | `number[0]`, `interpolation > number[0]`, random input (all three)  |
| interpolation's lookbehind accepts `$` (lookbehind edge)                 | `interpolation[0]`, random input (all three), real files            |
| `$\` lets the backslash escape the next character (escape rule)          | `string[0]`, random input (all three)                               |
| heredoc lines end at LF only, not CR / U+2028 / U+2029 (line terminator) | `heredoc[0]`, random input with other whitespace, long random input |
| interpolation `type` words case-sensitive (case folding)                 | `interpolation > type[0]`, random input (all three)                 |
| `keyword[0]`'s lookahead accepts an empty `""` name                      | `keyword[0]`, random input (all three)                              |
| `property[0]` without `(?!=)`                                            | `property[0]`, random input (all three), real files                 |
| `property[1]` accepts an empty body                                      | `property[1]`, random input (all three)                             |
| `<<-` not handled                                                        | `heredoc[0]`, random input (all three), real files                  |
| heredoc indent takes spaces only, no tabs                                | `heredoc[0]`, random input (all three)                              |
| `/*/` closes                                                             | `comment[0]`, random input (all three)                              |
| a `$` run inside a string taken in pairs                                 | random input (all three); `"$$${x}"` added to the pieces for it     |
| `keyword[1]`'s `type` takes one trailing space                           | `keyword[1]`, `keyword[1] > type[0]`, random input (all three)      |
| exponent sign kept without digits (`1e+`)                                | `number[0]`, `interpolation > number[0]`, random input (all three)  |
| string / interpolation memo shared with the plain-string one             | random input (all three)                                            |
| `stringScan` without its memo                                            | the `"\` growth case (15x)                                          |
| `interpScan` without its memo                                            | the `"${"\` growth case (19x)                                       |
| `dqScan` without its memo                                                | the `"\` and `"$\` growth cases (16x)                               |
| heredoc line table rebuilt on every call                                 | the four heredoc growth cases (20x to 22x)                          |
| a heredoc can't close on the first line after its name                   | `heredoc[0]`, random input (all three)                              |
| the heredoc name accepts `-` (`[\w-]+`)                                  | `heredoc[0]`, random input (all three); `<<A-B` pieces added for it |
| line trie keyed by the character alone, not its parent node              | `heredoc[0]`, random input (all three), real files                  |
| line table rebuilt from every line per name length (the old table)       | the two "names of many lengths" tests (58x and 65x over 16x)        |

Survivors, each equivalent: a `$` at the end of a string body stepping on instead of failing
(the next step is at the end and fails); a line kept on trie level `l` when its word is only
`l - 1` long (its edge is then the non-word character after the word, or none at the text's
end, and a name is all word characters, so it never follows that edge); the comment's
openers found with `indexOf` instead of `nextOccurrence` (`comment` isn't greedy: each fragment
is searched once, so neither is quadratic).

## Growth

`check-language`'s growth search: 0 of 613 inputs grow faster than 8x. Repeat units probed by
hand, mixing openers of different kinds (best of 3, ms, built package, 16k / 64k characters):

| Unit          | Ours 16k / 64k | Prism 16k / 64k |
| ------------- | -------------- | --------------- |
| `<<A` LF      | 13.2 / 58.9    | 39.7 / 645.6    |
| `"<<A` LF     | 12.4 / 47.2    | 29.9 / 458.5    |
| `<<A`LF`#"`LF | 19.9 / 63.8    | 41.5 / 545.3    |
| `#<<A`LF`"`   | 10.1 / 47.2    | 24.2 / 389.2    |
| `"/*"*/`      | 3.7 / 21.8     | 7.4 / 86.1      |
| `/*"*/"`      | 3.2 / 16.9     | 7.5 / 85.7      |
| `a = "${"`    | 3.4 / 11.6     | 5.6 / 66.3      |
| `"\`          | 8.0 / 31.0     | 160.4 / 2572.1  |
| `"${"\`       | 8.1 / 33.7     | 91.0 / 1481.4   |
| `"$\`         | 4.7 / 21.3     | 51.6 / 884.4    |
| `a = "\`      | 2.4 / 10.5     | 3.9 / 47.1      |

All eleven are in `test/parity/hcl.test.ts` as `growth` cases (ours linear, Prism 11x to 17x).
At 64k / 256k / 1M ours stays linear (`<<A` LF 63 / 266 / 1109 ms, `"\` 25 / 90 / 379 ms).

- **Unclosed heredocs.** Prism searches the rest of the text at each `<<NAME` that doesn't close.
  A memo per name fixed repeated names but not distinct ones (`<<a0`, `<<a1`, … each on its own
  line): it recorded every line for every name, 4 s at 64k characters against Prism's 228 ms.
  The closing line is now looked up: one table of the text's lines (where each line's text starts
  after its indent, and how long its word is), and a trie of those words whose nodes list their
  lines (`linesOf` / `heredocClose`; a binary search finds the first one after the name). Distinct
  names (first version of the table): 4k / 16k / 64k, ours 5.2 / 2.6 / 6.8 ms, Prism 2.4 / 32.7 /
  485 ms.
- **Names of many lengths** (review finding). The first table was a map per name length from
  every line's first characters: each new length scanned all lines, so `L` lines and `k`
  lengths cost O(L·k), n^1.5 on names `A`, `AA`, `AAA`, … (`k` up to √n). That held even
  where Prism is linear, with every heredoc closing on the next line: 1M characters of short
  lines then `<<A`LF`A`LF, `<<AA`LF`AA`LF, …: ours 3580 ms, Prism 7 ms. The table is now a trie of
  the lines' words built one level (character) at a time as longer names ask: level `l` holds
  only the lines whose word has `l` characters or more, so all levels together are no larger
  than the words, whatever the lengths asked. Best of 3 on fresh texts (tsx, 64k / 256k / 1M):
  that input 8.5 / 25.3 / 100 ms (Prism 1.1 / 1.8 / 6.6), short lines interleaved with them
  5.2 / 11.9 / 45.9 ms (Prism 1.4 / 3.8 / 9.3), distinct names `<<a0`, `<<a1`, … 4.9 / 17.3 /
  69.6 ms (Prism 267 / 4042 / 57716). Linear, but slower than Prism on the first two in absolute
  terms (Prism's lazy search stops at the next line; ours builds a level for every new length).
  `growth()` repeats one unit, so it can't build these: `hcl.test.ts` has its own test for them
  (64k against 1M characters, under 32x: linear is ~16x, n^1.5 ~64x; the old table gave 58x
  and 65x). Distinct names of one length are still checked by hand only.
- **Escape chains** (`"\`, `"$\`, `"${"\`): a quote that never closes is followed by quotes inside
  its own chain, each scanning it to the end again. `stringScan`, `interpScan` and `dqScan` are
  memoized on the whole text (`located`), one memo each.
- No rematch cascade was found where Prism and ours are both quadratic. A reviewer probed 25
  more units mixing openers (`"""'`, `"<<A`LF, `<<A`LF`"${`, `"${"<<A`LF, `#"`LF`"`, `"${"${`,
  `data "a" "`, `"a" "b`, `"\`LF, nested `${"`, `<<A`LF`"\`): ours at most 7.5x per 4x (on
  `"a" "b` and `"\`LF, still slower growth than Prism's there). Two are slower than Prism in
  absolute terms though no worse in growth: `"""'` (64k: 28.5 ms against 14.2 ms) and `"a" "b`
  (15.4 ms against 14.7 ms).

## Speed

`check-language` (149 files, 228,852 characters):
`{"coldMs":{"ours":45.8,"prism":24.7},"warmMs":{"ours":15.3,"prism":11.5},"warmRatio":1.33}`

## For a reviewer

- The corpus is thin: no RosettaCode HCL, Prism's six fixtures, 132 GitHub files and 11 distinct
  Terraform files from this machine (nvim-treesitter's indent tests, tfk8s, rainbow-delimiters,
  treesitter-context). Most of them are plain Terraform; heredocs with `<<-`, nested
  interpolation strings and `${` inside heredocs are covered by the fuzz pieces only.
- `linesOf` keeps the last text's line table in a module variable (one slot), so the last HCL
  text tokenized stays referenced until the next one. The text index (`textindex.ts`) has no
  place for a structure like it, and changing it would touch a shared file.
- `heredoc` is greedy and only in the top-level grammar, so it always gets the whole text; the
  trie relies on that (a fragment would get its own table, which is still correct).
