# Pug

`src/languages/pug.ts`, from `prism-pug.js` (no hook; no other component changes it). Token
types in Obsidian's order: `comment`, `multiline-script` (JavaScript), `filter-coffee`,
`filter-ejs`, `filter-handlebars`, `filter-less`, `filter-livescript`, `filter-markdown`,
`filter`, `multiline-plain-text`, `markup` (markup), `doctype`, `flow-control` (`each`,
`branch`, rest JavaScript), `keyword`, `mixin` (declaration; usage with rest JavaScript),
`script` (JavaScript), `plain-text`, `tag` (attributes, `:`, `attr-id`, `attr-class`), `code`
(JavaScript), `punctuation`.

No pattern is greedy, so there are no rematches: each matcher runs once over each fragment
between the tokens found so far, and almost every pattern starts at a line start (`^` with the
`m` flag), so a matcher walks the fragment's lines (`eachLine`).

## Filters: which languages, and which grammars

prism-pug.js adds a `filter-<name>` pattern (inserted before `filter`) for each language of its
list that **exists when Pug is loaded**. In Obsidian's load order Twig, SCSS and Stylus come after
Pug, so `:atpl`, `:sass` and `:stylus` have no filter pattern of their own (they are plain
`filter` tokens whose text is a `text` token with no inner tokens). The six that exist:

| Filter        | Inside (our grammar object)      | `text` alias                            |
| ------------- | -------------------------------- | --------------------------------------- |
| `:coffee`     | `coffeescript` (coffeescript.ts) | `coffeescript`, `language-coffeescript` |
| `:ejs`        | `ejs` (ejs.ts)                   | `ejs`, `language-ejs`                   |
| `:handlebars` | `handlebars` (handlebars.ts)     | `handlebars`, `language-handlebars`     |
| `:less`       | `less` (less.ts)                 | `less`, `language-less`                 |
| `:livescript` | `livescript` (livescript.ts)     | `livescript`, `language-livescript`     |
| `:markdown`   | `markdown` (markdown.ts)         | `markdown`, `language-markdown`         |

The insides are those languages' grammars themselves (the dump shows `inside=<language>`), and
an inside grammar is tokenized without hooks: EJS and Handlebars are tokenized by their grammar
alone (no markup-templating placeholders), exactly as Prism does inside Pug. Each `filter-*`
pattern has its own `{ filter-name, text }` grammar, as in Prism.

## Prism quirks reproduced

- **Indented blocks** (`multiline-script`, the filters, `multiline-plain-text`) are
  `(?:(?:\r?\n|\r(?!\n))(?:\2[\t ].+|\s*?(?=\r?\n|\r)))+` with `\2` the first line's indent:
  lines indented deeper than the first, or "blank" lines. A blank line is any run of `\s` up to
  a `\r` or `\n`, and `\s` includes U+2028, U+2029, `\v`, U+00A0: a line of ` ` and spaces
  is blank, and a blank run that reaches the end of the text without a `\r`/`\n` ends the block
  before it. The loop can stop after any repetition, so no repetition is ever given back.
- **A named filter's line has nothing after its name**: `:coffee` must be followed directly by
  `\r` or `\n` (`:coffee ` with a trailing blank, or `:coffee` at the end of the text, is a
  generic `filter` or nothing). `:coffeescript` is a generic `filter`.
- **Block headers end at `\r` or `\n` only**: `script.`, `p.` and `:name` followed by U+2028 or
  the end of the text start no block.
- **`multiline-plain-text`** needs a run of `[\w\-#.]` of at least two characters ending in `.`
  (`p.`, `..`, `#x.`; not `.` alone), then blanks to the line break. `script.` lines are
  `multiline-script` first.
- **`multiline-script`**: `script\b` then the line's **last** `.` followed only by blanks
  (`script(src='a.js').` works; `scripts.` is plain text).
- **`doctype` has no `m` flag**: it is found (after blanks) at the start of the fragment or
  after a `\n`, not after `\r` or U+2028 (`a\rdoctype` has none). `doctypes` is `doctype` (no
  `\b`).
- **Tag names give back trailing `#` and `.`** (`[\w\-#.]*[\w\-]`): `a#` is the tag `a`. A name
  can't start with `-`.
- **Attribute groups** (`(?:&[^(]+)?\([^)]+\)`) run over lines (`[^(]`, `[^)]` take line
  breaks), so `a(` on one line and `)` lines later is one tag. Giving groups back never helps
  `script`/`plain-text` (before a group given back is its `&` or `(`, never `/` or a blank), so
  only the end of all groups is tried.
- **`each`** (`^each .+? in\b`) stops at the first ` in` that ends at a `\b` (`each x inside y in
z` takes `each x inside y in`).
- **`mixin`'s `function`** (`\w+(?=\s*\(|\s*$)`) may start inside a word (from `from`), and `$`
  is the end of the token (no `m` flag).
- **`attr-value`** skips all whitespace after `=` (including line breaks), then takes `{…}` up
  to the first `}`, else a run of anything but `,`, `)`, `\r`, `\n` (U+2028 included); an
  unclosed `{` falls back to that run.
