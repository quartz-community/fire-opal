# Ren'Py

`src/languages/renpy.ts`, from `prism-renpy.js` (alias `rpy`; no other component changes it, no
hook, no `inside` grammar). Token types in Obsidian's order: `comment`, `string` (the only greedy
pattern), `function`, `property`, `tag`, `keyword`, `boolean`, `number`, `operator`,
`punctuation`. Ren'Py's Python blocks are not Python here: the whole text uses this grammar.

## Prism quirks reproduced

- **Hex colour lines are strings.** The string pattern's third alternative,
  `^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$` with the `m` flag, makes any line that is exactly three
  or six hex digits a string: `add`, `fff`, `beef12`, `123` on a line of their own. With a `#` the
  line is already a comment (`comment` runs first and the string can't start inside a token), so
  `#fff` stays a comment. `^`/`$` see every line terminator (`\r`, U+2028, U+2029 too, and the
  position between `\r` and `\n`). The `#?` is given back only when the hex digits would then
  start at the `#`, which can't match: it is taken whenever it is there.
- **One-line strings run across lines**: `(?:\\.|(?!\2)[^\\])*` accepts line breaks
  (`"a\nb"` is one string). Only a backslash before a line terminator (or the end) stops a body,
  as `.` doesn't take it: `'\` + line break is no string (and no later quote on that line can
  close it). The loop stops at the first quote it reaches and can't give back to an earlier one.
- **Triple strings need one character inside** (`[\s\S]+?`): `""""""` is the string `""` twice;
  an unclosed `"""a` falls back to the one-line alternative, the string `""`.
- **`comment` is `(^|[^\\])#.+`**: not greedy and without `m`, so `^` is the fragment's start;
  a `#` right after a backslash is no comment, and a `#` at the end of a line (`.+` needs a
  character) is none either.
- **Numbers**: `\d` is tried before `0x[\da-f]`, and everything after it is optional, so `0x1F`
  is the number `0` (the hex alternative never gets a turn). `0[bo]` is given back when no digit
  follows: `0bz` is `0b` (the `\d` `0`, then the hex digit `b`), `0o` is `0`. `[\da-f]*` takes
  `e`, so `1e+5` is `1e`, `+`, `5`; `deadbeef` is no number (it starts with a letter), `1abcdef`
  is one. A leading `.5` needs `\B` (no word character before the `.`).
- **`tag` has `|\$`**: `$` alone is a tag, and splits words (`foo$bar`: `bar` is a tag).
  `[hv]box` is `hbox`/`vbox` in the alternation's place.
- **Case folding**: `function` (`[a-z_]` with `i`) and `number` (`[\da-f]`, `e`, `j`, `x`, `b`,
  `o` with `i`) fold ASCII only (no `u` flag): `ſ` and the Kelvin sign are no letters there.
  `boolean` takes `True`, `true`, `False`, `false` only.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (`cp`), restored the same way:

| Bug                                                                   | Caught by                                   |
| --------------------------------------------------------------------- | ------------------------------------------- |
| triple string closes from `p + 3` (backtracking: `+?` needs one char) | `string[0]`, random input (all kinds), long |
| comment lookbehind may start before `from` (lookbehind edge)          | `comment[0]`                                |
| a backslash takes a line break in a string (escape rule)              | `string[0]`, random input (all kinds), long |
| hex line's `$` only before `\n` (line-terminator rule)                | `string[0]`, random input (all kinds), long |
| function names start with a lower-case letter only (case folding)     | `function[0]`, random input, real files     |
| `0[bo]` kept without a digit after it (backtracking)                  | `number[0]`, random input (all kinds), long |
| one memo for both quote kinds (memoized scans)                        | long random input, real files               |
| hex line start not checked (`^` with `m`)                             | `string[0]`, random input (all kinds), long |
| comment `.*` instead of `.+`                                          | `comment[0]`, random input, real files      |

All caught on the first run. After the speed work (below) the string matchers were planted again:

| Bug                                                         | Caught by                                      |
| ----------------------------------------------------------- | ---------------------------------------------- |
| backslash-to-backslash body: a backslash takes a line break | `string[0]`, random input (all kinds), long    |
| one memo for both quote kinds                               | long random input (see below)                  |
| direct hex-line scan doesn't check the line start           | `string[0]`, random input (all kinds), long    |
| tag words looked for up to 2 past the next `$`              | `tag[0]`, random input, real files             |
| memoized hex scan taking over after 1 line instead of 64    | survives: equivalent (same result, speed only) |

The shared memo first survived: a body scan now steps from backslash to backslash, so it is
memoized only after 64 backslashes. Long pieces with 70 escapes (`\x`, `\'`, `\"`, open or
not) were added to the long random input, which then caught it.

## Growth

Fixed (now in `test/parity/renpy.test.ts`):

- `$` repeated and `a$` repeated were quadratic: the tag matcher looked for a tag word to the end
  of the fragment before taking the `$` before it. It now looks for words only up to the next `$`
  (found by lookup). Before: 1049 ms at the growth search's size, 16x for 4x the text; Prism
  1.0x, 2 ms.
- First version profiled at 3.6x Prism on the corpus: the hex-line search ran on every string
  search over every line up to the next hex line (memoized, but a map lookup per line), and
  string bodies were memoized per character. Now the hex lines are looked at only between the
  search's start and the next quote (directly for up to 64 lines, then by the memoized scan), and
  a string body steps from backslash to backslash by lookup.

Prism is quadratic, ours linear (its rematch cascade: each string swallows the comment inside it,
and the rematch reruns `comment` over the rest). Machine heavily loaded (load average ~29), ms,
best of 3:

| Unit  | Ours 32k / 128k | Prism 32k / 128k |
| ----- | --------------- | ---------------- |
| `"#"` | 29 / 59         | 118 / 1602       |
| `'#'` | 7 / 39          | 222 / 1805       |

Probed by hand at 4k/16k against Prism, no superlinear one for us: mixed openers (`'''"`,
`"""'`, `"'''`, `'"""`, `'''a'`, `"a'''`, `'''"#`), string openers before comment openers (`"#`,
`'#`, `'''#`, `"""#`), comments before string openers (`#'`, `#"`, `#'\n`, `x#"\n`), unclosed
strings and escapes (`'\` + line break, `"\"`, `'\'`, `'a\` + line break + `"`), hex lines next to
quotes (`fff\n'`, `fff\n"`, `\nfff'`, `'\nfff\n`).

The final `check-language` growth search: 0 of 597 inputs grow faster than 8x. An earlier run
flagged 12 inputs at 8-10x, all at ~6 ms for the larger text (`"\#\n`, `>>deadbeef`, `%Foo(`,
`<>false`, `1.5.3*`, `*=*<=`, ...): run through `growth()` (CPU time, from 16k characters up to
where the small text takes 20 ms) every one was linear, so they were timer and GC noise on a
loaded machine.

## Speed

`check-language`: `{"language":"renpy","files":229,"chars":4317476,"coldMs":{"ours":227.9,"prism":142.6},"warmMs":{"ours":153.8,"prism":100.7},"warmRatio":1.53}`
(PASS, within 2x warm).

## Corpus

No RosettaCode language for Ren'Py. 139 files from GitHub (`test/corpus/github.json`), Prism's
fixtures, and 83 local files in `test/corpus/renpy.txt`: Ren'Py's own `renpy/common` scripts
(`.rpy`, `.rpym`) from a game install on this machine, so all of one engine version and style.

## For a reviewer

- `function` jumps from `(` to `(` and scans the word back: the match is the whole word before
  the `(` (`\w*` can't give back to a `(`), starting at a word start at or after `from`.
- `string` interleaves quotes and hex lines: before trying a quote, the lines between the search's
  start and that quote are checked for a hex line (they can't start at the same position).
