# Excel formula

`src/languages/excel-formula.ts`, from `prism-excel-formula.js` (Prism also knows it as `xlsx`
and `xls`). Obsidian's effective grammar is the file's own: no component modifies it, and it has
no hooks. Three greedy patterns (comment, string, reference); the rest run on the fragments
between tokens. `reference` and `range` have `inside` grammars of their own (no other language).

## Prism quirks reproduced

- **comment** (`(\bN\(\s*)"(?:[^"]|"")*"(?=\s*\))`, `i`, greedy, lookbehind): the string inside
  `N(…)`. The lookbehind's `N` (or `n`) needs a `\b` before it (`aN("x")` has none) and has to
  be at the search's start or later; `\s*` takes any whitespace, line breaks and U+00A0 too. The
  body's loop can only stop early before a `""`, where the closing `"` is followed by another `"`
  and the lookahead `\s*\)` fails: so a comment is the whole quoted text up to its first lone
  quote, followed by spaces and `)`, or nothing.
- **string** (`"(?:[^"]|"")*"(?!")`): a doubled quote continues, the first lone quote closes, no
  backslash escapes, bodies span lines. Without a lone quote up to the end, the loop's back-off
  never finds a match (each earlier stop is before a `""`): no string from that quote, and the
  search goes on at the next quote (`"a""b` gives the string `""`).