- `keyword` needs a character after its word (`block` alone is a tag, `blocks a` plain text).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                        | Caught by                                                 |
| -------------------------------------------------------------------------- | --------------------------------------------------------- |
| tag name keeps a trailing `#`/`.` (backtracking of `[\w\-#.]*[\w\-]`)      | `plain-text[0]`, `tag[0]`, random input (all), real files |
| `multiline-plain-text` accepts a lone `.` (`+` before `\.` needs one char) | `multiline-plain-text[0]`, random input (all), real files |
| `each` greedy instead of lazy (last ` in` instead of the first)            | `each[0]`, random input (all)                             |
| `doctype` lookbehind allowed to start before `from` (lookbehind edge)      | `doctype[0]`                                              |
| line start: `from` in mid-line counted as `^` (lookbehind / `^` edge)      | every line-start matcher                                  |
| blank block line stops at U+2028 (line-terminator rule: `\s` vs `\r\n`)    | `multiline-script[0]`, all filters                        |
| `\r\n` taken as `\r` alone in blocks (`\r(?!\n)`)                          | `multiline-script[0]`, all filters                        |
| `multiline-script` without `\b` after `script`                             | `multiline-script[0]`, random input (all)                 |
| `attr-name` lookahead takes `!` without `=` (escape-like rule)             | `attr-name[0]`, random input (all)                        |
| `attr-value`: unclosed `{` doesn't fall back to the plain run              | `attr-value[0]`, random input (all)                       |

Two plants survived and are equivalent, so the code was simplified or left:

- `script`/`plain-text` trying only the last attribute group end instead of giving groups back
  one at a time: equivalent (see quirks), so the give-back loop was removed.
- `multiline-script` allowing the last `.` at the position right after `script`: that character
  is the `t` of `script`, never a `.`.

There is no case folding in Pug (no `i` flag anywhere).

## Growth

`check-language`'s growth search: 0 of 561 inputs grow faster than 8x. Probed by hand too
(ms, best of 3; Prism with its hooks):

| Unit             | Ours 16k / 64k / 256k | Prism 16k / 64k |
| ---------------- | --------------------- | --------------- |
| `a(あ\n`         | 9.6 / 19.9 / 82.8     | 118 / 1375      |
| `a&あ\n`         | 5.4 / 14.5 / 102      | 86 / 1621       |
| `script&あ\n`    | 2.6 / 8.0 / 50.1      | 57 / 1027       |
| `script(あ\n`    | 3.2 / 13.4 / 51.4     | 91 / 938        |
| `a(\n`           | 7.5 / 38.1 / 95.4     | 135 / 1721      |
| `:coffee\n  a\n` | 6.0 / 17.8 / 76.6     | 4.7 / 23.1      |
| `p.\n  `         | 5.5 / 18.6 / 93.2     | 2.1 / 14.0      |
| `- "/*\n`        | 11.6 / 51.0 / 203     | 12.1 / 56.0     |

Prism is quadratic on lines whose attribute group never closes (`a(`, `a&`, `script(`,
`script&` without the `(`/`)` after them): each line's regex scans to the end of the text. Ours
finds `(` and `)` with `nextOccurrence`, so it is linear (up to 1M characters: `a(\n` 34 / 185 /
697 ms at 64k / 256k / 1M). These four are in `pug.test.ts` as `growth` cases (two-byte text,
see below).

Honest limit of those cases: replacing `nextOccurrence` with `indexOf` in `attributesEnd` is
_not_ caught by them. Native `indexOf` (memchr) makes the scans cheap enough that the growth
helper's 16k→64k (or 64k→256k) step stays under its 10x bound (measured ~7–9x, against ~4x
with lookups). The cases still guard against a scan written in JavaScript.

Also probed at 4k / 16k / 64k, all linear: `script&\n`, `a(x={\n`, `script(\n`, `p.` + blank
U+2028 lines, `//\n `, `a(b=c,`, `script(a)\n(b)`, `   `, `each x in `, `- "/*\n`,
`:markdown\n  *a\n`, `script.\n  /*\n`, ``a(x=`\n``. Hand probes for cascades: none possible at
Pug's level (no greedy pattern); cascades inside an embedded language (JavaScript in `-` lines,
Markdown in `:markdown`) are those languages' own.

## Speed

From `check-language` (102 corpus files, 239,795 characters): warm 37.9 ms against Prism's
29.4 ms, ratio 1.29; cold 110.5 ms against 76.1 ms (an earlier run: 1.23). Most of the time is in the embedded
JavaScript and markup.

## For a reviewer

- The corpus is thin-ish: 90 GitHub files (`test/corpus/github.json`) and Prism's 12 fixtures.
  RosettaCode has no Pug, and no `.pug`/`.jade` file exists on this machine
  (`test/corpus/pug.txt` lists none). Filters with embedded languages are rare in real files;
  the fuzz pieces cover each of them.
- `blockEnd` is shared by `multiline-script`, the filters and `multiline-plain-text`; the
  comment's continuation (`(?:(?:\r?\n|\r)\2[\t ].+)*`, no blank-line alternative and a plain
  `\r`) is its own loop.
- No memoized scans: each block scan ends where its match ends (or one line later), and
  matchers run once per fragment, so scans don't repeat.
