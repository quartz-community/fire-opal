# Markdown

`src/languages/markdown.ts`: prism-markdown.js as Obsidian loads it (`markdown`, `md`). It is
`Prism.languages.extend('markup', {})` (a deep copy of markup, which by then has `style` and
`script`) with fourteen types inserted before `prolog`: `front-matter-block`, `blockquote`,
`table`, `code` (two), `title` (two), `hr`, `list`, `url-reference`, `bold`, `italic`, `strike`,
`code-snippet`, `url`. Greedy: `comment`, `front-matter-block`, the fenced `code`, `bold`, `italic`,
`strike`, `code-snippet`, `url` and markup's greedy ones. `m` flag: `blockquote`, `table`, fenced
`code` and its `code-block`, both `title`s, `hr`, `list`. No `i` flag (markup's patterns keep
theirs), no `u`.

Shared grammars: markup's pattern objects are reused (`comment`, `prolog`, `style`, `script`,
`cdata`, `tag`, `entity`; their insides are checked against Prism's copies by the suite: "inside,
Prism has markup's …"). `doctype` gets its own inside (`doctypeInside(markdown)`): Prism's copy
of `internal-subset` refers to the copy, so it is markdown there, not markup. `table-data` and
`table-header` are markdown again. `bold`, `italic`, `strike`, `url` hold each other (and
`code-snippet`) in their `content`, as the same pattern objects, in prism-markdown.js's `forEach`
order.

`front-matter` has no inside grammar: Obsidian's bundle loads `yaml` (position 265) after
`markdown` (165), and `inside: Prism.languages.yaml` was undefined when prism-markdown.js ran. Its
`yaml`/`language-yaml` aliases stay; the wrap hook only looks at `code-block` tokens.

## Hooks

- **after-tokenize** (`definition.hook`, for `markdown` and `md`): a `code` token whose
  `content[1]` is `code-language` and `content[3]` is `code-block` gets the alias
  `language-<name>` on the block. The name: `\b#` → `sharp`, then `\b\+\+` → `pp` (each on the
  string as it is then, `\b` read on that string), then the first `[a-z][\w-]*` (`i` flag: ASCII
  letters only), lower case; `""` gives the alias `language-`. It walks into every token but
  `code` ones (iteratively here).
- **wrap** (`definition.wrap`, new in `LanguageDefinition`): `Prism.highlight` writes a
  `code-block` with a `language-<name>` class (the first class `/language-(.+)/` matches) as
  `Prism.highlight(textContent(html), Prism.languages[name], name)`. The block's HTML is its text
  encoded (`&` → `&amp;`, `<` → `&lt;`, U+00A0 → space), and textContent strips tags (none: every
  `<` is encoded) and decodes `&amp;`, `&lt;`, `&gt;`, `&quot;` and numeric references, one
  left-to-right pass: every `&` in the encoded text starts `&amp;` or `&lt;`, so the pass gives
  back exactly the text, with U+00A0 as a space. The hook returns that code and the name;
  `toHast` (src/render.ts) tokenizes it with `tokenizerFor(name)` (that language's own hooks, and
  wrap hooks again inside: Markdown in a Markdown fence) and renders it in place of the block's
  text. `highlightElement` (src/rehype.ts) now renders inside its `try`, so a RangeError from an
  inner language leaves the block as text, like one from the outer tokenizer.
  - Names Prism maps to a function or an empty grammar (`extend`, `constructor`, `plain`, `text`,
    `none` is unknown) highlight to the plain encoded text: the same HTML as the unwrapped block.
  - **Differs from Obsidian until the language is added**: a fence in a language Prism has and we
    don't (Haskell, V, …) is written as the plain `code-block` (Obsidian highlights it, with
    every one of its 297 languages). The block keeps its `language-<name>` class, so it is the
    same text in the same span, only without inner tokens. The HTML tests skip inputs with such
    fences (`hasForeignFence`), and assert the plain block for one (`haskell`).

## Prism quirks reproduced

- **createInline's lookbehind** `((?:^|[^\\])(?:\\{2})*)` (bold, italic, strike, url): the core
  starts after an even run of backslashes, and the regex's match starts at the character before
  that run (or at 0 with `^`). That start has to be at `from` or later, so a core can't start at
  `from` itself (Prism's greedy search from a fragment's start: `*a*` right after a token isn't
  italic unless a character of the fragment precedes it). `\\*a*` is italic, `\*a*` isn't.