- **reference**: three ways, none of whose classes can give back usefully: a quoted sheet
  `'[^']*'!` (the quote's body spans lines; an unclosed `'` is no reference, and the search goes
  on right after it), else a path run `[^\s()[\]{}<>*?"';,$&]*` that ends at a `[file]` followed
  by `\w+!` (then every start in the run matches, so the match starts where the search does: in
  `a.b[c]d!` from 0 it is the whole text), else a word from the start on that ends at a `!` (no
  `\b` before it: from inside a word, the rest of the word). `!` is a path character, so the
  path run passes over `a!` and the `[file]` alternative is tried first (`a!b[c]d!` is one
  reference). The file class takes `;`, `,`, `$`, `&` and `!` but not `^`.
- **reference's inside**: `!$` and `[^[\]]+$` and `\[[^[\]]+\]$` end at their fragment's end;
  the sheet is the bracket-free run at the end (after the `!` has become an operator).
- **function-name** (`\b[A-Z]\w*(?=\()`, `i`): `\w*` can't give back to a `(`, so a whole word
  that starts with an ASCII letter right before a `(` (no spaces: `SUM (` is none; `1f(`, `_f(`
  none).
- **range** (`\$?\b(?:…)\b`, `i`): each part is a run of one class, so each alternative is one
  try; a final `\b` is needed (`A1:B2C`, `A:B1` are no ranges: the latter becomes cells/columns
  through other patterns). A `$` before is taken when it can be.
- **cell**: case-sensitive (no `i`): `A1` and `$a1`, `a$1` are cells, `a1` and `Ab1` aren't.
  ASCII-only case folding throughout (`i` without `u`: `K` U+212A, `ſ` and `İ` fold onto nothing).
- **number** (`(?:\b\d+(?:\.\d+)?|\B\.\d+)(?:e[+-]?\d+)?\b`, `i`): the regex backs off, fraction
  first: `1.5ex` gives `1` (the fraction and exponent tried and dropped), `1.5e` gives `1`,
  `2e5x` gives none, `.5a` none.

## Planted bugs (recipe step 5)

Each planted alone in a copy of `excel-formula.ts`, the parity suite run, the file restored from
the copy.

| Bug                                                                   | Kind            | Result     |
| --------------------------------------------------------------------- | --------------- | ---------- |
| number: no back-off without the fraction (`1.5e` gives none)          | backtracking    | caught     |
| comment: the lookbehind's `N` may be right before `from`              | lookbehind edge | caught     |
| string/comment body: a backslash escapes the next quote               | escape rule     | caught     |
| cell: `[A-Z]+` case-insensitive                                       | case folding    | caught     |
| quoted sheet doesn't span a line break                                | line terminator | caught     |
| reference classes take U+00A0 etc. (`\s` as ASCII only)               | character class | caught     |
| reference: a word ending at `!` tried before the `[file]` alternative | alternation     | caught     |
| path and file runs share one memo                                     | memo            | caught     |
| `wordBang` and `wordEnd` share one memo                               | memo            | equivalent |

The line-terminator plant first survived the matcher test (only the language-level whitespace
tests caught it): no piece had a quoted sheet spanning a line; `'a\nb'!`, `'\n'!`, `'\r\n'!`
were added. The path/file memo plant first survived entirely: memo entries are only recorded
after 64 steps, and no piece had a long path or file run with `^` or `;,$&`; long pieces
(`[a;a;…]b!`, `a^a^…[x]y!`, …) were added. The `wordBang`/`wordEnd` memo sharing is equivalent:
`wordBang` records word starts and path characters that aren't word characters, `wordEnd` records
positions inside a word after its 64th step; neither ever looks up a position of the other kind
(`wordEnd` only walks inside one word, and `wordBang` reaches a word only at its start, or at its
first step, which isn't looked up).

## Growth

`scripts/growth.ts` (in `check-language`) listed a dozen inputs between 8.6x and 14x at about
10 ms; measured again at 16k, 64k and 256k characters they are linear (16k → 256k: `"'`
5.8 → 26.6 ms, `")1f(` 19.6 → 93.8, `}*a` 19.4 → 137.6, `<>_f(N(1)` 6.4 → 182.5 ms; the ratio
per 4x stays between 1.2x and 8x, noise at these sizes on a busy machine). The final run listed
other inputs at 8.1x to 9.8x and 6 to 9 ms (`A1`, `ſ`, `aB1a`, `1`, `;,`, `")`, `sum(`, …);
measured again from 16k to 256k they grow 3.5x to 9.7x per 4x, and at 1M characters `aB1a`
(256k → 1M: 142 → 1063 ms), `;,` (122 → 857 ms) and `1` (152 → 648 ms) stay under 8x. A CPU
profile of `;,` at 1M spends most of its time in the garbage collector (a million tokens) and the
engine's node walk, not in a matcher; on one long word (`aB1a`) the memoized runs record an entry
per position (a Map of up to a million entries). Not quadratic, but not quite 4x either at 1M.

Prism is quadratic where ours is linear (16k characters): `.` repeated (Prism 637 ms, ours
8.4 ms; 120 ms at 256k), `!` (604 ms, ours 5.4 ms; 131 ms at 256k), `a!` (215 ms, ours 11 ms),
`A1:` (244 ms, ours 3.9 ms). The reference regex tries every start in a long run of path
characters and scans the run to its end from each; ours memoizes the run's end, the next word
ending at a `!`, the file run and word ends. These are `growth()` cases.

Prism's own rematch cascades, quadratic in ours too (best of three, ms):

| Unit    | Prism 4k | Prism 16k | ours 4k | ours 16k |
| ------- | -------- | --------- | ------- | -------- |
| `"'!`   | 131      | 4835      | 69      | 836      |
| `'!"`   | 89       | 4561      | 40      | 1009     |
| `!"'`   | 160      | 4628      | 76      | 1039     |
| `'"'!`  | 191      | 6380      | 99      | 1197     |
| `'!N("` | 245      | 16363     | 19      | 250      |
| `"'!x`  | 43       | 2062      | 21      | 371      |
| `a'!"`  | 42       | 2162      | 20      | 423      |

A quoted sheet name (`'…'!`, greedy) swallows the string token that ends inside it, the rematch
runs the string pattern from there and finds a string reaching into the next unit, which the
next sheet name swallows, and so on to the end of the text. A CPU profile of ours (`"'!` at 16k)
spends its time in the engine's node walk (`matchGrammar`, Prism's algorithm step for step) and
the garbage collector, not in a matcher scan: the matchers' scans are lookups (`nextOccurrence`
for quotes, memoized bodies). Prism is worse (about 35x for 4x the text against ours ~13x).
These are in `test/parity/excel-formula.test.ts` as token comparisons only (no timing).

Also probed, linear for both: `"`, `"""`, `"a`, `N("`, `N(""`, `'`, `'"`, `a[`, `[a]b`, `'a!`,
`"a!`, `[a!`, `N("'`, `x[y]z!"`, `N("x")"`, `"")`, `N("'!")`, `'["!`, `"[a]b!`, `[a]"b!`,
`N(""'!`.

## Speed

Final speed line from `check-language` (the corpus is Prism's 9 fixtures, 499 characters, so
these timings are tiny and noisy):

    {"language":"excel-formula","files":9,"chars":499,"coldMs":{"ours":2.5,"prism":2.3},"warmMs":{"ours":0.4,"prism":0.3},"warmRatio":1.41}

(1.53 and 1.79 in earlier runs. The last growth search found 0 of 593 inputs above 8x.)

## Corpus

No RosettaCode language and no GitHub files (formulas live inside spreadsheets). Nothing on this
machine either: searching `/nix/store`, `/usr/share` and `~/Repos` for text files with
`=SUM(`, `=VLOOKUP(`, `=IF(`, `=INDEX(`, `=COUNTIF(` found only JSON plugin listings, and there are
no `.fods` or formula collections. `test/corpus/excel-formula.txt` is therefore not added; the
corpus is Prism's 9 fixtures, and coverage rests on the pieces (whole formulas among them).

## For a reviewer

- `reference` walks path runs: at a start in a run it checks the run's end for `[file]\w+!`
  (any start in the run then matches at itself), then the first word from the start ending at a
  `!`, then jumps to the run's end. A `'` is tried as a quoted sheet and the search goes on at
  the next character.
- `comment` searches by `(`: the `N` right before it has to be at `from` or later.
