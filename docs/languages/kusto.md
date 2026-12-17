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

| Bug                                                              | Kind         | Result     |
| ---------------------------------------------------------------- | ------------ | ---------- |
| command: no back-off to a `\b` (only the greedy end checked)     | backtracking | caught     |
| string: `h` before a quote taken even when it lies before `from` | lookbehind   | caught     |
| ISO datetime: sign taken even when it lies before `from`         | lookbehind   | caught     |
| string: `\\.` accepts a line terminator after the backslash      | escape       | caught     |
| verb: `[a-z]` without `i` (lower case only)                      | case folding | caught     |
| string: U+2028/U+2029 end a `"…"` string                         | line breaks  | caught     |
| verbatim string: `\r` doesn't end `@'…'`                         | line breaks  | caught     |
| RFC datetime: letter zone without the `\b` before it             | boundary     | caught     |
| RFC datetime: `\d{1,2}` takes any number of digits               | quantifier   | caught     |
| RFC datetime: time without `:SS` tried before the one with it    | backtracking | caught     |
| number: hex prefix also takes upper-case `0X` (no `i` flag)      | case folding | caught     |
| string: one memo for both quote kinds                            | memo         | caught     |
| ISO datetime: `(?:\.\d+)?` takes a `.` with no digit after it    | optional     | caught     |
| keyword: lookahead `(?![\w-])` checks only `\w`                  | lookahead    | caught     |
| string: `[hH]?` prefix only lower-case `h`                       | case folding | caught     |
| operator: `=>` dropped                                           | alternative  | caught     |
| verb: `\s*` after `\|` only spaces and tabs                      | whitespace   | caught     |
| keyword: `matches\s+regex` / `nulls\s+…` take exactly one space  | quantifier   | caught     |
| ISO datetime: no trailing `Z` after a date without a time        | optional     | caught     |
| RFC datetime: `\s*` after the day's comma takes at most one      | quantifier   | caught     |
| verbatim string: bodies use the quoted strings' memos            | memo         | equivalent |

The `0X` plant first survived (no piece had an upper-case `0X`): `0X1F`, `0X` and `0X1f` were
added. The verbatim-memo plant is equivalent: a memo entry is only shared when a quoted scan and
a verbatim scan with the same quote visit the same position. A quoted body cannot pass the `"`
of an `@"` (that quote follows `@`, so it is never escaped), and a verbatim body holds no quote,
so the two scans can only meet when both start right after the same quote. That happens only
after the verbatim scan at the `@` failed to the end of the line (no closing quote), and then the
quoted scan from there fails too: the memo's answer, -1, is right for both. A targeted fuzz with
the plant (300,000 random strings of `@`, quotes, `\`, `//`, line breaks, ` ``` `, `h`; up to 16
pieces each) found no difference from the oracle.

## Growth

`scripts/growth.ts`: 0 of 687 inputs grow faster than 8x. Probed by hand at 4k/16k/64k
characters (best of three, ms): mixed greedy openers (`"'`, ` ```" `,
` ```' `, `"//`, `//"\n`, `h"`, `@"`, `@'"`, `"\```, `"\@"`, …), unclosed constructs, verbs,
commands, functions, datetimes: all linear for us. Prism is quadratic on two families: strings
whose quotes are all escaped (each quote's string scans to the end of the line and fails), and
strings around a comment opener (a rematch cascade: each string swallows the line comment that
starts inside it, and the earlier patterns are tried again on what follows).

| Unit    | Prism 4k | Prism 16k | Prism 64k | ours 4k | ours 16k | ours 64k |
| ------- | -------- | --------- | --------- | ------- | -------- | -------- |
| `"\`    | 4.6      | 77.1      |           | 3.9     | 13.0     | 52.2     |
| `'\`    | 4.6      | 80.8      |           | 3.2     | 13.2     | 53.6     |
| `"\'\`  | 4.5      | 73.2      |           | 3.7     | 14.6     | 62.3     |
| `\"'`   | 2.5      | 49.1      | 654.7     | 2.3     | 5.6      | 26.8     |
| `'"\`   | 2.2      | 42.3      | 581.9     | 1.4     | 7.8      | 23.2     |
| `"'\`   | 2.5      | 39.6      | 642.2     | 2.4     | 5.9      | 30.7     |
| `"//"`  | 2.9      | 15.0      | 228.7     | 3.7     | 3.0      | 8.1      |
| `'//'`  | 1.1      | 14.7      | 232.2     | 0.7     | 1.7      | 8.4      |
| `"//" ` | 1.0      | 12.7      | 187.8     | 1.4     | 2.5      | 13.6     |

(The last six rows were measured later, with Prism up to 64k; a reviewer found them after the
first probe.) Ours memoizes the string bodies (`kusto-dq`, `kusto-sq`, `kusto-at-dq`,
`kusto-at-sq`), so the cascade's retries don't rescan a body: linear for us on both families.
All nine are `growth()` cases in
`test/parity/kusto.test.ts`. The only greedy patterns are the comment and the string, so these
two families (escaped quotes, a string around `//`) are the cascades this grammar has.

## Speed

Within 2x of Prism warm after giving the word-start matchers (keyword, function, both datetimes)
a first-character table and the operator a switch (first measurement: 2.27x). Final speed line
from `check-language`:

    {"language":"kusto","files":162,"chars":1087749,"coldMs":{"ours":124.2,"prism":69.4},"warmMs":{"ours":62.4,"prism":31.6},"warmRatio":1.98}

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
