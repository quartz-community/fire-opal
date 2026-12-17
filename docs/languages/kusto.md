# Kusto (KQL)

`src/languages/kusto.ts`, from `prism-kusto.js`. Obsidian's effective grammar is the file's own:
no component modifies it, it has no `inside` grammars and no hooks. Two greedy patterns (comment,
string); the rest run on the fragments between tokens.

## Prism quirks reproduced

- **Strings**: `[hH]?` takes an `h` right before any quote or `@` (`ah'x'` gives `a` and the
  string `h'x'`; `h@'x'` is one string). Three backticks close at the first three after them
  and can span lines; an unclosed ` ``` ` falls through to nothing (backticks have no other
  token). `"…"` and `'…'` stop at `\r` and `\n` only: U+2028/U+2029 are allowed as plain
  characters, but not after a backslash (`\\.`). Verbatim `@"…"` has no escapes and also only
  stops at `\r`/`\n`.
- **verb** (`(\|\s*)[a-z][\w-]*`, `i`): case-insensitive, ASCII only (no `u` flag); the `|` must
  be in the same fragment, so a comment or string between `|` and the name prevents it.
- **command** (`\.[a-z][a-z\d-]*\b`): lower case only; the loop gives back characters until a
  `\b` holds: `.a-B` matches `.a-` (the boundary between `-` and `B`), `.ab-` matches `.ab`,
  `.aB` doesn't match.
- **keyword**: the alternatives are tried in the regex's order with `(?![\w-])` after them
  (`has_any` isn't a keyword; `hasperfix` is, a typo in Prism's grammar for `hasprefix`, which
  isn't). `matches\s+regex` and `nulls\s+(?:first|last)` take any whitespace, line breaks too.
- **function**: `\b[a-z_]\w*` must start with a lower-case letter or `_`; `\s*` before the `(`
  crosses lines.
- **datetime** (RFC 822): the zone's `\s*` can't usefully give back (a zone can't start with a
  space), so only the longest is tried; a letter zone right after the time has no `\b` before it
  (`10:00Z` takes no `Z`, `10:00+0100` takes the offset). With `:SS` tried first and then
  without, `10:00:30-0100x` falls back to the match without the offset (`\b` after `:30`).
- **datetime** (ISO 8601): a sign before the date is part of the token; there is no `\b` at the
  end (`10:30:1` gives `10:30`).
- **number**: a digit at a word start always matches something (everything after `\d+` is
  optional, no `\b` at the end: `123abc` gives `123`); `0x1dms` is hex `0x1d` with the unit `ms`;
  `5mins` takes no unit; `µ` (U+00B5) works in `µs`. `+inf`/`-inf` include the sign.
- **operator**: `.` alone is punctuation, `..` an operator.

## Planted bugs (recipe step 5)

Each planted alone in a copy, the parity suite run (`-t "Obsidian|Prism regex"`), the file
restored from the copy. All caught:

| Bug                                                              | Kind         | Result |
| ---------------------------------------------------------------- | ------------ | ------ |
| command: no back-off to a `\b` (only the greedy end checked)     | backtracking | caught |
| string: `h` before a quote taken even when it lies before `from` | lookbehind   | caught |
| ISO datetime: sign taken even when it lies before `from`         | lookbehind   | caught |
| string: `\\.` accepts a line terminator after the backslash      | escape       | caught |
| verb: `[a-z]` without `i` (lower case only)                      | case folding | caught |
| string: U+2028/U+2029 end a `"…"` string                         | line breaks  | caught |
| verbatim string: `\r` doesn't end `@'…'`                         | line breaks  | caught |
| RFC datetime: letter zone without the `\b` before it             | boundary     | caught |
| RFC datetime: `\d{1,2}` takes any number of digits               | quantifier   | caught |
| RFC datetime: time without `:SS` tried before the one with it    | backtracking | caught |

## Growth

`scripts/growth.ts`: 0 of 684 inputs grow faster than 8x. Probed by hand at 4k/16k/64k
characters (best of three, ms; Prism only up to 16k): mixed greedy openers (`"'`, ` ```" `,
` ```' `, `"//`, `//"\n`, `h"`, `@"`, `@'"`, `"\```, `"\@"`, …), unclosed constructs, verbs,
commands, functions, datetimes: all linear for us; Prism is quadratic only on strings whose quotes
are all escaped (each quote's string scans to the end of the line and fails):

| Unit   | Prism 4k | Prism 16k | ours 4k | ours 16k | ours 64k |
| ------ | -------- | --------- | ------- | -------- | -------- |
| `"\`   | 4.6      | 77.1      | 3.9     | 13.0     | 52.2     |
| `'\`   | 4.6      | 80.8      | 3.2     | 13.2     | 53.6     |
| `"\'\` | 4.5      | 73.2      | 3.7     | 14.6     | 62.3     |

Ours memoizes the string bodies (`kusto-dq`, `kusto-sq`, `kusto-at-dq`, `kusto-at-sq`): these
three are `growth()` cases in `test/parity/kusto.test.ts`. No rematch cascade found in the hand probes (the only greedy patterns are the comment and
the string; every mixed unit above is linear in Prism too).

## Speed

Within 2x of Prism warm after giving the word-start matchers (keyword, function, both datetimes)
a first-character table and the operator a switch (first measurement: 2.27x). Final speed line
from `check-language`:

    {"language":"kusto","files":162,"chars":1087749,"coldMs":{"ours":162.5,"prism":71.5},"warmMs":{"ours":68.1,"prism":36.8},"warmRatio":1.85}

The remaining cost is
spread over keyword, function, the datetimes and number, each a pass over the words of every
fragment, as Prism's regexes are.

## Corpus

No Kusto files on this machine (`.kql`, `.csl`, `.kusto` under `/nix/store`, `/usr/share`, `~`)
and no RosettaCode solutions: the corpus is the 150 GitHub files of `test/corpus/github.json` and
Prism's 12 fixtures. Some of the GitHub `.csl` files (citation-style-language, aosabook) are CSL
XML, not Kusto: harmless as parity input, but they add no Kusto coverage.

## For a reviewer

- `KEYWORDS` expands the regex's optional parts in the order the regex tries them; with the
  `(?![\w-])` lookahead after every alternative the order matters only between a word and its
  extensions, and those are listed longest-first as the regex tries them.
- `zoneEnd` only tries the longest `\s*` (see above): a shorter one leaves a whitespace
  character where `[A-Z]`, `[ECMT]`, `G`, `U` or `[+-]` must be.
