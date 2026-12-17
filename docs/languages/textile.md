# textile

`src/languages/textile.ts`: prism-textile.js as Obsidian loads it. Textile is
`Prism.languages.extend('markup', { phrase })`, made after css and javascript had added `style`,
`script` and the `style`/`on…` attributes to markup, so the effective grammar
(`scripts/dump-grammar.ts textile 3`) is: `comment`, `prolog`, `doctype`, `style`, `script`,
`cdata`, `tag`, `entity` (markup's, greedy where markup's are), then `phrase`. Nothing inside
`phrase` is greedy. Haml embeds Textile: the grammar is exported as `textile`.

What is reused and what isn't:

- `comment`, `prolog`, `style`, `script`, `cdata`, `entity`: markup's patterns.
- `doctype`: markup's matcher, but its internal subset is Textile (the deep copy refers to the
  copy), as in markdown.ts: `doctypeInside(textile)`.
- `tag`: prism-textile.js replaces the pattern (alphanumeric names only, `(?!\d)[a-z0-9]+` with
  `i`; attribute values may hold backslash escapes); the inside grammar is markup's (the suite
  checks Prism's copy is alike).
- The modifiers' `css` token has `inside: { rest: Prism.languages.css }`: Obsidian loads css
  (and css-extras) before textile, and `rest` is the very `Prism.languages.css` object, so ours is
  `{ rest: css }`.
