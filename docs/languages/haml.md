# haml

`src/languages/haml.ts`: prism-haml.js as Obsidian loads it, on Ruby. Its filters exist only for
the languages loaded before it: `filter-css`, `filter-coffee`, `filter-erb`, `filter-javascript`
and `filter-ruby` (in that order, before `filter`). Less, Markdown, SCSS and Textile are loaded
after Haml in Obsidian's bundle, so `:less`, `:markdown`, `:scss` and `:textile` are plain
`filter` tokens (only their `filter-name` is highlighted). No component modifies Haml and it has
no hook. The effective grammar is from `scripts/dump-grammar.ts haml 3`; no pattern is greedy.

Reused: the `ruby`, `markup`, `css`, `coffeescript`, `erb` and `javascript` grammars (inside
`multiline-code`, `code`, `tag`'s `{…}` and `[…]` attributes, the interpolation's code, `markup`
and the filters' `text`), and Ruby's `rest` (`[\s\S]+`) and `interpolationDelimiter`
(`^#\{|\}$`) matchers. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- Every pattern but `interpolation` starts with `((?:^|\r?\n|\r)…)` (lookbehind) **without** the
  `m` flag: `^` is the start of the fragment (the text between tokens already found), so a line
  pattern also matches right after any token, mid-line (`%p= a` after a filter's end, etc.). Only
  `\r` and `\n` start lines; U+2028 and U+2029 don't, but `.` stops at them.
- The indent `[\t ]*` is tabs and spaces only (a U+00A0 or `\v` before the marker fails), and the
  continuation lines' `\2` is the same indent character for character (a tab is not two spaces).
- `multiline-code[0]` (comma lines): the first line's last non-blank has to be `,` and a `\r` or
  `\n` has to end it; the following lines with the indent plus a blank whose last non-blank is a
  comma are taken, and then one more line with the indent, a blank and any character (the
  "final" line). If that last line doesn't match, the loop gives back its last comma line, which
  matches as the final line, so `= a,\n  b,` (no third line) is a token to the end of `b,`; but
  `= a,\nb` is no `multiline-code` (`code` takes `= a,`). The token starts after
  the marker (`-`, `~`, `=`, `&=`, `!=`).
- `multiline-code[1]` (pipe lines): the first line up to its **last** `|` and the blanks after it
  is enough (nothing follows the loop, so the first way is the match): `- a | b` gives
  `multiline-code` `a |` and the text `b`. Next lines continue only if the pipe's blanks reach the line
  break.
- Filters (`:name` then `(?:(?:\r?\n|\r)(?:\2[\t ].+|\s*?(?=\r?\n|\r)))+`): the name has no
  boundary after it, so `:cssx` is not `filter-css` (a line break has to follow at once) and is
  `filter`. A body line is the indent, a blank and a character, or only whitespace (any `\s`,
  U+2028 included) up to the next `\r`/`\n`. After a `\r\n` whose next line doesn't continue the
  filter, the `\r` alone does (the lazy `\s*?` matches nothing in front of the `\n`), so the
  token ends with that `\r`: `:css\r\nfoo` gives `:css\r` with the `\n` outside.
- `tag`: the name `[\w\-#.]*[\w\-]` gives back to its last `[\w-]` (`%a.#` is the tag `%a`);
  then `(…)`, `{…}` and `[…]` groups in any order and number, each told by its first character.
  `\([^)]+\)` and `\[[^\]]+\]` run across lines to the first closer (`()` and `[]` end the
  groups). `\{(?:\{[^}]+\}|[^{}])+\}` allows one nesting level; its units are fixed, so it ends
  at the first `}` the loop reaches, and a `{` without a `}` (or `{}`) fails the group (the tag
  ends before it). Then `[\/<>]*`.
- Inside a tag, `attributes[0]` (`(^|[^#])\{…`) can't start right after `#` (an interpolation)
  but can at the fragment's start. `attr-value`: after `=` and all the spaces after it, a
  double-quoted string closed on its line (`\` + `\r`, `\n`, U+2028 or U+2029 is no escape; a
  bare U+2028 is in the string), else a run of anything but `)` and spaces (an unclosed string
  is such a run). `attr-name`: only a whole `[\w:-]` run followed by spaces and `=`, `!=`, `,` or
  `)`.
- `doctype`: `!!!` alone, or `!!! ` and at least one more character to the line's end
  (`!!! ` with nothing after is just `!!!`). `punctuation` takes runs of `~=-&!` at line starts
  that nothing else took (`&` alone, `!!`, `-` at the end of a line).

## Planted bugs

Each bug was planted alone in a copy of `haml.ts` (saved with `cp`, restored from it and checked
with `diff`), and the suite run:

| Bug                                                                             | Caught by                                                                                                                 |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| tag name gives back to a `#` too, not only to `[\w-]` (backtracking)            | `tag[0]`, tokens on random input (all three kinds), real files                                                            |
| U+2028 also starts a line (lookbehind / line-terminator rule)                   | `multiline-comment[0]`, `multiline-code[1]`, every filter                                                                 |
| `\` escapes a line terminator in `attr-value`'s string (escape rule)            | survived at first; after pieces with `\` before `\n`, `\r\n`, U+2028, U+2029: `attr-value[0]`, random tokens              |
| no `\r`-alone fallback after a `\r\n` that ends a filter (line-terminator rule) | all six filter matchers                                                                                                   |
| a bare `\r` doesn't end `attr-value`'s string (only `\n` does)                  | survived at first; after pieces with a bare `\r` in an attribute string (`(a="b\rc")`, …): `attr-value[0]`, random tokens |
| `multiline-code[0]`'s final line may be empty (`.+` as `.*`)                    | `multiline-code[0]`, random tokens (all three kinds)                                                                      |
| `{…}` memo on the whole text: an end past the fragment kept (fragment mapping)  | tokens on random input and long random input                                                                              |

## Growth

`check-language`'s growth gate (`scripts/growth.ts haml 8 400`: 544 distinct inputs, the
pieces and 400 random pairs and triples of them) finds nothing for the grammar itself when run on
its own; inside `check-language` under load it flags a few small inputs (`"/>\n"`, `"#id#{x + 1}"`,
`"\n:x\r\n  "`, …, at 5-30 ms), all linear when measured from 16k to 256k characters (e.g.
`"/>\n"` 21 / 61 / 251 ms, `"\n:x\r\n  "` 4.9 / 28 / 143 ms; Prism 29 / 18 / 102 and
2.7 / 22 / 126). Some linear inputs stay a few times slower than Prism (`"\n/ x\n "` 177 ms
against 50 ms at 256k, `"\n \""` 19 against 14), well inside the 2x warm ratio on real files.

Prism is quadratic where a line's tag or interpolation scans to the end of the text for a closer
and the next line does it again (each failure only shortens the tag, and the rest of the line
is a new fragment). Ours is linear on each, in `haml.test.ts`'s growth block (4k / 16k / 64k
characters):

| Unit (repeated) | Ours (ms)          | Prism (ms)       |
| --------------- | ------------------ | ---------------- |
| `"\n%p{"`       | 9.0 / 5.2 / 31.5   | 7.7 / 43.6 / 638 |
| `"%a{{x}\n"`    | 9.6 / 17.7 / 80.4  | 4.5 / 33.8 / 512 |
| `"\n%a{ {b} "`  | 15.1 / 21.8 / 89.6 | 5.8 / 57.2 / 680 |
| `"\n%a("`       | 7.2 / 4.9 / 23.0   | 7.1 / 42.7 / 738 |
| `"\n%a(x="`     | 6.2 / 5.5 / 17.4   | 5.2 / 31.1 / 512 |
| `"#{\n"`        | 2.1 / 0.7 / 2.9    | 4.7 / 65.2 / 971 |

The fixes: `{…}`'s unit loop is memoized on the text the fragment is part of (`located`, memo
`haml-braces`) and an end past the fragment counts as no match; `)`, `]`, `}` and `#{` are found
with `nextOccurrence`. Hand-probed cascades (filters with `\r\n`, comma and pipe lines, comments
with indented bodies, `(b="\` unclosed strings) are linear in both.

Line starts: every line pattern is tried on every fragment, so in a long text the line starts
(after each `\r`/`\n`) and the end of their indent are listed once per text (`haml-lines`), and a
pattern only looks at lines whose first character after the indent can start it.

## Speed

`check-language`: `{"files":124,"chars":356848,"coldMs":{"ours":108.8,"prism":65.6},"warmMs":{"ours":34.4,"prism":22.8},"warmRatio":1.51}`
(an earlier run on a loaded machine gave 1.93; `scripts/bench.ts` on the same files: Prism warm
25.3 ms, ours 30.2 ms). Much of the time is in Ruby, markup, CSS and JavaScript inside the tokens.

## For a reviewer

- No real Haml files on this machine (`test/corpus/haml.txt` lists none): the corpus is 117
  GitHub files and Prism's fixtures (124 in all).
- Prism always calls a non-greedy pattern with `from = 0` on a fragment; the matchers also
  handle `from > 0` (the suite tests it), where the line start after a break at `from` or later
  counts, and `^` only at 0.
