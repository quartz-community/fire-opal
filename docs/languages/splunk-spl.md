# Splunk SPL

`src/languages/splunk-spl.ts`, from `prism-splunk-spl.js`. Obsidian's effective grammar is the
file's own: no component modifies it, it has no `inside` grammars, no lookbehinds and no hooks.
One greedy pattern (string); the rest run on the fragments between tokens.

## Prism quirks reproduced

- **comment** (`` `comment\("(?:\\.|[^\\"])*"\)` ``, no `i`): only the exact, lower-case macro
  `` `comment("…")` `` with nothing between `(` and `"`; the body ends at the first unescaped
  `"`, and if `` )` `` doesn't follow it, that opener is no comment (the regex can't give back to
  another `"`: every position the loop gives back to holds a backslash or a non-quote). A
  backslash escapes any character but a line terminator (`\n`, `\r`, U+2028, U+2029): before one,
  or at the end, the body stops without a quote. Bodies span lines.
- **string** (`"(?:\\.|[^\\"])*"`, greedy): the same body rules. An unclosed `"` is no token, and
  a `"` inside a comment is swallowed only where the string overlaps it (greedy rematch).
- **keyword, operator-word, boolean** (`\b(?:…)\b`, `i` without `u`): every word is `\w` only, so
  a match is a whole run of word characters that is one of the words in any ASCII case
  (`X11`, `SEARCH`, `By`, `T`). `ſearch` (U+017F), `İnput` (U+0130) and `Kv` (Kelvin sign)
  are none: without `u` only ASCII letters fold. `appendx`, `x12`, `band` are none. `f` and `t`
  alone are booleans, but property and function come first: `t=` is a property, `t(` a function;
  `by=` is an operator-word (before property), `eval=` a keyword.
- **function** (`\b\w+(?=\s*\()`) and **property** (`\b\w+(?=\s*=(?!=))`): the whole run
  before any whitespace (line breaks, U+00A0, U+2028) and the `(` or `=` (giving part of the run
  back leaves a word character where `\s*` or the `(`/`=` would have to be). `a==` is no property,
  `a = =` is one (only a `=` right after the first stops it). The run has to start at a `\b` in
  the fragment: `"x"a(` gives the function `a` (the string's end is the fragment's start).
- **date** (`\b\d{1,2}\/\d{1,2}\/\d{1,4}(?:(?::\d{1,2}){3})?\b`, alias `number`): each digit
  count must be the whole run of digits (`123/4/5` and `1/2/20201` are no dates; `11/2/2020` in
  `111/2/2020` is not found either: the `\b` is only before the first `1`). The time is all three
  `:dd` parts followed by a `\b`, or nothing: `1/2/2020:10:20` and `1/2/2020:10:20:30x` give the
  date `1/2/2020` (the `:` after the year is a `\b`), `1/2/3a` none.
- **number** (`\b\d+(?:\.\d+)?\b`): `1.5a` gives `1` (the fraction gives back, `1.` is at a `\b`),
  `1.` gives `1`, `.5` gives `5`, `3a` none.
- **operator**: `<=`, `>=`, `==` are one token; `!=` is `!` (nothing) then `=`.

## Planted bugs (recipe step 5)

Each planted alone in a copy of `splunk-spl.ts`, the parity suite run, the file restored from the
copy (`cp`).

| Bug                                                                   | Kind         | Result               |
| --------------------------------------------------------------------- | ------------ | -------------------- |
| string/comment body: a backslash escapes U+2028/U+2029                | line endings | caught (5 tests)     |
| word runs: a run starting at `from` taken as at a `\b`                | boundary     | caught (7)           |
| keywords: upper-case first letters not in the first-letter table      | case folding | caught (7)           |
| date: no fallback to the year when the time part fails                | backtracking | caught (5)           |
| number: no fallback to the integer when the fraction is before a `\w` | backtracking | caught (4)           |
| property: `(?!=)` dropped                                             | lookahead    | caught (5)           |
| date: time parts take 3 digits                                        | quantifier   | caught (4)           |
| date: year takes 5 digits                                             | quantifier   | caught (4)           |
| function/property: `\s*` before `(`/`=` only ASCII whitespace         | whitespace   | caught (5)           |
| function/property: run start not checked for a word before it         | boundary     | caught (2)           |
| function/property: walking back over spaces past `from`               | search start | equivalent           |
| string/comment body memo disabled                                     | growth       | caught (growth test) |

