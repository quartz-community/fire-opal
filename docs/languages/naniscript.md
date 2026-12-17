# Naniscript

`src/languages/naniscript.ts`, from `prism-naniscript.js` (alias `nani`; no other component
changes it). Token types in Obsidian's order: `comment`, `define` (inside: `value`, `key`),
`label`, `command` (inside: `command-name`, `expression`, `command-params`) and `generic-text`
(inside: `escaped-char`, `expression`, `inline-command`). No top-level pattern is greedy; the
greedy ones are `expression` (`\{[^\r\n\[\]{}]*\}`), `inline-command` and the second
`command-param-value`. As in Prism, the `expression` pattern is one object in both places it
appears and the parameter grammar (`quoted-string`, `command-param-id`, three
`command-param-value`s) is one grammar shared by commands and inline commands.

## The hook

prism-naniscript.js adds an after-tokenize hook with no `env.language` check: every top-level
`generic-text` token whose text has unbalanced `[]` / `{}` (a stack: `[}` is unbalanced, as is
an unclosed `[`) becomes a `bad-line` token whose content is its text (its inner tokens are
dropped, the `punctuation` alias stays). Only naniscript makes `generic-text` tokens, so it is
`definition.hook`. Ours walks the inner tokens without joining them and only builds the text for
a bad line. Tokens inside other tokens are never touched (the hook reads `env.tokens` only).

## Prism quirks reproduced

- **Line starts are JavaScript's** (`^` with `m`): after `\n`, `\r`, U+2028 and U+2029, and
  `.*` stops at all four. Every top-level pattern starts at a line start (or a fragment start:
  Prism's not-greedy patterns run on the text between tokens).
- **Blanks are only tab and space** before `;`, `#`, `@` and generic text; any other `\s`
  (U+00A0, `\v`, U+3000, …) ends the line's chances: a line starting with U+00A0 is no
  generic text (`[^#@>;\s]`) and no comment.
- **`define` takes no blanks before `>`**, and its `value` needs `>name` then tabs or spaces and
  then a character that isn't `\s` (U+00A0 after the blanks: no value); the value stops at `{`,
  `}`, `\r` or `\n`, not at U+2028 (it never sees one: the `define` token ends there).
- **A label is the whole line**: `#`, blanks, one word, blanks, then the line's end. `# a b` is
  no label, and no generic text either (it starts with `#`): plain text.
- **A command name needs a blank or the line's end after it** (`@cmd{a}` is no command, and
  then no generic text either: it starts with `@`).
- **`command-params` is everything after the name** once anything but `\s` follows
  (`\s*\S[\s\S]*`), so its leading blanks are part of the token.
- **Quoted strings** (`"(?:[^"\\]|\\.)*"`) cross nothing in practice (the token is one line),
  but a backslash before a line terminator or the end fails the string; the first unescaped `"`
  closes it.
- **`command-param-value`'s last form** (`\S(?:.*\S)?`) runs from the first non-space to the last
  non-space before the line's end, so it swallows spaces inside the fragment.
- **Inline commands** need `[`, blanks, a word character and a run without `\r`, `\n`, `[` or `]`
  up to `]`; their `command-params` need at least one character between the name and the final
  `]` (`[a]` has none, `[a ]` has ` `).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught except one equivalent:

| Bug                                                                                  | Caught by                                                                                                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `\S(?:.*\S)?` doesn't back off trailing spaces (backtracking)                        | `command-param-value[2]`, random input (all kinds), `nani`, real files                                                               |
| `([\t ])\S+`'s blank allowed at `from - 1` (lookbehind edge)                         | `command-param-value[1]`                                                                                                             |
| a backslash escapes U+2028 in a quoted string (escape rule)                          | `quoted-string[0]`                                                                                                                   |
| `define`'s value stops at U+2028 (line-terminator rule)                              | `define[0] > value[0]`                                                                                                               |
| the hook only counts closers, `[}` balanced (hook)                                   | random input (all kinds), `nani`                                                                                                     |
| a label's trailing blanks not taken (`[\t ]*$`)                                      | `label[0]`, random input (all kinds), `nani`                                                                                         |
| the line table skips a line starting at `from` (line-start edge)                     | random input (all kinds), `nani`, real files                                                                                         |
| a fragment start after `\r` / U+2028 taken as mid-line (line-terminator, line table) | survived: equivalent. Top-level tokens all end before a line terminator, never after one, so a fragment never starts right after one |

## Growth

Prism is quadratic on a command line (or an inline command) whose quotes are all escaped after
the first: each `"` starts a quoted string that scans to the end. Ours memoizes that scan
(`quotedEnd`, on the text the fragment is part of), as it does the runs of `expression` and
`inline-command`.

| Text                            | 4k: ours / Prism | 16k: ours / Prism | 64k: ours / Prism |
| ------------------------------- | ---------------- | ----------------- | ----------------- |
| `@c \"` repeated                | 2.6 / 4.5 ms     | 5.9 / 60 ms       | 19 / 889 ms       |
| `@c \" ` repeated               | 0.9 / 3.2 ms     | 4.1 / 47 ms       | 22 / 769 ms       |
| `x [a "` + `\" ` repeated + `]` | 3.2 / 9.0 ms     | 9.1 / 78 ms       | 48 / 1,299 ms     |

The first two are in `naniscript.test.ts`'s growth block (the third needs a prefix and suffix).
Probed by hand and linear in both (64k: within 2x of Prism or faster): units mixing openers of
different kinds (`[x {a}`, `{a}[b `, `\{[a`, `[a {b"c} `, `@c {a} "x `, `@c x:{a" `,
`x "[a] `, `[a]{`, `{[a]`), unclosed ones (`x{a`, `x[a`, `@c {`, `[a {`, `[a "\`), parameters
(`@c x:`, `@c ` + U+00A0 + `x:`, `@c a:"b" {c} d`) and whole inline commands. Prism's patterns here
have nothing that swallows tokens in a cascade: the only greedy patterns that overlap earlier
tokens are `inline-command` over `expression` and `([\t ])\S+` over quoted strings, each once.

`check-language`'s growth search reports, on some runs, one unit of whole lines at 8x to 12x at
6 to 19 ms (`[a]`, `{}`, `[x]\n`, `[a  ]\n`; Prism 0.7x to 3.9x there). Measured again up to 1M
characters they grow about 4x per 4x for both (`[x]\n`: 64k 46 / 42 ms, 256k 175 / 183 ms,
1M 748 / 904 ms; `[a  ]\n`: 54 / 53, 183 / 176, 872 / 778 ms): noise at the search's sizes.

## Speed

Every top-level pattern starts at a line start, and Prism runs each on every fragment: a long text
gets one table (per text the fragment is part of) of the line starts of each kind (`;`, `>`, `#`,
`@`, generic) with their line ends, so a pattern jumps to the next line it can match. Before it,
the matchers walked line by line (2.2x to 2.3x Prism warm). `check-language` (66 files, 321k characters), last
run: warm ours 23.1 ms, Prism 13.8 ms (1.67x); cold ours 53.5 ms, Prism 35.5 ms (earlier runs on a
loaded machine: 1.44x to 1.89x). Per file, best of 15, ours is 1.33x Prism. The rest is the
engine's token handling (about a third of the time) and the hook.

## Corpus

No RosettaCode language and no naniscript files on this machine (`test/corpus/naniscript.txt`
says where it looked). 60 GitHub files (`test/corpus/github.json`: Naninovel visual-novel
scripts in English, Japanese, Chinese and Russian; `theosirian/nanilang`'s `.nani` files are a
different language, kept as hard input) and Prism's six fixtures.
