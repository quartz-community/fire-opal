# Gherkin

`src/languages/gherkin.ts`, from `prism-gherkin.js` (no other component changes it, no hook).
Token types in Obsidian's order: `pystring` (alias `string`), `comment`, `tag`, `feature`
(inside: `important`, `keyword`), `scenario` (inside: `important`, `keyword`), `table-body`
(inside: `outline` alias `variable`, `td` alias `string`, `punctuation`), `table-head` (inside:
`th` alias `variable`, `punctuation`), `atrule`, `string` (inside: `outline`), `outline`. No
pattern is greedy, so there are no rematches: each pattern runs once over each fragment the
patterns before it left, from the fragment's start.

The keyword alternations (93 feature, 286 scenario and 400 step keywords in some 70 human
languages) are in `src/languages/gherkin-words.ts`, extracted from the oracle's regexes in their
order (the extraction checked that no keyword holds a regex metacharacter or an astral
character). None of the three regexes has the `i` flag: keywords are case-sensitive (`given ` and
`FEATURE:` are no keywords; the lists have their own case variants such as `But`/`BUT`, `an`/`AN`).

## Prism quirks reproduced

- **`feature` has no `m` flag** but its own line-break lookbehind
  `((?:^|\r?\n|\r)[ \t]*)`: `^` is only the start of the fragment, and only CR and LF start a
  line (after U+2028 there is no feature; `scenario`, `comment`, `tag` and `atrule` have `^` with
  `m`, so U+2028 and U+2029 start lines for them).
- **A feature's description**: `(?:[^:\r\n]+(?:\r?\n|\r|$))*` after the colon takes the lines
  that follow as long as each is non-empty and has no colon; a line with a colon (or an empty
  line) ends it before that line, and `$` is the fragment's end only. CRLF is one line break.
  U+2028 is an ordinary character there.
- **`scenario`'s title** is `[^:\r\n]*`: it stops at the next colon (`Scenario: a: b` has the
  title ` a`); `important` inside is `(:)[^\r\n]*` and can be empty.
- **Keyword order** only matters where a keyword is a prefix of another; since every feature and
  scenario keyword must be followed by `:` and every step keyword by a blank, the first in list
  order that fits is taken (`'a` fails before `'ach `, `Given y'all ` before `Given `).
- **Step keywords** (`atrule`) need at least one blank before them (`(^[ \t]+)`): `Given x` at a
  line's very start is no step keyword. Some keywords contain `<` (`그러면<`, `Lorsqu'<`): literal.
- **Tables**: a row is `(?:\r?\n|\r)[ \t]*\|.+\|(?:(?!\|).)*`: a CR or LF, blanks, a pipe, and
  another pipe at least two characters later on the same line (`||` is no row, `|a|` is); the row
  runs to the end of the line, where `.` stops at U+2028 as well, but a next row needs a CR or LF,
  so a row ending at U+2028 ends the table. `table-body` takes the rows after the first (its
  lookbehind), so the first row is left to `table-head`, which then matches it with the line
  break before it. A table at the fragment's very start (no line break before it) is none.
- **`td`/`th`** (`\s*[^\s|][^|]*`) take the white space before a cell's text and everything up
  to the next pipe, line breaks included; a cell of blanks only is none.
- **Strings** (`"(?:\\.|[^"\\\r\n])*"|'…'`): an escape can't take a line terminator (U+2028
  included), but the body runs through U+2028; CR and LF end it. An escaped quote never closes it.
- **`pystring`** (`("""|''')[\s\S]+?\1`) needs at least one character between the triple quotes
  (`""""""` is none, `"""""""` is one) and runs across lines; `"""` inside `'''` is text.
- **`outline`** (`<[^>]+>`): a `<` with at least one character before the next `>` (`<>` none,
  `<<x>` one, starting at the first `<`).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                             | Caught by                                                            |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| a row's second pipe right after the first (`.+` backtracking: `\|\|` is no row) | `table-body[0]`, `table-head[0]`, random input (all three kinds)     |