The `from` plant is equivalent: when the spaces before a `(` reach back past `from`, the run walk
starts below `from` and finds no run (`s === e`), as before.

## Growth

`scripts/growth.ts`: 0 of 604 inputs grow faster than 8x. Probed by hand (best of three, ms;
built package), mixing string and comment openers, unclosed ones and escapes:

| Unit                  | Prism 4k | Prism 16k | Prism 64k | Prism 256k | ours 4k | ours 16k | ours 64k | ours 256k |
| --------------------- | -------- | --------- | --------- | ---------- | ------- | -------- | -------- | --------- |
| `"\`                  | 5.6      | 91.2      | 1438.3    | 22287.8    | 4.2     | 4.1      | 17.5     | 62.8      |
| `"\"`                 | 0.3      | 1.8       | 7.9       | 40.4       | 0.4     | 1.6      | 6.2      | 33.3      |
| `` `comment("\" ``    | 0.6      | 1.4       | 1.5       | 7.0        | 0.9     | 1.8      | 2.9      | 7.3       |
| `` `comment("x")`" `` | 0.4      | 1.8       | 1.8       | 16.1       | 0.6     | 1.9      | 1.9      | 11.4      |
| ``"`comment("")`"``   | 0.1      | 0.5       | 4.1       | 14.9       | 0.2     | 0.6      | 2.5      | 12.6      |
| ``"" `comment("``     | 0.1      | 0.5       | 2.0       | 12.2       | 0.1     | 0.6      | 2.4      | 19.0      |
| `"\` + line feed      | 0.0      | 0.1       | 0.5       | 2.1        | 0.2     | 0.6      | 2.4      | 9.7       |

`"\` repeated is quadratic in Prism (each `"` escapes the next, so every `"` starts a string
whose body runs to the end of the text: 22 s at 256k characters), not a rematch cascade but the
string regex itself. Ours memoizes the body scan (`splunk-spl-string`; the comment has its own,
`splunk-spl-comment`) and is linear. No rematch cascade is quadratic in Prism here: a comment's
body always ends at the next `"`, and the next comment opener has one, so comment scans are short.
Also linear for both at 16k to 1M characters: `a(`, `a  (`, `  (`, `= =`, `a==`, `a=`,
`x"a("`, `1/2/2020:1:2:`, `` `comment("\"" a( ``. `growth()` cases in
`test/parity/splunk-spl.test.ts`: `"\` (Prism-quadratic), `"\"`, `` `comment("\" ``, `a(`,
`a = ` (the last four guard the memo and the back-walks of function and property).

## Speed

First measurement 1.7x Prism warm (function and property tried every run of word characters
and skipped the spaces after it). They now jump from `(` to `(` (`=` to `=`) and walk back over
the spaces and the run: the runs before successive `(`s are disjoint and in text order, so the
first `(` with a run that starts at `from` or later (at a `\b`) gives the leftmost match. The word
lists are a `Set` looked up for whole runs whose first letter starts a word. Final speed line
from `check-language`:

    {"language":"splunk-spl","files":76,"chars":219595,"coldMs":{"ours":36.9,"prism":18.6},"warmMs":{"ours":9.2,"prism":6.9},"warmRatio":1.34}

## Corpus

No Splunk SPL files on this machine (the only `.spl` files are Vim's binary spell files; no
`savedsearches.conf`) and no RosettaCode language: the corpus is the 67 GitHub files of
`test/corpus/github.json` and Prism's 9 fixtures (76 files, 220k characters).

## For a reviewer

- `atRuns` (keyword, operator-word, boolean, date, number) visits each maximal run of word
  characters from `from` on and skips one that started before `from` (no `\b` inside a run).
- `bodyEnd` is shared by comment and string with separate memos; a memo entry is the closing
  quote's position or -1 and doesn't depend on where the scan began.
