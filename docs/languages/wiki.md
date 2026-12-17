# wiki

`src/languages/wiki.ts`: prism-wiki.js (MediaWiki markup) as Obsidian loads it. Wiki is
`Prism.languages.extend('markup', { … })`, made after css and javascript had added `style`,
`script` and the `style`/`on…` attributes to markup, and `nowiki` is inserted before `tag`. The
effective grammar (`scripts/dump-grammar.ts wiki 3`) is: `comment`, `prolog`, `doctype`, `style`,
`script`, `cdata` (markup's, greedy), `nowiki`, `tag` (greedy), `entity`, then wiki's own types,
none of them greedy: `block-comment`, `heading`, `emphasis`, `hr`, `url` (2 patterns),
`variable` (3), `symbol` (2), `table-tag`, `punctuation`. No hooks; no other component changes it.

What is reused and what isn't:

- `comment`, `prolog`, `style`, `script`, `cdata`, `tag`, `entity`: markup's patterns (the deep
  copy is alike; the suite checks it: `inside, Prism has markup's …`).
- `doctype`: markup's matcher, but its internal subset is wiki (the copy refers to the copy):
  `doctypeInside(wiki)`, as in markdown.ts and textile.ts.
- `nowiki` > `tag` and `table-tag` (`rest`) hold `Prism.languages.markup['tag'].inside`, markup's
  own object, not the copy's: ours is `markup.tag.inside`.

## Prism quirks reproduced

- `nowiki` (`<(nowiki|pre|source)\b[^>]*>[\s\S]*?<\/\1>`, `i`): the close is the name as written
  in any ASCII case (`<pre>…</PRE>`), and the open tag's `[^>]*` runs to the first `>` across
  lines and `<`. `<prefix>` is no `pre` (the `\b`). Not greedy, so a `<pre>` inside a comment or
  tag found before stays there, and the open and close tags are highlighted with markup's tag
  grammar, the content not at all.
- `block-comment` (`(^|[^\\])\/\*[\s\S]*?\*\/`): not after a backslash; the close can't use the
  open's `*` (`/*/` is open); unclosed is no comment. Alias `comment`.
- `heading` (`^(=+)[^=\r\n].*?\1`, `m`): `(=+)` can't give an `=` back (the next class excludes
  it), so the group is the whole run at the line start, and the close is the first run of at
  least that many `=` on the line (`==a===` is a heading `==a==` and a `=` left over). The
  character after the run may be U+2028 or U+2029 (only `\r` and `\n` are excluded), after which
  the content `.*?` is on the next line. A run alone on its line (`==`) is no heading. Inside,
  `punctuation` is `^=+|=+$` and `important` the rest (`.+`, so U+2028 splits it).
- `emphasis` (`('{2,5}).+?\1`): the group takes up to five quotes and is shortened in turn when no
  close of that length follows on the line (`'''''a''` is emphasis with a group of two). The
  content may start with a quote. Inside: `bold-italic` is the text between five quotes (aliases
  `bold`, `italic`); `bold` and `italic` (`(''')[^'](?:.*?[^'])?(?=\1)`) have a first character
  other than a quote and prefer the optional group, so they end before the first run of three
  (two) quotes that starts after a non-quote (`'''a'''b'''`: bold `a'''b`); that non-quote may
  be a line terminator, the characters before it not. `punctuation` is `^''+|''+$`.
- `hr` (`^-{4,}`, `m`), alias `punctuation`.
- `url[0]` (`ISBN +(?:97[89][ -]?)?(?:\d[ -]?){9}[\dx]\b|(?:PMID|RFC) +\d+`, `i`): only spaces
  (U+0020) after the keyword; a separator after a digit is always taken (giving it back would put
  it where a digit must be), so only the `97x` prefix is backtracked: `ISBN 9781234567` is
  `978` + nine digits + check digit tried first, then ten digits from `9`. `x`/`X` as the check
  digit, then a word boundary.
- `url[1]` (`\[\[.+?\]\]|\[.+?\]`): `[[` tries `]]` first, then the single-bracket form from the
  same `[` (`[[a]` is `[[a]`); the content is at least one character and on one line.
- `variable`: `__[A-Z]+__` (upper case only, no `i`), `{{{…}}}`, then `{{…}}`, each content on
  one line. `{{{a}}` is no parameter but the template `{{{a}}`.
- `symbol`: `^#redirect` (`i`, `m`), and `~{3,5}` (six tildes: five, then one left).
- `table-tag` (`((?:^|[|!])[|!])[^|\r\n]+\|(?!\|)`, `m`, lookbehind): at a line start one `|` or
  `!` is the lookbehind, and if the cell fails, two of them (`||`, `!!`, `|!`, `!|`); elsewhere
  two of them. The cell can't give a character back, so it runs to the first `|`, `\r` or `\n`
  (U+2028 is in it) and needs a `|` not followed by another. Inside: `table-bar` (`\|$`, alias
  `punctuation`) and markup's tag grammar (`rest`): the cell's text becomes `attr-name`s,
  `attr-value`s and `special-attr`s (`style="…"` is CSS).
- `punctuation` (`^(?:\{\||\|\}|\|-|[*#:;!|])|\|\||!!`, `m`): at a line start `{|`, `|}`, `|-`
  before a single `|` (so `||` at a line start is `|` then whatever follows), elsewhere only `||`
  and `!!`.

## Planted bugs (recipe step 5)

