# KuMir (kumir)

`src/languages/kumir.ts`, from `prism-kumir.js` (alias `kum`; no other component changes it, no
hook; the dumped effective grammar is the file's). Token types in Obsidian's order: `comment`,
`prolog` (greedy), `string` (greedy), `boolean`, `operator-word` (alias `keyword`),
`system-variable` (alias `keyword`), `type` (two patterns: alias `builtin`, alias `important`),
`keyword`, `name`, `number` (`i` flag), `punctuation`, `operator-char` (alias `operator`). No
pattern has an `inside` grammar.

## Prism quirks reproduced

- **Words are delimited by N, not `\b`.** Every word pattern is `(^|[N])core(?=[N]|$)` with N =
  `[\s\x00-\x1f\x22-\x2f\x3a-\x3f\x5b-\x5e\x60\x7b-\x7e]` (`nonId`). `!`, `@`, `_`, DEL, digits
  and every non-space character from U+0080 on are identifier characters: `да!`, `@нет`, `не_`
  are no keywords; U+00A0, U+2028, U+3000 and the other `\s` characters are N, so ` да` is
  a boolean. Cyrillic is never a `\w` character, which is why `\b` would not work; the matchers
  use a 64k table of N (`NON_ID`) and never `\b` except in `number`, where it is decided by N
  (below).
- **Optional tails take only plain spaces**: `арг\x20*рез`, `цел\x20*таб` (any number, also none:
  `аргрез`, `целтаб`), `кон(?:\x20+|_)исп`, `кц(?:\x20+|_)при`. A tab, U+00A0 or a line break
  between them means two tokens. When the tail is followed by an identifier character
  (`арг резы`), the regex backs off to the bare word (`арг`), and `резы` becomes a name.
- **`раза?`**: `раз` and `раза` are keywords, `ра` and `разаа` aren't.
- **`name` joins identifier runs with `\x20+`**: `имя файла` is one name, `x  y` too (any number
  of plain spaces), `x\ty` is two. It runs on the text between earlier tokens, so a keyword or a
  type ends it (`a кон b`: name, keyword, name). The first character can't be a digit (`1x` is
  neither name nor number). Nothing after the first character can fail, so the regex's
  super-linear backtracking (flagged in the component) never happens: the matcher takes every run
  that spaces lead to.
- **`number`**: before the start is always N or the text's start (never `\w`), so `\b` before a
  digit and `\B` before `$` and `.` always hold, and after a hex run `\b` holds exactly where the
  N lookahead does. `\d+(\.\d*)?` backs off to the digits before the `.` (which is N): `1.5x` →
  `1`, `1.e2` is one number, `2.5.3` → `2.5`. Hex and the exponent fold ASCII only (`$FF`,
  `1E+5`).
- **`string`** excludes only `\n` and `\r`: a string runs across U+2028 and U+2029. `comment` and
  `prolog` use `.*`, which stops at all four line terminators.
- **`punctuation`** tries `:=` first, then `:`; `operator-char` `**`, `<=`, `<>`, `>=` before the
  single characters.

## Planted bugs (all caught)

Each planted alone in a copy of the final `kumir.ts`, the suite run, the file restored:

| Bug                                                                    | Failing tests |
| ---------------------------------------------------------------------- | ------------- |
| `1.5x`: no back-off from `1.5` to `1` (backtracking)                   | 5 of 20       |
| lookbehind character allowed before `from` (`p = from` not `from + 1`) | 8 of 20       |
| string break on U+2028 instead of `\r` (line terminators)              | 4 of 20       |
| hex digits lower case only (`i` flag folding)                          | 6 of 20       |
| exponent `e` lower case only (`i` flag folding)                        | 6 of 20       |
| name runs joined by any `\s` instead of `\x20`                         | 6 of 20       |
| `арг`/`кон`/`цел` tails after any `\s` instead of `\x20`               | 7 of 20       |

A review found three N plants the first pieces missed: backtick, `~` and control 0x1f each made
an identifier character (`` `да``, `~да`, `\x1fда` became one name). The pieces held only the N
punctuation the constructs use. They now hold every other ASCII N character (``%&?\^`{}~``),
controls from both ends of 0x01-0x1f (`\x01`, `\x08`, `\x0e`, `\x1b`, `\x1f`, `\f`) and words
next to them. Each plant then fails 12 of 20 tests (before the growth cases below were added), as
do `\x01` and the last character of the `[-^` range removed; removing `?` fails 13.

## Growth

`scripts/growth.ts kumir 8 400` reports at most one input over 8x per run, a different one each
time (`*нач1E+5`, `''арг  резы`), at 6 to 13 ms: noise. Measured again at 64k, 256k and 1M
characters, both are linear (ours 11 → 54 → 229 ms and 13 → 54 → 175 ms; Prism 8 → 41 → 145 ms
for the second).

By hand (rematch cascades, units mixing `|`, `#`, both quotes and line breaks, at 4k, 16k and 64k
characters), Prism is quadratic on one shape: a string around a prolog on one line, `"#"` or
`'#'` repeated. The prolog runs to the line's end; each string swallows it and the rematch
searches the prolog to the line's end again. 64k characters: Prism 1,040 ms (`"#"`) and 988 ms
(`'#'`), ours 21 ms and 19 ms (`nextLineEnd` and `nextOccurrence` are lookups); ours is linear up
to 1M characters (452 ms). The same cause makes Prism quadratic when other tokens sit between
the strings: `("#"`, `да "#"`, `x "#" y` (64k characters: Prism 515, 370 and 292 ms, about 8x to
13x for 4x the text; ours 15, 14 and 13 ms, and 372, 304 and 277 ms at 1M). All five units are
in `test/parity/kumir.test.ts` as growth cases. Everything else probed is linear in both.

## Speed

`scripts/check-language.ts kumir` (86 files, 116,040 characters):
`{"coldMs":{"ours":51.5,"prism":34.5},"warmMs":{"ours":10.6,"prism":11},"warmRatio":0.96}`. A first version that called each word pattern's
core at every start after N, through a `Map` lookup, was 3.2x slower: each word matcher now has
a 64k first-character table and checks the lookbehind only there.

## Corpus

No RosettaCode language for KuMir and no `.kum` files on this machine (`/nix/store`,
`/usr/share`, `~`), so `test/corpus/kumir.txt` is not added: the corpus is the 75 GitHub files in
`test/corpus/github.json` plus Prism's fixtures (86 files in all).