- **Bodies give back iterations**: `(?:(?!X)<inner>|<nested>)+` then the closing delimiter. Every
  unit has exactly one way to match (a character, an escape `\\.` that takes the next character
  even when it is the delimiter, one line break not followed by another `\r`/`\n`, or a nested
  run like `_…_` in bold or `__…__` in italic), so the body from a position is one path; the regex
  takes the last place on it where the delimiter closes. A lone delimiter ends the path (the
  nested unit needs two), so only a nested run lets it go on past a closing place: `*a**b**c*` is
  one italic (closing at the last `*`, not at the `*` of `**b**`), `*a*b*` is italic `*a*` and
  `b*`. Bold can never pass a `**`/`__` (its nested unit needs a non-delimiter after the first),
  so its first close is its last. `__x__` and `_x_` need `\b` on both sides: `a__b__c` is
  neither.
- **inner's line breaks**: `\n` or `\r\n` or `\r`, each not followed by `\r` or `\n` (`\r\n`
  given back to `\r` is followed by `\n`): a blank line ends emphasis, U+2028 doesn't (it is an
  ordinary character for `[^\\\n\r]`), but `\\.` takes no backslash before U+2028.
- **Strike** `(~~?)…\2`: after `~~` the body may not start with `~`, and giving the delimiter
  back to `~` leaves a `~` where a unit must be; `~~a~` is `~` and the strike `~a~` (found from
  the second `~`). Its content `(^~~?)[\s\S]+(?=\1$)` backs off to one `~`: `~~a~` as a whole
  token's text gives the content `~a`.
- **code-snippet** ``(^|[^\\`])``: a span starts a run of backticks (not after a backslash);
  one backtick opens the single form, two the double, three or more nothing. In the double form
  the body's loop continues over every single backtick followed by a body character and stops at
  the first place it can't; only there can two backticks close it (followed by no third one).
- **Tables**: a cell unit is an escape, a double or single code span, or ``[^\\|\r\n`]``, so a
  cell holds U+2028 and no `|` outside code and escapes; where cells end is fixed, and the row
  must end at `\n`, `\r\n`, `\r` or the text's end (the header row can't: the alignment line
  needs a line break). `^` with `m` holds after U+2028, so a row can start in the middle of
  another one.
- **Indented code**: the lookbehind `((?:^|\n)[ \t]*\n|(?:^|\r\n?)[ \t]*\r\n?)` is tried in the
  regex's order at each start, each with the body after it: `\r\n` given back to `\r` puts the
  body at `\n` (fails), and at 0 `^` comes before a leading `\n`.
