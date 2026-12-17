# Stata

`src/languages/stata.ts`, from `prism-stata.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (two patterns, both greedy), `string-literal` (greedy;
inside: `interpolation` with `punctuation` and `expression`, which is Stata again, and
`string`), `mata`, `java`, `python` (greedy; alias `language-<name>`; inside: those languages'
grammars), `command` (greedy, alias `keyword`), `variable`, `keyword`, `boolean`, `number`,
`function`, `operator`, `punctuation`.

Reused: `string-literal` is Mata's `string` regex exactly (`mataMatchers.string`), and the
embedded blocks' `inside` are our `mata`, `java` and `python` grammar objects (Prism's `inside`
is `Prism.languages.mata`/`java`/`python` itself; the suite stops at another language).

## Prism quirks reproduced

- **`*` comments** (`(^[ \t]*)\*.*`, m flag): only blanks (space, tab: not U+00A0) before the
  `*` on its line; any line terminator (`\r`, `\n`, U+2028, U+2029) starts a line. The
  lookbehind's line start must be at `from` or later.
- **`//` and `/* */`** (`(^|\s)\/\/.*|\/\*[\s\S]*?\*\/`, no m flag): `//` needs a `\s` before
  it (any `\s`, U+00A0 too) or the start of the whole text; `x//y` is no comment, ` ///` is. The
  line comment's match starts at its lookbehind character, so ` //*a*/` is a line comment (it
  starts one character before the `/*`), while at `from` = the space's successor it is the block
  `/*a*/` (from the second `/`). `/*/` doesn't close itself. A `/*` with no `*/` after it means
  no block comment at any later `/*` either.
- **Strings**: as Mata's (see `docs/languages/mata.md`): `"[^"\r\n]*"` passes U+2028; compound
  strings ``[‘`']".*?"[’`']`` end at the first `"` followed by a closing quote and stop at any
  line terminator.
- **Interpolation** inside a string: `${…}` up to the first brace (a `{` first is no
  interpolation), or a macro ``[‘`']\w[^’`'\r\n]*[’`']``: an opener, a word character, then the
  first of `’`, `` ` ``, `'`, `\r`, `\n` must be a closing quote (`‘` is no stop: `‘a‘b’` is one
  macro; U+2028 is no stop). Its `punctuation` is `^\$\{|\}$` without m: only the fragment's
  start and end.
- **`mata:` / `java:` / `python:` blocks** (`(^[ \t]*mata[ \t]*:)[\s\S]+?(?=^end\b)`, m flag):
  the body starts after the colon, has at least one character, and ends before the first `end`
  at a line start with `\b` after it (`endx` doesn't end it, `end ` and `end(` do). No `end` line
  after a header means no block for any later header either.
- **`command`**: per line start, `[ \t]*`, an optional `.` + blanks, then a prefix, then
  `[a-zA-Z]\w*`. No quantifier gives back anything the rest could use, so each part has one
  candidate: the prefix `by …:` needs its word to be a whole `\w` run (`by2: x` is the command
  `by2`) and the first of `:`, `\r`, `\n` after it to be `:` (U+2028 doesn't stop it: a command
  after a colon on the next U+2028 line); if no name follows the colon, `capture x` (blank
  prefix, no `\b`: `capturex y` is the command `capturex`), else the line's first word itself
  (`capture` alone, `by x` without colon, `mi: 1` gives `mi`).
- **`keyword`**: words need `\b` on both sides; `mi[ \t]+estimate` is one keyword (`mi` alone is
  none).
- **`number`** (`\b\d+(?:\.\d+)?\b|\B\.\d+`): `1.5a` gives `1` (the fraction is given back, the
  `\b` before `.` holds), `a.5` gives `5`, `.5` needs no `\w` before the `.`.
- **`function`** (`\b[a-z_]\w*(?=\()`, i flag without u): ASCII letters in either case, no space
  before `(`.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`):

| Planted bug                                                            | Failed tests |
| ---------------------------------------------------------------------- | ------------ |
| `1.5a` gives no number (backtracking: the digits without the fraction) | 5            |
| `//`'s lookbehind space allowed before `from` (lookbehind edge)        | 1            |
| `‘` closes a macro and stops its scan (closing-quote rule)             | 5            |
| `${…}` ignores a `{` inside (`[^{}]*`)                                 | 4            |
| `function` lower case only (i flag folding)                            | 5            |
| `by …:` colon scan stops at U+2028 too (line terminators)              | 4            |

A first try at the quote rule (`‘` accepted by `isCloser` alone) survived: it is equivalent, as
the scan never stops at a `‘`, so `isCloser` never sees one.

## Growth

`scripts/growth.ts` (via `check-language`): 1 of 684 inputs grows faster than 8x: `"'*/*`
(ours 17.4x, 316 ms; Prism 59.8x, 3555 ms). It and `"*/*` are **Prism's own rematch cascade**:
the comments are found first (`/*"*/` chains), each string then swallows the comment its
closing `"` is in, the comments are matched again after it and each new comment swallows the
next one, through the rest of the text, and the next string does the same. The engine replays
Prism's passes, so it is quadratic as Prism is (best of three, ms):

| Unit    | Ours 4k / 16k / 64k   | Prism 4k / 16k |
| ------- | --------------------- | -------------- |
| `"*/*`  | 25.4 / 472.5 / 7717.7 | 105.2 / 5941.7 |
| `"'*/*` | 16.3 / 290.7 / 4871.2 | 64.6 / 3871.2  |

Fixing it needs a single-pass first stage that reproduces the cascade's result (like JSON's
`/*/*"a`, AGENTS.md "Known cases"). Probed by hand (string, comment, compound, macro and
block-header openers mixed, unclosed ones, 4k / 16k, ms):