| `comment`/`tag`'s line start may lie before `from` (lookbehind edge)            | `comment[0]`, `tag[0]`                                               |
| an escape may take U+2028 (escape rule)                                         | `string[0]`, random input (all three kinds), after adding pieces     |
| a string not ended by CR                                                        | `string[0]`, random input (all three kinds)                          |
| keywords matched ignoring case (case folding: no `i` flag)                      | `feature[0]`, `atrule[0]`, random input, real files                  |
| a table row ends at CR/LF only, not U+2028 (line-terminator rule for `.`)       | `table-body[0]`, `table-head[0]`, random input (all three kinds)     |
| a feature description's CRLF taken as CR, then an empty line                    | `feature[0]`, random input (all three kinds), real files             |
| feature `important` with `*` instead of `+`                                     | `feature[0] > important[0]`, random input, real files                |
| one memo for both quote kinds (long texts only)                                 | random input (all kinds), after adding long string-body pieces       |
| the string scans memoized per fragment instead of on the whole text             | growth tests (`\'"a" ` and `\"'a' ` repeated)                        |
| CR searched with `indexOf` instead of by lookup                                 | not caught (see Growth: shows only at ~1M characters)                |
| `outline` searches the next `>` again for every `<`                             | not caught: equivalent (a `<` with no `>` after it ends the search)  |
| `tableBody` resumes after a lone row at `head + 1` instead of `head`            | `table-body[0]`, random input (all three kinds), after adding pieces |

The `tableBody` plant (from the review) first survived too: after a lone row (a row whose next
line is no row), skipping the line break at its end misses a table that starts on the very next
line, so the first row of a table right after one empty line became a lookbehind and its second
row another `table-head`. Neither the fuzz texts nor the corpus had a one-row table, an empty
line, then a table of two or more rows; pieces such as `\n|a|\n\n|b|\n|c|` (with CR and CRLF)
catch it now.

The escape plant first survived: `\` followed by U+2028 inside a string never occurred in the
fuzz texts (the whitespace mutation rarely puts U+2028 right after a backslash). Pieces with `\`
before U+2028, U+2029, CR and in quotes catch it now. The shared-memo plant first survived as
well (no string body was longer than the 64 steps after which scans are memoized); long bodies of
each kind, closed and not, with the other kind's quotes in them, catch it.

## Growth

`check-language`'s growth search: 0 of 1006 inputs grow faster than 8x.

Before the final version it reported 12 inputs (line-per-construct units such as `\nFeature:`,
`\n  Then `, `\r| a | b |`). Two causes, both fixed:

- **Searches past the match.** A pattern that isn't greedy runs again on the fragment after each
  match, so a search that goes past the match (for a CR in a text without one, for the other
  quote kind) costs the rest of the text on every match: quadratic. Such searches use
  `nextOccurrence` now. `\nFeature:` at 1M characters: 733 ms before, 136 ms after (Prism 210 /
  100 ms in the same runs).
- **Line-end lookups per line** (`nextLineEnd` in the `^[ \t]*` loops) were slower than plain
  scans for short lines; since each fragment is scanned once up to its match, those loops scan
  directly (`lineEnd`), and `comment`/`tag` jump to `#`/`@` by lookup and check the blanks back to
  the line start.

Units probed by hand at 4k / 16k / 64k characters (ms, best of 3, ours / Prism):

