# AsciiDoc

`src/languages/asciidoc.ts`, from `prism-asciidoc.js` (Prism id `asciidoc`, alias `adoc`; no
other component changes it). Token types in Obsidian's order: `comment-block`, `table`,
`passthrough-block`, `literal-block`, `other-block`, `list-punctuation`, `list-label`,
`indented-block`, `comment`, `title`, `attribute-entry`, `attributes`, `hr`, `page-break`,
`admonition`, `callout` (two patterns), `macro`, `inline`, `replacement`, `entity`,
`line-continuation`.

**No pattern is greedy**, so there are no rematches: every pattern runs on the text between the
tokens of the patterns before it, and `^`/`$` with `m` see that text's edges as line edges.

The inside grammars are Prism's objects, shared as in Prism: `attributes` is one pattern (at the
top and inside `inline`), its inside is also `macro > attributes`'s, and the `rest` of `table`,
`other-block`, `passthrough-block`, `literal-block`, `title` and `attributes > interpreted` are
the top level's own patterns (`copyFromAsciiDoc`). So `inline` inside a table cell is the same
pattern as at the top, and its suite path is long (`table[0] > passthrough-block[0] > macro[0] >
attributes[0] > interpreted[0] > inline[0] > url[0]`): the suite walks `rest` first.

The component's `wrap` hook (an entity's `title` attribute) is markup's, which `render.ts`
already applies to every `entity` token: nothing to add.

## Prism quirks reproduced

- **Block delimiters**: `////` comment blocks close at the first line that _starts_ with the
  same number of slashes (no `$` after the closer); passthrough, literal (`----`, `....`) and
  other blocks (`--`, `****`, `____`, `====`) need the closing line to be exactly the opener.
  An opener is a whole line (a greedy run, then `$`), so `-----x` opens nothing. `--` is exactly
  two dashes. An unclosed block is no token.
- **Tables** run over lines separated by `\r\n`, `\n` or `\r` to the first line that is `|===`
  (3 or more `=`) and nothing else; a line ending with U+2028 or U+2029 (where `.*` stops) fails
  the table. The opener has to be `|===` alone on its line.
- **`list-label`**: `.+` backs off from the line's end, so the label ends at the _last_ `::` to
  `::::` (the run from there, at most four) or `;;` on the line that is followed by a `\s` (the
  line break too). In `a:: b:: c` the label is `a:: b::`.
- **`list-punctuation`** and `list-label` fold case (`i`), ASCII only (`[a-z]`, `[xvi]`).
  `******` (six) is no marker; `x)`, `IV)` are.
- **`indented-block`** has no `m`: `$` is the end of the text (of the fragment). After a blank
  line (`\n\n`, `\r\r` or `\r\n\r\n`; `\r\r\n` is none), lines with the first one's
  indentation; the loop gives back lines until `\2\2` (the same blank line) or the end follows.
  An indentation followed by U+00A0 is none (`\S`).
- **Titles**: an underlined title is the line and its underline (3 or more of one of `= - ~ ^ +`,
  nothing else on the line); `= x` to `===== x` (one to five `=`, a space and a character);
  `.Title` (not `. ` or `..`; `.` alone at the end is one).
- **Attribute entries** continue over lines that end with ` +` and a CR or LF line break (the
  lazy `.*?` reaches each line's end, where the loop is tried before `$`).
- **Attribute lists** (`[…]` at a line start, not `[[`) take quoted texts in `"`, `'`, `$` and
  `` ` `` (spanning lines, with backslash escapes; a backslash before a line terminator ends
  everything), one level of nested brackets, and escapes: each character has one way to be
  taken, so the first `]` the units reach closes the list.
- **Macros** (`name:target[…]`) are case-sensitive (`[a-z\d]`, no `i`) and start at a `\b`:
  `Link:x[]` is none (`ink` follows a word character). The target can't contain spaces or
  brackets.
- **Inline quotes**: the lookbehind is a line start or a character other than `\`. Constrained
  quotes (`_x_`, `'x'`, `*x*`, `+x+`, `#x#`) take units (` Q`, a character other than `Q`, `\`,
  CR, LF, or an escape) over lines; when the units' end isn't a closing `Q`, the regex splits ` Q`
  units back into a space and a closing `Q`, the last one first (a closing `Q` needs a non-word
  character or the end after it): `_a _ b_` is one quote, `_a _ c` is `_a _`, `_a _b c` none.
  Backtick quotes take spaces only together with the
  next non-space character (which may be a quote), and end at `` ` `` or `'` followed by a
  non-word character. The unconstrained ones (`__`, `**`, `++`, `+++`, `##`, `$$`, `~`, `^`,
  ` `` ''…'' `, `<<…>>`, `[[…]]`, `[[[…]]]`, `((…))`, `(((…)))`) are lazy over the lines of a
  paragraph: the first closer, not at a continuation line's first character, before an empty
  line or a U+2028/U+2029 line end. `+++`, `[[[` and `(((` give their third character back when
  they find no closer. An attribute list (`[…]`) before a quote is tried first (with `\B` before
  it for the constrained ones), then the quote alone.
