# Bicep

`src/languages/bicep.ts`, from prism-bicep.js (Obsidian's effective grammar is the file's own:
no other component changes it, no hook). Token types in Prism's order: `comment` (block, line;
both greedy), `property` (a name; a quoted name, greedy), `string` (triple-quoted, single-quoted;
both greedy), `interpolated-string` (greedy, with `interpolation` > `expression` that is Bicep
again, and `punctuation`), `datatype` (alias `class-name`), `boolean`, `keyword`, `decorator`,
`function`, `number`, `operator`, `punctuation`.

## Prism quirks reproduced

- **Block comments run to the end of the text** when unclosed (`(?:\*\/|$)` without `m`), and
  `/*/` doesn't close itself (the lazy scan starts after `/*`).
- **Line comments after `:`** aren't comments (`(^|[^\\:])\/\/`): `https://x` has none, and
  neither does `\//`.
- **Property names** need a line break before them (`[\r\n][ \t]*`): a property on the line of its
  `{`, or after U+2028, isn't one. `property[0]` isn't greedy, so its line break has to be
  in the same fragment (`/* c\n*/a: 1` has no property: the line break is in the comment). `[a-z_]`
  with `i` but no `u` takes ASCII letters only.
- **Quoted properties** (`'key':`) use the plain string body: a `${` stops it, so
  `'a${b}': 1` is an interpolated string, not a property.