- **Fenced code**: `^```[\s\S]*?^```$` with `m`: the closing line ends at any line terminator
  (U+2028 too). `code-block` is `^(```.*(?:\n|\r\n?))[\s\S]+?(?=(?:\n|\r\n?)^```$)`: when
  nothing closes after `\r\n`, the regex gives it back to `\r` and the body starts with the
  `\n` (`"\u0060\u0060\u0060x\r\n\n\u0060\u0060\u0060"` has the block `\n`). An opening line
  ending in U+2028 has no `code-block`, so the hook adds no alias.
- **url-reference**: `\S+` takes `<` too, so the `<…>` alternative never runs; the optional title
  keeps `\S+` at its full length. `[^\]]+` crosses lines. Its inside's `string`
  (`(?:"…"|'…'|\(…\))$`) can only match from an opener of the kind the token ends with, and the
  body scans are memoized: Prism scans from every `(` of `[a]: ((((…` to the end (1.6 s at 32k
  characters), ours is linear (10 ms at 64k; tested in "one long url-reference", which reverting
  the change fails at 15-17x).
- **Titles, rules, lists** `(^\s*)…` with `m`: `\s*` crosses lines, so every line start inside a
  run of blank lines leads to the same place. `hr`'s `(?:[\t ]*\2){2,}` is all of the run or
  nothing (a shorter one leaves the rule's character before the `(?=\s*$)`).
- **front-matter-block** `(^(?:\s*[\r\n])?)---(?!.)…`: greedy, so `^` is the text's start only;
  leading whitespace must end in `\r`/`\n` right before `---`.

## Planted bugs (recipe step 5)

Each planted alone in a copy of `markdown.ts`, the suite run (87 tests; the last row with 95),
the file restored with `cp`:

| Bug                                                                  | Caught by                                                        |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| backtracking: emphasis closes at the first delimiter, not the last   | `italic[0]` (and its copies inside contents), tokens, HTML       |
| lookbehind: inline core allowed at `from` (lookbehind before `from`) | `bold[0]`, `italic[0]`, `strike[0]`, `url[0]` and copies, tokens |
| escape: `\\.` in inline units takes a line terminator                | `bold[0]`, `italic[0]`, `url[0]`, `strike[0]` copies, tokens     |
| line terminator: a fence's closing line ends only at `\r`/`\n`/end   | `code[1]`, tokens, HTML                                          |
| case folding: fence language letters lower case only                 | fence-name test, tokens (aliases), HTML, corpus                  |
| lookbehind: code span after a backtick                               | `code-snippet[0]` and copies, tokens, corpus                     |
| line break: a lone `\r` not accepted as `(?:\n\|\r\n?)`              | `code[0]`, `table[0]` and its insides, `title[0]`, tokens        |
| strike: `~~` given back to `~` when the closing `~~` is missing      | `strike[0]` and copies, tokens                                   |
| memo: single and double code-span scans share one memo               | tokens on random and long random input (after adding pieces)     |
| memo: the three url-reference title kinds share one memo             | tokens on random and long random input (after adding pieces)     |
| memo: italic's `_` and `*` paths share one memo                      | tokens on random input and the corpus, HTML                      |
| memo: table cells and row tails share one memo                       | **survives** (see below)                                         |
| fence close: a lone-`\r` close right after a one-character body      | `code[1]` > `code-block[0]`, tokens, HTML (after adding pieces)  |

The fence-close bug (`i - 1 > from` for `i - 1 >= from` in `blockClose`) first survived a
reviewer's run: no piece had a one-character body followed by a lone `\r` and the closing fence.
`"\u0060\u0060\u0060\nx\r\u0060\u0060\u0060"`, its `\r\n` and `\r` openers and an empty body before two `\r` were added.

The two memo bugs first survived: no piece made a scan longer than the 64 steps after which
`memoized` records. Long one-line pieces (a plain line, code spans, titles, emphasis, link text
and a table row, each over 64 characters) were added; both are caught now.

The shared cell/row-tail memo survives, and is equivalent in practice: a lookup happens only after
64 steps of a scan, and by then each kind of scan only meets positions its own kind recorded (a
cell scan meets the cell's inner positions before its end, the one place a row tail records too;
a row tail records after the cell scans it ran). The names stay distinct.

## Growth

`check-language.ts` growth search: 8 of 662 inputs above 8x before the fix below; after it, 0 of 672 on the final run, and 1 of
672 on the one before (`"[a]:x~a~"`, 11.5x at 14 ms: a timing blip, it grows ~4x from 64k to 1M, 379 ms at 1M;
Prism 2.75 s at 64k). With the pieces added after review (the random pairs and triples change
with them), 3 of 681 (REVIEW):

| Unit (repeated) | Ours 16k     | Prism 16k     |
| --------------- | ------------ | ------------- |
| `"~a~x**"`      | 16.9x, 8.5 s | 31.4x, 37.1 s |
| `"\"t\")*em**"` | 19.6x, 3.0 s | 20.5x, 3.5 s  |
| `"_x<?"`        | 8.1x, 8 ms   | 8.6x, 175 ms  |

The first two are rematch cascades of strike, italic and bold (the class recorded below: quadratic
in both, ours faster); `"_x<?"` is at the threshold at 8 ms.

- **Fixed: table rows from every U+2028.** Each U+2028 is a line start for `^` with `m`, where a
  row may begin, and a row's cells run to the line's `\n`: every start scanned to the end
  (`"\u2028"` repeated: ours 441 ms at 16k, Prism 1,107 ms, both ~16x). Cells and the row's
  `(?:\|CELL)*` tail are memoized now: `"\u2028"`, `"|a\u2028"`, `"a|\u2028"`, `"\u0060\u0060a\u2028"`,
  `"\u0060\u0060\u0060\u2028"` and the other U+2028 units the search found grow ~4x up to 1M characters
  (1.2 s at 1M; Prism 18 s at 64k), in `growth()` in markdown.test.ts.
- **Recorded: Prism's rematch cascades.** Inline greedy types swallow each other's tokens, and
  each swallow re-runs the earlier types over the rest of the text (Prism's algorithm, which the
  engine reproduces). The profile is the engine (`matchGrammar` and the garbage collector, ~80%),
  not the matchers; the token tree stays 4 deep. Ours vs Prism (`scripts/growth.ts`, 16k
  characters):

  | Unit (repeated)           | Ours       | Prism      |
  | ------------------------- | ---------- | ---------- |
  | `"~~a~**\\\u0060x\u0060"` | 19x, 3.8 s | 31x, 8.5 s |
  | `"__bold__~\n~x*"`        | 19x, 2.8 s | 20x, 2.6 s |
  | `"* * *~&#x41;"`          | 18x, 1.1 s | 32x, 3.9 s |
  | `"é\n___"`                | 8.1x, 9 ms | 2.9x, 5 ms |

  `"é\n___"` is at the threshold and small (23 ms at 64k, Prism 20 ms: ~5x per 4x for both).

- **Hand probe of rematch cascades**: every pair of 37 openers and closers (fences, `**`, `__`,
  `*`, `_`, `~~`, `~`, `` ` ``, ` `` `, `[a](`, `[a]`, `![`, `]`, `(`, `<!--`, `<?`, `<!DOCTYPE x`,
  `<![CDATA[`, `<a `, `<style>`, `<script>`, `---\n`, `\`, `\n`, space, `a`, `|`, `"`, `#`, `>`,
  four spaces, a blank line, `&`, an unclosed url-reference title, U+2028) and 1,500 random
  triples, 2,813 units, repeated to 4k and 16k characters. 51 grow faster than 8x. Every one that
  costs more than a few milliseconds is the same cascade in both, with `~~`, `*`/`_` or a code
  span in it (Prism timed at 2k and 8k, its 16k is too slow):

  | Unit (repeated)             | Ours 4k → 16k        | Prism 2k → 8k        |
  | --------------------------- | -------------------- | -------------------- |
  | `"*~~"`                     | 439 ms → 8.1 s (18x) | 170 ms → 5.9 s (35x) |
  | `"*\u0060**"`               | 952 ms → 19 s (20x)  | 306 ms → 5.6 s (18x) |
  | `"~****"`                   | 674 ms → 11 s (16x)  | 131 ms → 3.6 s (28x) |
  | `"_><a "`                   | 496 ms → 9.5 s (19x) | 175 ms → 5.2 s (30x) |
  | `"~~\n\u0060\u0060\u0060*"` | 95 ms → 1.6 s (17x)  | 213 ms → 45 s (210x) |
  | `"<a \u0060\u0060>"`        | 243 ms → 3.9 s (16x) | 112 ms → 3.9 s (35x) |

  At equal sizes ours is between about as fast as Prism and several times faster (Prism's 4k is
  about 4x its 2k here), with one exception: fences on their own lines between bold or strike
  delimiters, a cascade the same shape in both (built package, best of three, alternating):

  | Unit (repeated)              | Ours 4k → 16k         | Prism 4k → 16k       |
  | ---------------------------- | --------------------- | -------------------- |
  | `"\n\u0060\u0060\u0060\n**"` | 56 ms → 842 ms (15x)  | 55 ms → 1.19 s (22x) |
  | `"\n\u0060\u0060\u0060\n~"`  | 100 ms → 1.21 s (12x) | 73 ms → 1.55 s (21x) |

  Ours is up to 1.4x slower than Prism at 4k and faster at 16k. The profile at 16k is the engine
  (`matchGrammar` 950 ms, the garbage collector 636 ms of ~1.9 s; the fence matchers about 200 ms
  together), shared with every language, not Markdown's matchers. (Timed through `tsx`, ours is
  about 2x slower: tsx's keepNames wrapper, see AGENTS.md.) `"*~~"`: italic `*~~*` is found first, then strike `~~*~~` swallows two
  italics, and the earlier types run again over the rest; the next strike swallows what they
  found, and so on along the text. The rest (`"~\n"`, `">**"`, `"\n\u0060\u0060\u0060<script>>"`, `"| _"`, …)
  were timer noise at 1 to 26 ms: each grows ~4x from 4k to 64k on a quiet run (Prism up to 2.6 s
  at 64k on them).

## Speed

`check-language.ts`, 220 corpus files (1.79M characters), same process, alternating:
`{"coldMs":{"ours":211.1,"prism":224.9},"warmMs":{"ours":148.6,"prism":191.5},"warmRatio":0.78}`
(earlier runs: warm 163 ms against 199.8 ms, 0.82; 143 ms against 192.7 ms, 0.74).

## For a reviewer

- `LanguageDefinition.wrap`, `wrapHooks` (src/languages/index.ts) and their use in `toHast`
  are new shared code: generic (any language's wrap hook, run on every token as Prism runs
  them), but only Markdown has one. `highlightElement` renders inside its `try` now.
- Fences in languages Prism has and we don't are written without inner highlighting (see Hooks):
  the one known difference from Obsidian.
- The rematch cascades above are the engine's (shared with every language); making them linear
  would need a single-pass stage for Markdown's inline types.