- **Inside tokens**, `^`/`$` without `m` are the token's edges: `url`, `attribute-ref`,
  `italic`, `bold` match only whole tokens; `(?!^\s+$).+` (`attr-value`) skips position 0 only
  when the whole text is spaces.

## Implementation notes

Long scans end where they end whatever position they started from: quoted texts (one memo per
quote character), attribute lists (`attributesClose`), bracketed lists of macros and inline
quotes (`bracketClose`), macro targets, constrained quotes' units (`quoteUnits`: where they stop,
and the last ` Q` that could close, per position), backtick quotes' units, the lines of a lazy
run (`runStop`) and the first closer of each kind (`firstCloser`), and `{…}`. The patterns that
start them aren't greedy, so every match leaves a new fragment; the scans are memoized on the
whole text the fragment is part of (`located`) and mapped back:

- a scan that stops at a position (a closing quote, a `]`) stands if that position lies inside
  the fragment; past it, the fragment's own scan reached the fragment's end (or a step that
  crosses it, which fails there);
- a closer followed by `\B` (` ''`, constrained quotes, backtick quotes) is checked against the
  fragment's end, where `\B` holds whatever follows in the whole text;
- constrained quotes' units that run past the fragment are scanned again up to the fragment's
  end, in the whole text (`quoteUnits` with an `end`; one memo per end): their split ` Q`
  candidates near the fragment's end differ (a ` Q` whose `Q` ends the fragment closes). The
  fragments that each match leaves end where the one before did, so they share that memo. An
  earlier version scanned the fragment itself, memoized per fragment: that memo died with each
  new fragment, so `_a *b* ` repeated before a callout, a macro or a `[[…]]` (anything that cuts a
  token after the text) was worse than quadratic (ours 59 / 1728 / 47861 ms at 4k / 16k / 64k,
  Prism 3.2 / 44.5 / 710).

Line-start patterns walk a long fragment's lines from the text index's table of line ends (a
binary search per call, then the table in order), a short one's character by character. `macro`
jumps from colon to colon (a name has to end at one).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`), on the final code:

| Bug                                                                                          | Caught by                                                                                                       |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| backtracking: constrained quotes close at the first ` Q` split, not the last                 | `inline[0]` (top and in every `rest`), random input (8 tests)                                                   |
| lookbehind edge: `inline`'s lookbehind character may lie before `from`                       | `inline[0]` in all five grammars that have it                                                                   |
| escape rule: a backslash before a line terminator escapes it in quoted texts                 | `attributes > string[0]`, long random input                                                                     |
| line terminator: a lazy run continues over U+2028 (only U+2029 ends it)                      | `inline[0]` everywhere (8 tests)                                                                                |
| case folding: `list-punctuation`'s `[a-z]` lower case only                                   | `list-punctuation[0]` (3 grammars), random input (8 tests)                                                      |
| fragment mapping: ` ''` closers that end with the fragment not accepted                      | `inline[0]` everywhere (9 tests)                                                                                |
| fragment mapping: a scan stopping just past the fragment's end accepted (`r <= hi`)          | survived at first; with underlined titles that start with `"`, `'`, `]`, `}`, `` ` ``, `$`: long random input   |
| fragment mapping: constrained units that run past the fragment taken from the whole text     | long random input                                                                                               |
| fragment mapping: a backtick quote's closer at the fragment's end needs a non-word after it  | long random input                                                                                               |
| `macro`: a failed target's end skips 3 too far                                               | `macro[0]` everywhere (10 tests)                                                                                |
| `macro`: the name may start before `from`                                                    | `macro[0]` everywhere (6 tests)                                                                                 |
| line-start walk: the table's line end at the line start itself skipped (`<=`)                | long random input, real files                                                                                   |
| table specifiers: `\d+\.` taken without a digit after the dot (`1.+\|` a specifier)          | survived at first; with `1.+\|`, `2.*\|` pieces: `table > specifiers[0]`, random input (5 tests)                |
| lazy close at the fragment's end: a `''` at a line start accepted (line-start check removed) | survived at first; with ` ``a\n'' ` (+ a token after it) pieces: `inline[0]` everywhere, random input (9 tests) |