- **Two string patterns for one syntax**: `string` takes single-quoted strings without `${…}`
  (its body stops at `${`), `interpolated-string` the ones with it. A `'` after `\` or `'`
  doesn't open either (`(^|[^\\'])`), and `\` before a line terminator (including U+2028) is no
  escape (`\\.`), so the string stops there unclosed.
- **Triple-quoted strings** need a character other than `'` after `'''` (`'''[^']`), so `''''x'''`
  starts its triple at the second quote; the close is the first `'''` after that character.
- **`${…}` holds no braces and no line breaks** (`[^{}\r\n]*`): `'${a{b}'` stops at `$`, unclosed.
  Its `expression` (`(^\$\{)[\s\S]+(?=\}$)`) needs at least one character, so `${}` is
  punctuation only; the expression is tokenized as Bicep again (strings inside `${}` included).
- **`datatype`** is the third word after `output`/`param` with only spaces and tabs between
  (`param x 1a` gives `1a`).
- **Numbers**: `1.` keeps its dot, `1e` and `3e+` give back the exponent, `.5` needs no word
  character before it (`a.1` has `1` only).
- **Operators**: the longest alternative first only where the regex orders it so (`>>>=`, `??=`,
  `?.`, `===`, `!==`); a single `.` is punctuation, `...` an operator.

## Planted bugs

Each one alone, restored from a copy of the file afterwards:

| Bug                                                                            | Caught by                                     |
| ------------------------------------------------------------------------------ | --------------------------------------------- |
| escape: `\` before a line terminator taken as an escape (`\\[\s\S]` for `\\.`) | `string[1]` matcher, all three token runs     |
| lookbehind: block comment's `/*` accepted at `from` (lookbehind before `from`) | `comment[0]` matcher, token runs              |
| case folding: `[a-z_]` without the upper case letters                          | `function[0]` matcher, token runs             |
| line terminator: U+2028 taken as `[\r\n]` before a quoted property             | `property[1]` matcher, token runs             |
| backtracking: `1e+` keeping an exponent without digits                         | `number[0]` matcher, token runs               |
| backtracking: `'''` without the `[^']` after it                                | `string[0]` matcher, token runs               |
| `${…}` body not stopping at `{`                                                | `interpolated-string[0]`, `interpolation[0]`  |
| quoted property's line break looked for before `from`                          | `property[1]` matcher                         |
| triple close searched from `q + 3` instead of `q + 4`                          | not caught: equivalent (`q + 3` is not a `'`) |
| `datatype`: one blank skipped after `param`/`output` (`k + 1` for `blanksEnd`) | `datatype[0]` matcher, token runs             |
| `datatype`: one blank skipped after the name (`e + 1` for `blanksEnd`)         | `datatype[0]` matcher, token runs             |

The two `datatype` plants survived until the pieces had runs of blanks around the name
(`param  x  int`, `output\t \tx \t y`): `param  x int` is `[keyword param]`, `"  x "`,
`[class-name int]` in Prism.

## Growth

The growth search (`scripts/growth.ts bicep 8 400`) reports 6 of 606 inputs (2 of 610 with the
later `datatype` pieces: `..5E1''''` and `'a\\'!'''`, ours 17x, Prism 55x), all the same rematch
cascade of Prism's: triple-quoted strings (`string[0]`, matched first) next to single quotes. A
single-quoted string (`string[1]` or `interpolated-string`) that closes on the first quote of a
later `'''` swallows that triple token; Prism then rematches the patterns before it from there,
which finds the following `'''…'''` pairs anew, once per unit. The number of matcher calls is
quadratic in Prism and here alike (`'''a'` repeated: `property[0]` and `string[0]` are each called
159k times at 4k characters, 2.56M at 16k); each call is constant time here, while Prism's regexes
scan, so Prism grows by about 50x per 4x and ours by 16x:

| Unit (repeated)      | ours 4k | ours 16k | ours 64k | Prism 4k | Prism 16k |
| -------------------- | ------: | -------: | -------: | -------: | --------: |
| `'''a'`              |   82 ms |  1518 ms |   27.7 s |   416 ms |    22.6 s |
| `''''1E+3.`          |   42 ms |  1022 ms |   15.6 s |   207 ms |    15.1 s |
| `'${a}'''`           |   50 ms |   707 ms |   13.9 s |   230 ms |     9.0 s |
| `'a\'b'!=''`         |   37 ms |   489 ms |    8.8 s |   395 ms |    11.4 s |
| `..3e+''''`          |   28 ms |   394 ms |    7.0 s |   101 ms |     6.7 s |
| `''''...1f(`         |   16 ms |   280 ms |    5.2 s |    80 ms |     5.1 s |
| `'''a'${{}'${a.b}`   |   11 ms |   193 ms |    3.2 s |    33 ms |     1.9 s |
| `${a.b}'''a'${a{b}'` |   10 ms |   148 ms |    2.6 s |    32 ms |     1.4 s |
| `'''${a}'`           |   25 ms |   393 ms |    7.0 s |   126 ms |     6.9 s |
| `'a'''`              |   56 ms |  1061 ms |   18.1 s |   320 ms |    17.9 s |
| `'''\n'`             |   60 ms |  1114 ms |   19.6 s |   496 ms |    29.2 s |
| `/*'''a'*/`          |    9 ms |   170 ms |    3.0 s |     6 ms |    101 ms |

(Best of three, one process, this machine under load from other jobs; in the last four rows the
64k timings and Prism's 16k ones are a single run.) `/*'''a'*/` is the same cascade behind closed
block comments: `comment[0]`'s lookbehind (`(^|[^\\])`) needs its character at or after the
position Prism searches from, so a `/*` right after a comment's `*/` doesn't open a comment, and
`'''a'*//*'''` becomes a triple-quoted string that swallows the next comment's start. Prism's
comment regex scans little there, so on this input ours is about as fast as Prism (1.4x to 1.7x
slower, as on the corpus), not faster. Making these linear would
take a single-pass stage that reproduces the cascade's result, as for JSON's `/*/*"a`.

Probed by hand (4k, 16k, 64k): a string opener before a comment opener (`'/*`, `'//`, `'''/*`,
`'''//`), closed triple strings between quotes (`'''x'''a'`), a triple inside quotes
(`'a'''b'`), unclosed strings and interpolations (`'a`, `'${a`, `'a${`, `'${'`), quoted
properties (`\n'k'`, `\n'k':'a`), backslashes (`'\'`). All are linear here; the first six are
quadratic in Prism (e.g. `'/*`: Prism 3.8 ms at 4k, 56 ms at 16k; ours 1.0, 2.6, 14.8 ms) and are
`growth()` cases in `test/parity/bicep.test.ts`.

The string bodies (plain, interpolated) and the `${…}` body are memoized on the text (each
character has one way through these loops, so where a scan stops doesn't depend on where it
started). Greedy matchers find `'`, `'''`, `/*`, `//` by lookup (`nextOccurrence`); a triple
quote without a close after it ends the search (no later one has one either).

## Speed

`check-language`: 141 files, 775,557 characters, warm 33.1 ms against Prism's 19.8 ms (1.67x),
cold 80.4 ms against 37.3 ms. Most of the rest is the engine's own loop; `operator` (a first-
character table) and `function` (jumps from `(` back over the word) were the matchers that cost.

## For a reviewer

- There are no Bicep files on this machine, so `test/corpus/bicep.txt` doesn't exist: the corpus is
  the 130 GitHub files from `test/corpus/github.json` and Prism's fixtures (RosettaCode has no
  Bicep).
- `function` scans backwards from each `(` (over blanks and a word, not before `from`); it relies on
  each `(` having at most one word that can match before it, in the parentheses' order.