| Unit                  | 4k         | 16k         | 64k           |
| --------------------- | ---------- | ----------- | ------------- |
| `\'"a" ` (one line)   | 4.8 / 8.0  | 4.1 / 68.8  | 34.9 / 1410.5 |
| `\"'a' ` (one line)   | 1.8 / 5.1  | 6.8 / 94.1  | 42.6 / 1135.3 |
| `<`                   | 0.0 / 34.9 | 0.2 / 234.3 | 0.7 / 3300.9  |
| `<a`                  | 0.0 / 7.5  | 0.1 / 126.1 | 0.6 / 2162.6  |
| `'''"""a`             | 0.2 / 0.1  | 1.0 / 0.5   | 4.0 / 2.4     |
| `"""a'''b`            | 0.3 / 0.2  | 1.3 / 0.7   | 4.6 / 2.8     |
| `'\'`                 | 0.7 / 0.3  | 2.1 / 2.2   | 30.3 / 15.8   |
| `\n\|a\|b\|` + U+2028 | 4.6 / 3.0  | 5.1 / 3.9   | 28.0 / 22.8   |
| `\n\|a\|`             | 0.8 / 1.5  | 4.0 / 1.7   | 17.0 / 11.4   |
| `\nFeature:a\n`       | 1.1 / 1.7  | 3.0 / 1.9   | 9.4 / 12.9    |
| `\n  Given 'a`        | 0.5 / 0.1  | 2.0 / 0.9   | 7.8 / 3.8     |
| `"\` (one line)       | 2.9 / 4.9  | 8.9 / 82.2  | 33.4 / 1515.7 |
| `'\` (one line)       | 2.1 / 5.5  | 8.9 / 88.0  | 41.3 / 1453.0 |
| `\n\|<\|`             | 1.5 / 3.1  | 2.0 / 35.8  | 12.5 / 589.0  |
| `\n\| <a \|`          | 0.2 / 1.5  | 0.9 / 20.9  | 9.2 / 322.5   |
| `Feature:x\n` + `a`×n | 0.2 / 12.6 | 0.1 / 197.9 | 0.3 / 3443.3  |

(`'\'`, with its closing quote, is linear in Prism; `'\` and `"\` without it are not: the
escape takes the next quote, so each string scans to the line's end and fails, and the fragment
after the quote starts with the next one.) The last five rows came from the review: Prism is
quadratic on them too, ours linear (the review also measured 256k and 1M). In `Feature:x\n` + `a`×n the cost is
in the feature's inside grammar: `keyword` (`[^:\r\n]+:`) scans the colon-less description line
from every position of it. They are growth cases as well (the description line as a test of its
own, since it is one feature and not a repeated unit).

Prism is quadratic on the first four (there are no rematches in this grammar: these are its
regexes scanning past their match again on every fragment): an unclosed `'` scans to the line's
end before the `"a"` after it matches, and the fragment after that string starts with the next
such `'`; a `<` with no `>` scans to the end for every `<`. Ours memoizes the string body scans per
quote kind on the whole text (`located`, mapped back to the fragment) and stops `outline` at the
first `<` that has no `>` after it. These four, plus `\nFeature:` and `"a" ` (the two
searches-past-the-match fixes), are `growth` cases in `test/parity/gherkin.test.ts`.

`\'"a" ` is linear but slow per character (35 ms at 64k, 840 ms at 1M): each new fragment's first
`'` runs 64 steps before `memoized` consults its memo, and the memo is a map with an entry per
character of the line. Prism takes 1.4 s at 64k there.

## Speed

From `check-language` (149 corpus files, 810,824 characters):
`warmMs {"ours":13.8,"prism":11.6}`, ratio 1.19; cold 40.5 ms against 22.1 ms. On inputs where
nothing matches (`\n|و ` repeated) Prism's native scans are faster per character (57 ms against
14 ms at 1M), both linear.

## For a reviewer

- `feature`'s and the tables' line breaks come from one helper (`breaks`) that keeps the next CR
  and the next LF and searches each again only once passed; every caller only moves forward.
- `rowEnd`'s argument that backtracking can't end a row anywhere else that matters (a next row
  must start at a CR or LF, which `.` never takes) is in its comment; the planted `||` bug and
  the U+2028 plant exercise it.
- Real code is thin: there are no RosettaCode solutions for Gherkin; the corpus is 138 GitHub
  files from 15 repositories (Behat, Cucumber-style specs; 3 with a `# language:` header), Prism's
  9 fixtures and 2 local files (`lsp-mode`'s `lsp.feature`, WebdriverIO's `login.feature`
  template). Non-English keywords are mostly exercised by the fuzz pieces only.