- `bold`, `italic`, `inserted`, `deleted` and `span` share one inside grammar (`inline`, `link`,
  `image`, `footnote`, `acronym`, `mark`: the same pattern objects as `phrase`'s), and `table`'s
  inside holds them too, as in Prism.

No hooks. No other component changes it.

## Prism quirks reproduced

The building blocks `MOD` (`\([^|()\n]+\)|\[[^\]\n]+\]|\{[^}\n]+\}`) and `PAR`
(`\)|\((?![^|()\n]+\))`): at a `(` exactly one of them matches, so a run of
`(?:MOD|PAR|…)` units has one way to match and backtracking only gives whole units back. MOD's
bodies exclude only `\n`: a `\r` or U+2028 can be inside a modifier.

- `phrase` (`(^|\r|\n)\S[\s\S]*?(?=$|\r?\n\r?\n|\r\r)`): starts at the text's start or after `\r`
  or `\n` (not U+2028) with a non-space, and ends at the first blank line in any of `\n\n`,
  `\r\n\r\n`, `\n\r\n`, `\r\n\n`, `\r\r`, or the end. Since it isn't greedy, every fragment between
  markup tokens is a phrase from its first non-space (`^` is the fragment's start).
- `block-tag`: only at the start of the phrase (`^` without `m`); `[a-z]` is lower case only
  (`H1.` is no block tag).
- `table`: a cell's `[^|]*` takes line breaks too, so the cells run to the end of the text and
  give back the last one: a table runs from its line start to the **last `|` of the fragment**,
  whatever lies between (`|a|` then three paragraphs of text then a `|` is one table if no blank
  line ends the phrase before). An optional row modifier (`(?:MOD|PAR|[<>=^~])+\.\s*`) may span
  lines through its `\s*`.
- `table` > `modifier`: after `|`, one optional line break (`\r\n`, `\n` or `\r`) is taken first;
  the units then need a `.` after them.
- `inline` (`(^|[^a-zA-Z\d])(\*\*|__|\?\?|[*_%@+\-^~])MOD*.+?\2(?![a-zA-Z\d])`): the delimiter
  alternatives in order (`**` before `*`, `__` before `_`); modifiers are given back one at a time
  (the content then starts inside them: in `*{x*}y` the inline token is `*{x*`); the content is lazy and on
  one line (`.`: not `\n`, `\r`, U+2028, U+2029), and the close must not be followed by an ASCII
  letter or digit (`_` may follow: `*a*_` closes). The character before the delimiter may be
  anything but an ASCII letter or digit (a line break, `_`, another delimiter).
- `inline` > `modifier` (`(^\*\*|__|\?\?|[*_%@+\-^~])MOD+`): the `^` belongs to the first
  alternative only, so `__`, `??` and single delimiters are found anywhere in the token.
- `bold`/`italic`/…: `(^(\*\*?)MOD*).+?(?=\2)` without the letter check: the content ends at the
  first close.
- `list` (`^[*#]+MOD*\s+\S.*`, `m`): the `\s+` crosses line breaks (`*\nfoo` is a list item
  ending at `foo`'s line end).
- `link-ref` (`^\[[^\]]+\]\S+$`, `m`): the label may span lines; the url runs to a line
  terminator or the end (a space or U+00A0 after it fails).
- `link` (`"MOD*[^"]+":.+?(?=[^\w/]?(?:\s|$))`): the text runs to the first `"` and may span
  lines; the url is lazy and stops before a last non-word, non-`/` character that is followed by
  a space or the end (`"t":u.` leaves the `.`).
- `image`: given-back modifier units can be the start of the source (`![a]!` is an image with
  source `[a]`); the source's `[^!\s()]+` then needs `!` right after it, or `(title)` and `!`.
- `footnote` (`\b\[\d+\]`) needs a word character before the `[`; `acronym`
  (`\b[A-Z\d]+\([^)]+\)`) a non-word character (or the start) before the capitals; `mark` a
  word character before `(`.
- `tag`: a quoted value ends at the first unescaped quote of its kind (`\"` is skipped); an
  attribute whose `=` has no valid value ends the attributes and the tag fails.

## Planted bugs (recipe step 5)

Each was planted alone in a copy of the module (`cp`) and the suite run
(`test/parity/textile.test.ts`); all were caught, then the file was restored from the copy:

| Bug                                                                   | Caught by                                                    |
| --------------------------------------------------------------------- | ------------------------------------------------------------ |
| backtracking: `image` doesn't give modifier units back (`![a]!`)      | `image[0]`, `image > source[0]` (each copy), random input    |
| backtracking: inline content doesn't give modifiers back              | `inline[0]`, `bold[0]`, `italic[0]`, … (10 tests)            |
| backtracking: `link` doesn't give modifiers back                      | `link[0]` (each copy), random input                          |
| lookbehind edge: `inline`'s lookbehind character may be before `from` | `inline[0]` (each copy)                                      |
| lookbehind edge: `table` > `modifier` skips only `\r` of `\|\r\n`     | `table > modifier[0]`, random input (with whitespace)        |
| escape rule: `tag`'s quoted values without backslash escapes          | `tag[0]`, random and long random input                       |
| line terminators: memoized inline close scan stops only at `\n`       | `inline[0]` (each copy), random input                        |
| line terminators: `bold`/`italic`/… content stops only at `\n`        | `bold[0]`, `italic[0]`, `cite[0]`, `code[0]`, …              |
| line terminators: `phrase` doesn't end at `\r\r`                      | `phrase[0]`, random and long random input                    |
| case folding: `tag` names lower case only (no `i`)                    | `tag[0]`, random input, real files                           |
| memo key: `tag`'s quoted-value scans share one memo for `'` and `"`   | random and long random input (`<a b='…<c d="…'z>"/>` pieces) |
| backtracking: `link` tries modifier units fewest-first                | `link[0]` (each copy), random input (`"{a":b c}d":e` pieces) |
| backtracking: `link` > `text` tries modifier units fewest-first       | `link > text[0]`, random input, real files                   |

Not caught, and why: `inlineFind`'s two branches for a fragment that ends before its root text
does (a close that straddles the fragment's end, and a close at the fragment's very end whose
next root character is a letter). Removing either passes the suite, because tokenizing never
reaches them: inline runs on phrase, table, bold… contents, whose fragments (other than the
last) end before a `list` or `table` token (so after a line terminator, which stops the scan
first) or before a table's `|` punctuation (not a letter or delimiter). They keep the matcher
exact for any fragment; a reviewer may prefer to drop them.

## Growth

`scripts/growth.ts textile 8 400` (the search times 4k against 16k characters, best of three, at
a few milliseconds) flags a different handful of inputs from run to run, at 8x to 13x with 6 to
30 ms, while the machine is busy. Every one was timed again at larger sizes and grows linearly
(ms, ours / Prism):

| Unit repeated                                | 64k         | 256k        | 1M (ours) |
| -------------------------------------------- | ----------- | ----------- | --------- |
| `<a b`                                       | 43 / 2,657  |             |           |
| `%span%`                                     | 21.5 / 24.2 | 103 / 142   | 447       |
| `":`                                         | 18.3 / 12.7 | 72.5 / 71.3 | 293       |
| `"a\nb":c`                                   | 8.6 / 7.8   | 48.6 / 58.3 | 223       |
| `+[en]x+`                                    | 37.1 / 35.2 | 129 / 202   |           |
| `\|\|%`                                      | 17.4 / 10.2 | 82 / 55     |           |
| `()`                                         | 6.3 / 1.1   | 22.7 / 4.2  | 112       |
| `^. \n\|a\|`                                 | 24.7 / 24.9 | 137 (ours)  |           |
| `~sub~`                                      | 34.6 / 31.9 | 119 (ours)  |           |
| `(cls). \|a\|`                               | 23.1 / 30.6 | 94 (ours)   |           |
| `\|(x. y\|`                                  | 8.7 / 6.8   | 41 (ours)   |           |
| `**strong**<br />CSS(Cascading Style Sheet)` | 12.7 / 12.3 | 70 (ours)   |           |

Others flagged once and linear at 4k / 16k / 64k: `<a b>`, `~sub~":`, `|x(R)~sub~`,
`!image.jpg!ABC(x)`, `x[3] =`.

Probed by hand (ours and Prism, ms, at 4k / 16k / 64k characters), all linear for us, and
quadratic in Prism's regexes (not a rematch cascade: Textile's phrase patterns aren't greedy):

| Unit repeated      | Ours             | Prism              | Cause in Prism, and our fix                                               |
| ------------------ | ---------------- | ------------------ | ------------------------------------------------------------------------- |
| `_b `              | 5.0 / 8.8 / 43.7 | 13.8 / 171 / 2,993 | each unclosed opener scans to the line's end: memoized per delimiter      |
| `-a `              | 2.3 / 10 / 49    | 11 / 182 / 3,262   | same (closes followed by a letter)                                        |
| `*a*b `            | 1.8 / 8.3 / 31   | 8.2 / 97 / 2,170   | same                                                                      |
| `*a* _b `          | 6.2 / 9.4 / 46.5 | 9.1 / 59 / 935     | a fragment ends after each match: memoized on the whole text (`located`)  |
| `*[`               | 5.2 / 15.7 / 76  | 7.3 / 94 / 1,601   | each `[` modifier scans to its `]`: looked up (`nextOccurrence`)          |
| `"[`               | 1.0 / 2.4 / 6.0  | 11 / 166 / 2,577   | same, in links                                                            |
| `!a(`              | 1.3 / 3.9 / 7.0  | 9.3 / 136 / 1,842  | each image title scans for `)`: looked up                                 |
| `\n[a`             | 2.2 / 3.1 / 10.5 | 6.1 / 79 / 1,344   | each link reference scans for `]`: looked up                              |
| `AB(`              | 0.1 / 0.3 / 1.3  | 4.8 / 86 / 1,412   | each acronym scans for `)`: looked up                                     |
| `<a b <!--`        | 2.9 / 9.7 / 59   | 7.2 / 91 / 1,844   | each tag's attributes run to the end: memoized (`textile-tag-attributes`) |
| `<style><a b="`    | 5.2 / 14 / 47    | 7.4 / 60 / 870     | unclosed quoted values: memoized per quote                                |
| `<![CDATA[<a b='`  | 1.6 / 1.9 / 7.1  | 1.9 / 24 / 390     | same                                                                      |
| `<!DOCTYPE <a b="` | 1.9 / 4.9 / 20   | 2.4 / 31 / 431     | same                                                                      |
| `<?<a b="`         | 0.8 / 1.5 / 4.9  | 0.7 / 7.9 / 114    | same                                                                      |

These, and `<a b` from the first table, are in `test/parity/textile.test.ts` (`growth`). Mixed openers of different greedy types
(`<!--<a b="`, `<a b="<!--`, `<a b="-->`, `<a b="?>`, `<a b="</style>`, `<!-- <a b `) are linear
for both. At 64k / 256k / 1M characters (ours only) every probe above grows about 4x per 4x
(e.g. `*a* _b ` 80 / 313 / 1,331 ms, `<b>x` 108 / 385 / 1,463 ms, plain `a ` 1.4 / 5.0 / 19 ms).

## Speed

`scripts/check-language.ts textile` (final run):
`{"files":161,"chars":1132788,"coldMs":{"ours":137.2,"prism":82.5},"warmMs":{"ours":50,"prism":33.5},"warmRatio":1.49}`
(earlier runs: 1.61, 1.62, 1.51).
Within 2x; Prism's regexes are fast on ordinary prose, and ours allocates a small array of
modifier ends per opener (inline, link, image).

## Corpus

161 files: 150 from GitHub (`test/corpus/github.json`) and Prism's 11 fixtures. RosettaCode has no
Textile, and this machine has no `.textile` files, so there is no `test/corpus/textile.txt`
(`check-language` prints that path as its generic label for the corpus; the files come from
`test/corpus/github.json` and Prism's fixtures).