| Unit         | Ours 4k / 16k | Prism 4k / 16k |
| ------------ | ------------- | -------------- |
| `"/*`        | 3.4 / 2.0     | 2.5 / 19.5     |
| `/*"`        | 0.5 / 1.8     | 1.4 / 19.2     |
| `` `""/* ``  | 6.0 / 23.9    | 4.9 / 47.9     |
| `'"x""/*`    | 2.2 / 9.9     | 1.3 / 17.1     |
| `` `"a"b ``  | 5.5 / 20.3    | 3.2 / 47.4     |
| `‘a`         | 0.5 / 1.7     | 7.0 / 115.1    |
| `\nmata:`    | 1.0 / 3.1     | 3.1 / 48.8     |
| `"\nmata:\n` | 0.7 / 2.7     | 2.2 / 34.0     |
| `\njava:x\n` | 0.7 / 3.0     | 2.3 / 34.4     |
| ` by`        | 2.0 / 7.8     | 4.6 / 68.8     |
| `\nx`        | 1.3 / 7.8     | 0.5 / 1.8      |
| `/*/`        | 2.7 / 12.4    | 0.1 / 0.6      |

All but the two cascades are linear here (to 256k where checked: `/*/` 234 ms, `\nx` 217 ms,
`` `"a"b `` 364 ms); the Prism-quadratic ones are `growth` cases in `test/parity/stata.test.ts`.
What keeps them linear: the line scans of `*` comments, commands and block headers are memoized
by line start (`stata-star`, `stata-command`, `stata-mata`/`-java`/`-python`), the search for
an `end` line (`stata-end`) and for a `//` with a space before it (`stata-line-comment`) too,
and macro quotes find their stop by lookup (`nextOccurrence` per stop character), not by
scanning (`‘a` repeated has no closing quote: each opener's scan would run to the line's end).
Some simple repeats (`\nx`, `/*/`) are slower than Prism at these sizes (constant factors of the
engine and the lookups), linear all the same.

## Speed

`scripts/check-language.ts stata` (303 files, 1.9M characters):
`{"coldMs":{"ours":192.3,"prism":119.9},"warmMs":{"ours":136.5,"prism":81},"warmRatio":1.69}`
(an earlier run, before the line scans were memoized: warm ratio 1.45; the machine was busy
with other jobs, so the ratio varies by run). The final growth search flagged `"'*/*` at 18.4x
(473 ms; Prism 49.5x, 3877 ms).

## For a reviewer

- No Stata files exist on this machine (`test/corpus/stata.txt` only says so); the corpus is
  RosettaCode's Stata solutions, the GitHub files in `test/corpus/github.json` and Prism's
  fixtures (303 files after sampling).
- `string-literal` reuses Mata's matcher (the regexes are identical); the memo name it uses is
  Mata's (`mata-compound`), harmless as the scan is the same.
- The two cascades above are quadratic as in Prism (ours ~12x faster at 16k).
