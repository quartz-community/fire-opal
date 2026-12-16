# crystal

`src/languages/crystal.ts` is prism-crystal.js as Obsidian loads it. It extends Ruby: it replaces
`keyword` (now two patterns), `number`, `operator` (`->`, then Ruby's operator) and `punctuation`
(adds `\`), and inserts `attribute`, `expansion` and `char` before `string-literal`. No other
component modifies it, and it has no hook. The effective grammar (`scripts/dump-grammar.ts
crystal 3`) is the same as prismjs 1.30.0's file. Prism knows it only as `crystal`.

## Reused from Ruby (and clike)

Every pattern Crystal takes over from Ruby (`comment`, the string, command and regex literals,
heredocs, `class-name`, `variable`, `symbol`, `method-definition`, `builtin`, `constant`,
`double-colon`, Ruby's `operator`, interpolation and its `content`/`delimiter`) has the same regex
in Prism's Crystal, so `crystal.ts` uses `rubyMatchers` (already exported by `ruby.ts`) and
`clikeMatchers` (`boolean`, the class-name `punctuation`). No other file changed apart from
`registry.ts` (generated).

The **grammar objects are Crystal's own**: `extend` deep-clones Ruby's grammar, and the clone of
the interpolation `content` (Ruby inside Ruby) becomes Crystal inside Crystal (`insertBefore` then
points every reference at the final `Prism.languages.crystal`). So every literal's inside grammar
is built again in `crystal.ts`, its `content` set to `crystal`, and so are attribute `args` and
expansion `content` (both Crystal). Sharing Ruby's objects would highlight `#{…}` as Ruby.

## Prism quirks reproduced

- **`attribute`** (`@\[.*?\]`, not greedy): from `@[` to the first `]` on the same line (`.` stops at
  CR, LF, U+2028, U+2029), so `@[[a]]` ends at the first `]` and `@[a\nb]` is none. Inside:
  `delimiter` (`^@\[|\]$`, alias `punctuation`), the first word after leading whitespace as
  `attribute` (`^(\s*)\w+`, alias `class-name`; `@[1]` has `1` as a class name), and `args`
  (`\S(?:[\s\S]*\S)?`), the rest from the first to the last non-space character, as Crystal.
  `@[]` and `@[ ]` have only delimiters.
- **`expansion`** (`\{(?:\{.*?\}|%.*?%)\}`, not greedy): `{{` to the first `}}`, `{%` to the first
  `%}`, on one line; `{{%a%}}` is a `{{` expansion, `{%}` none, `{%%}` one. `content`
  (`^(\{.)[\s\S]+(?=.\}$)`) is everything between the two-character delimiters, so `{{}}` and
  `{%%}` have none; `delimiter` (`^\{[\{%]|[\}%]\}$`) has alias `operator`.
- **`char`** (greedy, before `string-literal`): `'` and one or two characters that are not `\`, CR
  or LF (two first: `'ab'` is a char, `'''` too: the apostrophe counts as a character; U+2028 is
  allowed), or `\` and any character but a line terminator, or `\u` with one to four hex digits, or
  `\u{` one to six hex digits `}`. A longer hex run is no char (`'ሴ5'`); the quote that fails
  as a char can still start a Ruby quoted string (`'abc'` is a `string-literal`).
- **`keyword[1]`** (`(\.\s*)(?:is_a|responds_to)\?`): after a `.` and any whitespace (line breaks
  and U+00A0 too), `is_a?` and `responds_to?` with their `?`; no word boundary after it.
- **`number`**: `0b`/`0o`/`0x` with `_` inside but not at the end of the digits, decimals with `_`,
  an optional fraction (`.` and at least one digit: `1.` is `1` and `.`) and exponent, and an
  optional suffix `_`, `_i8`…`_f64` (only 8, 16, 32 and 64: `1_i128` is no number, `1_u` neither),
  then a word boundary. A failed `0b`/`0o`/`0x` falls back to the decimal alternative, which
  fails at the letter (`0b2` is no number). `1i32` is no number (the suffix needs `_`).
- **`operator`**: `->` is its own pattern before Ruby's (so `->` is one token, not `-` and `>`).
  `punctuation` adds `\`.
- Crystal's `keyword` list has no `and`, `not`, `or`, `nil`, `new`, `in`, `each`, `raise`,
  `public`, … (Ruby's): those are plain text here; `as` comes before `asm` (both whole words).

## Planted bugs

Each bug planted alone in a copy of `crystal.ts`, the suite (`test/parity/crystal.test.ts`) run,
and the file restored from the copy (`cp`):

| Bug                                                                                     | Caught by                                                                  |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `char`: `[^\\\r\n]{1,2}` doesn't give back to one character (backtracking)              | `char[0]`, random tokens, real files, memo and cascade tests               |
| `keyword[1]`: the `.` may lie one before `from` (lookbehind edge)                       | `keyword[1]`                                                               |
| `char`: `\\.` takes a line terminator (escape rule)                                     | `char[0]`, random tokens (short, long, other whitespace)                   |
| `attribute`: only CR and LF end the line, not U+2028/U+2029 (line terminator)           | `attribute[0]`, random tokens (short, long, other whitespace)              |
| `\u` hex digits only in lower case (case)                                               | `char[0]`, `number[0]` (shares `isHex`), random tokens, real files         |
| `expansion`: a failing opener skips the other kind's openers up to its line end as well | random tokens; `expansion[0]` too after pieces like `{{a {%b%}` were added |
| `char` search memoized under Ruby's quoted-string memo name                             | "memoized searches"                                                        |
| `char`: the two-character branch rejects U+2029 as the second character                 | `char[0]`, random tokens (short, long, other whitespace)                   |
| `char`: the first character may not be U+2029                                           | `char[0]`, random tokens (short, long, other whitespace)                   |

The expansion plant survived the matcher test at first (only the token tests caught it): the
pieces had no unclosed opener of one kind before a closed one of the other on the same line.
Pieces of that shape were added. A review found that rejecting U+2029 as the char's second
character survived the whole suite (the pieces had U+2028 there but no U+2029, and `'a\u2029'` is a
`char` in Prism, a `string-literal` with the bug), and the same on the first character was caught
only by the random "other whitespace" test: pieces `'\u2029'`, `'a\u2029'`, `'\u2029\u2029'` and
`'\u2028\u2029'` were added, and `char[0]` catches both now. Coverage: `MIN_HITS` flagged the interpolation `content` (a text
that is exactly `#{…}`) at first; more whole `#{…}` pieces fixed it.

## Growth

Fixed (ours linear, Prism quadratic; `test/parity/crystal.test.ts`, "grows linearly"), times at
4k, 16k and 64k characters:

| Unit repeated | Ours             | Prism             | Fix                                                        |
| ------------- | ---------------- | ----------------- | ---------------------------------------------------------- |
| `@[`          | 1.0 → 2.0 → 5.1  | 2.8 → 35 → 440 ms | `]` and line end by lookup; a failing line skipped at once |
| `@[a`         | 0.5 → 1.2 → 4.8  | 2.8 → 19 → 307 ms | same                                                       |
| `{{`          | 0.6 → 2.2 → 8.3  | 3.6 → 71 → 870 ms | closer and line end by lookup, per opener kind             |
| `{%`          | 1.1 → 2.9 → 13.1 | 2.2 → 29 → 446 ms | same                                                       |
| `{{a}`        | 0.4 → 1.4 → 7.5  | 1.1 → 16 → 240 ms | same                                                       |
| `{%a%`        | 0.7 → 3.1 → 13.0 | 1.2 → 15 → 231 ms | same                                                       |
| `{{ {%`       | 0.4 → 1.7 → 7.7  | 1.5 → 23 → 351 ms | same                                                       |
| `@[ {{`       | 0.3 → 1.1 → 6.9  | 1.5 → 22 → 369 ms | same                                                       |

The `char` search is memoized like Ruby's greedy literals (`crystal-next-char`). Unclosed chars
(`'`, `'\u{`, `'ሴ5`, `'ab`) and numbers (`1_`, `1_1.`, `0x_`, `1e`) and `. ` are linear.

The growth search in `scripts/check-language.ts` reports units at 4k → 16k with ratios of 8–18x
(REVIEW), all at about 10 ms: `%i{a b}`, `:"`, `define#{\n}:é`, `@[ 2 ]`, `%(x)`, `@[  ]`,
`%r{a/b}i@a[b]`, `%r{a/b}i\n=end`, `def f(a)`, `@[ a]`, `%Q`, `def é`. Measured again from 16k to
64k to 256k they are linear (4–6x per 4x, e.g. `@[ a]` 3.2 → 18.7 → 86.7 ms, `:"` 8.4 → 29.8 →
139 ms, `%i{a b}` 5.5 → 8.5 → 43.7 ms): timer resolution, the garbage collector and the
machine's load at 4k. A later run listed `with{{x}}` (ours 8.4x at about 12 ms, Prism 1.7x): it is
linear too (4k → 16k → 64k → 256k, warm: 1.6 → 7.2 → 31.5 → 131.3 ms; Prism 1.1 → 4.0 → 21.0 →
121.3 ms).

**Prism's own rematch cascades** (recorded, not fixed; tokens checked in "Prism's rematch
cascades"). Ruby's cascades (docs/languages/ruby.md) are here too, and the greedy `char` is one
more opener that takes part: a `'` that fails as a char starts a Ruby quoted string, and mixes of
`'` with `"`, `` ` ``, `%|`, `:"` cascade the same way. Ours runs Prism's algorithm and stays
below Prism in growth and time (4k → 16k):

| Unit repeated | Ours           | Prism           |
| ------------- | -------------- | --------------- |
| `'"`          | 119 → 2,157 ms | 391 → 17,146 ms |
| `"'`          | 321 → 5,594 ms | 735 → 16,345 ms |
| `` '` ``      | 160 → 2,724 ms | 318 → 16,099 ms |
| `'%\|`        | 48 → 783 ms    | 140 → 6,745 ms  |
| `':"`         | 47 → 864 ms    | 136 → 6,667 ms  |
| `'a"`         | 47 → 790 ms    | 133 → 6,645 ms  |
| `{%'"`        | 42 → 868 ms    | 211 → 10,446 ms |
| `''"`         | 51 → 813 ms    | 128 → 6,758 ms  |
| `` '"` ``     | 199 → 3,864 ms | 462 → 17,559 ms |
| `"''`         | 120 → 2,349 ms | 220 → 9,713 ms  |
| `'/"`         | 95 → 1,739 ms  | 208 → 7,862 ms  |
| `'%q\|`       | 16.3x          | 47.0x           |
| `'"%\|`       | 21.7x          | 50.7x           |
| `` "'` ``     | 244 → 5,299 ms | 550 → 20,670 ms |
| `'"'"'`       | 17.8x          | 52.4x           |
| ` ```' `      | 59 → 1,528 ms  | 296 → 20,986 ms |

The last seven rows came from a review after the first version of these docs: `'/"` brings in
Ruby's greedy regex literal (`/…/`) as one more opener, and `'%q|` the `%q` literal; the backtick
triple is Ruby's own (docs/languages/ruby.md) and cascades here too. Rows with only ratios were
measured by the reviewer as ratios. Tokens are Prism's on all of them (2k characters, and the
cascade token tests at 300 repetitions); none is quadratic where Prism is linear. The family is
open-ended (any mix of greedy openers that fail and swallow each other), so the table lists the
units found, not all of them.

`scripts/check-language.ts crystal` runs reported two more of them (REVIEW), 4k → 16k:
`"'"` ours 16.8x (3,167 ms at 16k) against Prism 48.8x (20,247 ms), and `'"'` ours 18.6x
(1,216 ms) against Prism 40.4x (6,782 ms). The run after the review added `'\r'{%}` (a `'` that
fails as a char at the CR, then `{%}`, which is no expansion): measured again, ours 94 → 1,457 ms
(15.5x) against Prism 260 → 13,061 ms (50x). In that run `"'"` showed ours 29.6x against Prism
18.3x: one slow Prism sample at 4k. Measured again it is ours 181 → 2,987 ms (16.5x), Prism 381 →
19,489 ms (51x). All three are in the cascade token tests. An earlier run of the same search (on
a loaded machine) listed only units that are linear when measured at larger sizes (see above).

Units mixing the new openers with each other or with a quote (`{{'`, `@['`, `'@[`, `@["`,
`{{"`, `'<<A\n`, `'\\"`, `'/`, `'=begin\n`) are linear (Prism is quadratic on the ones with
`@[`/`{{`).

## Speed

`scripts/check-language.ts crystal`, 230 files, 169 k characters: warm 20.0 ms against Prism's
12.2 ms (1.64x), cold 49.6 ms against 30.7 ms. (Earlier runs: 1.38x, 1.5x and 1.56x warm.)

## For the reviewer

- Real code is thin: there are no Crystal files on this machine outside RosettaCode's, and
  `test/corpus/github.json` lists none for Crystal, so the corpus is RosettaCode (every nth of 660
  solutions, small programs) and Prism's fixtures. `test/corpus/crystal.txt` lists nothing (a
  comment says why). Attributes and macro expansions are rare in RosettaCode's programs; the
  random tests cover them.
- `crystal-pieces.ts` imports Ruby's pieces and adds Crystal's.
- The rematch cascades above stay superlinear in ours too; only the engine could change that.