A review planted one more that survives and is equivalent: `quoteUnits` storing, for the
positions a scan records before it reaches another scan's memo, only its own last split (not the
memo's `tail`). A scan records positions and then hits a memo only if it started before the scan
that filled the memo (a scan starting at or after it reaches the memo within its first 64 steps,
which are never recorded), and it has to step over that scan's opening `Q` as a ` Q` unit. Scans
start in text order (each fragment after the last match, each `inline` start after the last),
except that `[…]Q` scans from after its `Q` before the starts inside the brackets are tried; a
scan from inside the brackets stops at that `Q` (it follows `]`, not a space). So the `tail` is
never needed.

`failedTo + 2` (one more than the planted `+3`) is equivalent: a name before a colon right after
the failed target's end needs a character there.

## Growth

`check-language`'s growth search: 0 of 728 inputs grow faster than 8x in the final run. An
earlier run flagged `''''__` (12.3x at 21 ms; Prism 0.6x): measured alone it is linear (ours
80.7 / 345.2 ms at 64k / 256k), timer noise at 4k. Another flagged `:a` (11.9x at 13 ms):
linear alone (9.2 / 30.2 / 131.7 ms at 16k / 64k / 256k), now 2.3 / 6.7 ms at 16k / 64k after
`macro` jumps to colons.

Probed by hand (built package against the oracle, best of 3, ms at 16k / 64k characters):

| Unit                                    | Ours 16k / 64k | Prism 16k / 64k  |
| --------------------------------------- | -------------- | ---------------- |
| `["`                                    | 19.3 / 71.5    | 800.6 / 11567.8  |
| line break + `["`                       | 23.0 / 86.2    | 1095.7 / 12929.2 |
| line break + `[a[`                      | 12.1 / 53.9    | 686.6 / 10137.5  |
| `a:["`                                  | 8.8 / 54.6     | 562.6 / 8558.0   |
| `a:[`                                   | 5.6 / 27.0     | 499.4 / 7328.1   |
| `a:b`                                   | 2.7 / 10.5     | 104.4 / 1603.9   |
| `a-b:c`                                 | 3.0 / 9.0      | 159.3 / 2296.3   |
| `_a `                                   | 4.8 / 24.0     | 114.9 / 2261.9   |
| `*a `                                   | 11.0 / 21.4    | 218.2 / 3914.0   |
| `'a `                                   | 6.1 / 37.3     | 367.3 / 6107.1   |
| `#a `                                   | 11.0 / 48.8    | 492.7 / 7109.5   |
| `` `a ``                                | 3.8 / 13.0     | 105.5 / 2149.2   |
| `_a *b* `                               | 13.3 / 65.3    | 77.1 / 1146.4    |
| `` `a *b* ``                            | 10.7 / 56.1    | 93.3 / 1236.9    |
| `*a _b_ `                               | 12.3 / 64.1    | 147.9 / 1990.5   |
| ` ``a ` + line break                    | 30.2 / 119.5   | 234.5 / 3700.6   |
| ` ``a *b* `                             | 4.9 / 22.4     | 37.0 / 650.4     |
| `{a`                                    | 4.4 / 19.2     | 85.9 / 1492.3    |
| `[[a`                                   | 5.2 / 42.5     | 516.3 / 9234.9   |
| `[[[a`                                  | 15.2 / 52.5    | 1319.8 / 20205.8 |
| `<<a`                                   | 1.4 / 4.6      | 82.4 / 1669.2    |
| `(((a`                                  | 4.2 / 10.5     | 283.4 / 3818.6   |
| `[a]_b `                                | 4.9 / 7.2      | 0.8 / 3.5        |
| `////` + line break + `/////`           | 12.6 / 19.4    | 4.4 / 5.6        |
| line break + `["a` + line break + `[b]` | 11.8 / 43.3    | 4.9 / 27.5       |

