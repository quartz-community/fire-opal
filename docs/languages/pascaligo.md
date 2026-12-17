# PascaLIGO

`src/languages/pascaligo.ts`: prism-pascaligo.js as Obsidian has it (no other component
modifies it). Token types in Prism's order: `comment`, `string` (greedy), `class-name` (three
patterns), `keyword`, `boolean`, `builtin`, `function`, `number` (two), `operator`,
`punctuation`. The class names' inner grammar is the top level's own `comment`, `keyword`,
`builtin`, `operator` and `punctuation` patterns (the same objects, as in Prism).

## Prism's behaviour reproduced

- **Comments**: `(* … *)` is lazy and doesn't nest; it needs at least one character between
  opener and close, so `(*)` and `(**)` are no comment by themselves (they close at the next
  `*)`). `//` runs to the line terminator (U+2028/U+2029 too).
- **Strings** (greedy): `"…"`, `'…'` and `` `…` `` with backslash escapes that take any
  character, line breaks included; a string may span lines. A backslash as the last character
  leaves the string unclosed (no match). `^a` (a caret and one ASCII letter, either case: `/i`
  without `u`) is a string too; `^` alone is an operator.
- **Types** are built by Prism from a template to a fixed depth: a word with optional balanced
  parentheses after it, or parentheses alone, at most three levels deep
  (`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`). A fourth level fails the parentheses; after a
  word they are then simply left out (`f((((a))))` gives the class name `f`). Three positions:
  - after `type <name> is ` (any case, `\s+` each time; `isx` doesn't count);
  - before `\s+is\b` (any case): the type ends right before the whitespace, so a word followed
    by balanced parentheses and then `is` is one class name (`map(a, b) is`); parentheses that
    don't balance leave a `(` where the lookahead needs whitespace, so nothing matches there;
  - after `:` and optional whitespace (no `i` flag needed: only words and parentheses).
    Inside, the class name is tokenized with comments, keywords, builtins, operators and
    punctuation (`map(nat, string)` gives builtins).
- **Keywords, booleans, builtins**: whole words, case-insensitive (ASCII folding), not after `&`
  (`&begin` stays text, and `&` with octal digits is a number), with the lookbehind character
  at `from` or later.
- **Function**: a word followed by `\s*(`.
- **Numbers**: `%[01]+`, `&[0-7]+`, `$[a-f\d]+` anywhere (no `\b`), then decimals at a `\b`
  with an optional fraction (`1.` keeps `1`), exponent (`1e` keeps `1`) and the suffix `mtz` or
  `n` (any case; `1mt` keeps `1`).
- **Operators**: `and`, `mod`, `or` have no `i` flag (`AND` is text). `=/=` before `=`, `->`
  before `-`, `**` before `*`; `:` alone isn't an operator (it is punctuation), `.` neither
  (`..` is).
- **Punctuation** `(.` and `.)` come before `(` and `.`.

## Matchers

- `comment`: lookups (`nextOccurrence`): the first `(*` either has a `*)` three or more
  characters on, or no later opener has one. The leftmost of that and the first `//`.
- `string`: per quote kind, the first opener from `from` decides (a later opener before the
  failure point is an escaped quote, and the scan from it is the same); the body scan is
  memoized per quote kind (`pascaligo-string-<code>`). The first `^` before a letter is found by
  a memoized chain of lookups (`pascaligo-caret`), and the last answer is kept: it holds for
  every later start up to that answer. Without it, `^"` repeated (carets, none before a letter)
  walked up to 64 unrecorded carets per string search before reaching the memo: linear, but
  404 ms against Prism's 40 at 256k characters; now 80 ms.
- `class-name`: a deterministic parenthesis parser with the depth limit (no part of the regex
  can give back to end on a `)`, so its first way through is its only one). The `type … is`
  pattern jumps from word start to word start.
- Keywords, booleans, builtins: whole words compared in place with the list's words of the same
  first letter and length.

## Planted bugs

| Planted                                                       | Failed tests      |
| ------------------------------------------------------------- | ----------------- |
| backtracking: `(*)` closes itself (`[\s\S]+?` taken as `*?`)  | 5 of 23           |
| type template: parentheses four levels deep                   | 4 of 23           |
| lookahead: `\s+is` without its `\b` (`isx` counts)            | 5 of 23           |
| case folding: `mtz` suffix in lower case only                 | 4 of 23           |
| case folding: `^` before upper-case letters isn't a string    | 4 of 23           |
| lookbehind: keywords after `&`                                | 8 of 23           |
| escape: a backslash doesn't escape a line feed                | 4 of 23           |
| escape / line terminator: a backslash doesn't escape U+2028   | 1 of 23           |
| escape: a trailing backslash read as a character              | none (equivalent) |
| case folding: operator words `and`/`mod`/`or` with the i flag | 5 of 25           |

The operator-word plant first survived: the pieces had no word starting in lower case and going
on in upper case, so the first-letter check hid it; `aND`, `oR`, `mOD` and `x aNd y` catch it.
The trailing-backslash one is equivalent: the scan then reaches the end of the text one step later and fails
all the same.

## Growth

`scripts/growth.ts`: 0 of 569 inputs over 8x. By hand (ms, best of three; ours from `dist`):

| Repeated | 16k: ours / Prism | 64k: ours / Prism | 1M: ours |
| -------- | ----------------- | ----------------- | -------- |
| `"(*`    | 2.7 / 74.9        | 23.4 / 575.0      | 421      |
| `(*"`    | 2.8 / 43.7        | 15.3 / 687.9      | 371      |
| `(*(*`   | 3.9 / 30.8        | 13.9 / 498.3      | 682      |

Prism is quadratic on every `(*` without a `*)`: its lazy `[\s\S]+?` runs to the end of the
text from each opener (and again on each fragment the strings leave). Ours finds the first
close once, by lookup. These three are in `test/parity/pascaligo.test.ts` (`growth`).

Also probed (linear in both, up to 1M characters for ours): unclosed strings of each kind with
backslashes (`"\`, `` `"\ ``; Prism is quadratic on `"\`, `'"\` and `'\"`, 107 to 319 ms at
16k against ours under 7), carets (`^`, `^1`, and `^"`, `"^`, `^'` at about 2x Prism after the
fix above), unbalanced and deep parentheses after `:` and
before `is` (`:(a`, `:((a)`, `(((a)`, `type t is (`), `f(`, `a is `, and openers of different
kinds mixed (`` '(*` ``, `"(*)`, `(*"//`).

## Speed

`scripts/check-language.ts`: 80 files, 348,020 characters, warm 24.9 ms ours against 17.0 ms
Prism (ratio 1.46; runs on this busy machine gave 1.46 to 1.82), cold 86.8 ms against 36.2 ms. Within 2x, but
closer to the limit than most languages: the word patterns (`keyword`, `boolean`, `builtin`,
`function`, the `class-name` before `is`) each walk every word of every fragment, where V8's
regex engine is quick.

## Corpus

No PascaLIGO files on this machine and no RosettaCode solutions: the corpus is the 71 GitHub
files in `test/corpus/github.json` and Prism's 9 fixtures (80 in all).