Each was planted alone in the module (from a saved copy, restored with `cp`) and the suite run
(`test/parity/wiki.test.ts`); all were caught:

| Bug                                                                      | Caught by                                          |
| ------------------------------------------------------------------------ | -------------------------------------------------- |
| backtracking: `emphasis` doesn't shorten its group (`'''''a''`)          | `emphasis[0]`, random input (3 kinds), real files  |
| backtracking: `bold`/`italic` close may follow a quote                   | `bold[0]`, `italic[0]`, random input (3 kinds)     |
| lookbehind edge: `block-comment`'s lookbehind may start before `from`    | `block-comment[0]`                                 |
| lookbehind: `table-tag` without its `^` alternative                      | `table-tag[0]`, random input (3 kinds), real files |
| escape: `block-comment` after a backslash                                | `block-comment[0]`, random input (3 kinds)         |
| line terminator: `heading` rejects U+2028 after the run of `=`           | `heading[0]`, random input (3 kinds)               |
| line terminator: `bold`/`italic`'s `[^']` before the close no line break | `bold[0]`, `italic[0]`                             |
| case folding: `nowiki`'s close compared case-sensitively                 | `nowiki[0]`, random input (3 kinds)                |
| backtracking: `ISBN` digits not retried from the `9` after `97x` fails   | `url[0]`, random input (3 kinds)                   |

The last was found by a review (the pieces had no ten-digit ISBN starting with `978`/`979`);
`ISBN 9781234567`, `ISBN 978-1234567` and `isbn 979 123456x` are pieces now. One planted
change is equivalent and can't be caught: `redirect` looking for the line's end from `s + 1`
instead of `s` (the character at `s` is `#`, never a line terminator).

## Growth

`scripts/growth.ts wiki 8 400` (660 inputs): 0 grow faster than 8x.

The first version had 16: runs of `~` and `'` (17x and 15x at 4k → 16k, Prism 4x). `~{3,5}` and
`('{2,5})` match a few characters of a long run at a time, and counting the whole run each time
was quadratic; runs are now counted only as far as the match needs. These are in
`test/parity/wiki.test.ts` (`growth`), with inputs where Prism is quadratic and ours is linear
(memoized or looked-up scans), at 4k → 16k characters:

| Input (repeated) | Ours         | Prism         | Why Prism grows                                     |
| ---------------- | ------------ | ------------- | --------------------------------------------------- |
| `[[a`            | 3.9x, 0.2 ms | 16.6x, 115 ms | each `[[` scans the line for `]]`, then for `]`     |
| `{{{`            | 3.6x, 0.3 ms | 17.4x, 199 ms | each `{{{` scans for `}}}`, then `{{` for `}}`      |
| `!!a`            | 2.2x, 2.0 ms | 15.6x, 95 ms  | each `!!` scans the cell to the line's end          |
| `<pre x`         | 3.2x, 14 ms  | 16.1x, 271 ms | each `<pre` scans for `>` (and `tag` for its end)   |
| `<pre>a`         | 3.8x, 7 ms   | 7.7x, 16 ms   | each `<pre>` scans for `</pre>`                     |
| `'''''a'' `      | 0.8x, 6 ms   | 1.3x, 2 ms    | (one long line: each `'''''` looks for five quotes) |

The close of `nowiki` (per name, any case) and of `emphasis` (per group length) are memoized on
the whole text (`located`), since neither pattern is greedy and every match starts a new
fragment; `]]`, `]`, `}}}`, `}}`, `*/`, `>`, `|`, `\r`, `\n` are looked up (`nextOccurrence`).

Probed by hand (4k → 16k, mixing openers of different kinds: unclosed markup before wiki
constructs and the other way round: `<!--/*`, `/*<!--`, `{{<!--`, `[[<a b='`, `\n|<a b='`,
`\n|a<!--|`, `<a b="'' `, `<style>''`, `<pre><a b="`, `<nowiki>''a</pre>`, `<pre></pre `, …):
ours 2x to 5.5x everywhere; Prism up to 16x on those that leave markup's greedy patterns
unclosed (`<!--/*` 15.4x, `[[<a b='` 15.3x, `\n|a<!--|` 13.9x). Rematches cascade only among
markup's greedy patterns (no wiki type is greedy). Up to 1M characters the worst of these
(`\n|<a b='`, `[[<a b='`, `=a=`) grows 4x to 5x per 4x.

## Speed

`scripts/check-language.ts wiki` (144 files, 1.97M characters, same process, alternating):

```
{"language":"wiki","files":144,"chars":1970522,"coldMs":{"ours":245.5,"prism":61.2},"warmMs":{"ours":48.1,"prism":34.7},"warmRatio":1.39}
```

Warm: 1.39x Prism's time (within 2x). Cold is 4x Prism's (the first run compiles our matchers
and markup's CSS and JavaScript grammars as well).

## For a reviewer

- No local MediaWiki files on this machine (none under `/nix/store`, `/usr/share` or `~` outside
  the fetched corpus), and RosettaCode has no Wiki: `test/corpus/wiki.txt` isn't there; the real
  files are GitHub's (136, mostly Bitcoin BIPs in `.mediawiki`) and Prism's fixtures (8).
- `nowiki`'s inner `tag` (`<(?:nowiki|pre|source)\b[^>]*>|<\/(?:nowiki|pre|source)>`) is
  searched in the whole token, so a `<pre …>` inside a `<nowiki>` element is a tag too.