All linear in ours (spot checks at 256k and 1M: 4x to 5x per 4x, for example `_a *b* ` 74 /
361 / 1689 ms at 64k / 256k / 1M, `- ` 66 / 250 / 918 ms). Prism is quadratic on most of them:
not a rematch cascade (nothing is greedy) but its regexes scanning to the end again from each
start, and again in each new fragment after a match. Some multi-line inputs where neither is
quadratic are slower in ours by a constant (`*a` + CRLF: ours 19 ms at 64k, Prism 3 ms; `- `
66 ms, Prism 41 ms): every line-start pattern goes over every fragment's lines.

Text that a token cuts after the repeated units (`src` under tsx, best of 3, ms at 4k / 16k):

| Unit + end                   | Before the bounded rescan | After      | Prism       |
| ---------------------------- | ------------------------- | ---------- | ----------- |
| `_a *b* ` + `<1>`            | 63.3 / 2289.9             | 4.2 / 13.4 | 3.5 / 50.3  |
| `*a _b_ ` + `<1>`            | 81.4 / 1904.3             | 3.5 / 11.7 | 6.1 / 103.1 |
| `'a *b* ` + `<1>`            | 54.9 / 1947.3             | 2.8 / 14.7 | 7.0 / 107.7 |
| `_a [[b]] ` + `<1>`          | 46.6 / 1405.7             | 3.4 / 11.4 | 2.8 / 40.2  |
| `_a *b* ` + `x:y[]`          | 55.2 / 1911.3             | 2.7 / 12.9 | 3.3 / 48.6  |
| `_a *b* ` + line break `<1>` | 60.4 / 2173.4             | 3.7 / 14.0 | 3.4 / 50.2  |
| `_a {b} ` + `<1>`            | 63.5 / 2176.2             | 3.1 / 15.1 | 4.1 / 50.4  |

Line-start-heavy text is a constant factor slower than Prism (reported by a review, built
package): `\n.` repeated ours 3.8 / 11.3 / 44.9 ms at 16k / 64k / 256k, Prism 0.5 / 1.7 / 6.9
(about 6.5x); `+\n` ours 77.6 ms at 256k, Prism 52.1. Every line-start pattern (eleven of them)
goes over each line; linear, so recorded rather than fixed.

`test/parity/asciidoc.test.ts` has growth cases for 17 of these (one per memoized scan, and the
units that cut fragments between unclosed quotes), and 4 with a token after the repeated text
(`_a *b* `, `*a _b_ `, `'a *b* `, `_a [[b]] ` before a callout or macro: the bounded rescan).

## Speed

`check-language` (286 files, 3.1M characters: 113 GitHub files, Prism's fixtures, 150 local
files): `{"coldMs":{"ours":132,"prism":96.1},"warmMs":{"ours":86.5,"prism":86.2},"warmRatio":1}`
(earlier runs: warm ratio 0.96, 1.02).
Before the line-end table and the colon jump, warm was 1.6 to 1.9x Prism.

## Corpus

No RosettaCode language for AsciiDoc. GitHub: 113 files (10 repositories). Local: 150 files in
`test/corpus/asciidoc.txt`, almost all from git's documentation in `/nix/store` (every sixth of
the 860 distinct names), plus ninja's, OCaml's, SPIRV-Cross's and xml2lua's `.adoc` files: real,
but one project's style dominates (man pages: `[verse]`, `--option::` labels, `+` continuations,
`linkgit:x[1]` macros). Tables, admonitions, inline attribute lists and `[[[bib]]]` are mostly
from GitHub's files and the fuzz pieces.
