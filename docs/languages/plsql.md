# PL/SQL

`src/languages/plsql.ts`, from `prism-plsql.js`: `Prism.languages.extend('sql', …)` replaces
`comment`, `keyword` and `operator`, and `insertBefore('plsql', 'operator', …)` adds `label`
(alias `symbol`). No other component changes it, no hook. Token types in Obsidian's order:
`comment` (greedy), `variable` (quoted greedy, plain), `string` (greedy), `identifier` (greedy,
inside: `punctuation`), `function`, `keyword`, `boolean`, `number`, `label`, `operator`,
`punctuation`.

## What is reused from SQL

- `variable`, `punctuation` and `identifier`'s inside grammar are SQL's grammar objects (Prism's
  copies are the same; the suite checks).
- SQL's quoted-text scan `quotedEnd` (memoized; doubled quotes, backslash escapes, giving back
  the last doubled quote when unclosed) is exported from `sql.ts` (the one change to that file:
  `function` → `export function`).
- `string`, `identifier`, `function`, `boolean` and `number` have the same regexes as SQL's but
  their own matchers here: SQL's try every position (and build a closure per position in
  `quoted`), which made PL/SQL 2.6x Prism (warm) on its corpus. Here the quoted texts jump from
  quote to quote (`nextOccurrence`, as they are greedy) and the word patterns from word start to
  word start. SQL itself is unchanged (a reviewer may want SQL to take these over).

## Prism quirks reproduced

- **Comments**: `/*` needs its `*/`; `--` runs to any line terminator (`\n`, `\r`, U+2028,
  U+2029). There is no `#` or `//` comment and no `(^|[^\\])` lookbehind any more (SQL's): `\--x`
  is a comment. An unclosed `/*` means no later `/*` closes either, so only `--` is looked for
  after it.
- **Keywords are tried in the regex's order, each needing a `\b` after it**: `ACCESSIBLE` is not
  `A` + rest, `LIKE2` is one keyword, `zones` none. Single letters `A` and `C` are keywords
  (`a := c;` has two). Folding is ASCII only (`i` without `u`): `liKe` (Kelvin sign) is no
  `LIKE`, `ſet` no `SET`.
- `function` (SQL's) wins over `keyword` (`MAX(`, `count (`), and `NULL` is a keyword, not a
  `boolean` (keyword comes first), while `TRUE`/`FALSE` are booleans.
- **Labels** `<<\s*\w+\s*>>`: `\s` and `\w` share no character, so nothing is given back; `<< >>`
  and `<<a b>>` are no labels (operators `<`, `<`, `>`, `>`), `<<<c>>` is `<` then the label.
  The label comes before `operator`, so `<<` and `>>` are otherwise two operators each.
- **Operators**: `:=`, `:`, `=>`, `^=`, `~=`, `!=` but `^`, `~`, `!` alone are nothing; `..`
  but `.` alone is punctuation; `||` but `|` alone nothing; `**`; `@` (when no variable).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                  | Caught by                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------- |
| label: empty name accepted (`<<\s*\w*`; backtracking)                | `label[0]`, random input (all three kinds)                  |
| quoted text: quote allowed at `from` (lookbehind starting before it) | `string[0]`, `identifier[0]`, random input, real files      |
| quoted text: `\` before the quote allowed (escape rule)              | `string[0]`, `identifier[0]`, random input (all kinds)      |
| line comment ends only at `\n` (line-terminator rule)                | `comment[0]`, random input (all kinds), real files          |
| Kelvin sign U+212A folds to `k` (case folding)                       | `keyword[0]`, random input (all kinds), after adding pieces |
| number: hex `0x` case-sensitive (`0X1F` read as `0` + `X1F`)         | `number[0]`, random input (all kinds), after adding pieces  |
| label: name `\w+` also takes `é` (`\w` is ASCII only)                | `label[0]`, random input (all kinds), after adding pieces   |
| comment memo: a remembered match one character too long              | random input (long: the memo is only used from 256 chars)   |

The Kelvin-sign plant first survived: no piece had a non-ASCII letter inside a keyword. Pieces
`liKe`, `LOCK`, `bulK`, `ſet`, `ıf`, `İN`, … were added.

## Growth

`check-language`'s growth search: 0 of 579 inputs grow faster than 8x. Rematch cascades probed by
hand (ms, best of 3, 16k → 64k characters):

| Unit              | Ours               | Prism                  |
| ----------------- | ------------------ | ---------------------- |
| `'/*`             | 1.2 → 6.2 (5.2x)   | 17.7 → 289 (16.3x)     |
| `/*'`             | 2.0 → 8.6 (4.2x)   | 19.2 → 282 (14.7x)     |
| `'/*` + newline   | 1.0 → 5.1 (5.3x)   | 16.1 → 257 (16.0x)     |
| `` `' ``          | 5.1 → 25.3 (5.0x)  | 41.1 → 554 (13.5x)     |
| `` `/* ``         | 1.7 → 14.8 (8.5x)  | 18.7 → 371 (19.8x)     |
| `` `a``b`>=''' `` | 263 → 4650 (17.7x) | 2303 → 149,366 (64.9x) |

The first five are in `test/parity/plsql.test.ts` (`growth`), where they pass at the helper's
larger sizes. The last is SQL's known cascade (AGENTS.md, "Known cases"), inherited unchanged:
quadratic in Prism's own algorithm (each greedy identifier/string swallows the next unit's
start and the rematch repeats), and quadratic here too, but about 30x faster than Prism at 64k
characters. It is not in the growth tests.

### Quadratic rematch cascades (as in Prism, not in the growth tests)

Found by a reviewer, not by the growth search (its pairs and triples of pieces don't build
these units). All are quadratic in Prism's algorithm: a greedy string, identifier or comment
swallows the next unit's opener, and the rematch that follows runs to the end of the text, once
per unit. Ours follows the same rematches (the engine walks every text node up to the rematch's
reach), so ours is quadratic too. Not linear, so they can't be in `growth`; recorded here.

Two block-comment openers and a quote (ms, best of 2; Prism and ours at the same sizes):

| Unit              | Ours 4k → 16k → 64k | Prism 4k → 16k → 64k |
| ----------------- | ------------------- | -------------------- |
| `/*/*'`           | 25.9 → 190 → 4057   | 10.7 → 150 → 2931    |
| `/*/*"`           | 11.4 → 174 → 5860   | 7.9 → 144 → 3733     |
| `` /*/*` ``       | 15.7 → 189 → 4560   | 11.7 → 140 → —       |
| `/*/*'` + newline | 7.7 → 133 → 2970    | 6.6 → 93 → —         |
| `/*/*a'`          | 7.6 → 164 → 3053    | 8.0 → 106 → —        |

Here ours was 2-2.4x Prism: each rematch asks the comment matcher again from the same
positions, three index lookups each (`/*`, `--`, `*/`). The comment matcher now remembers its
answer by position on a long text (`memo(text, "plsql-comment")`), which brought it to 1.2-1.6x
Prism; the rest is the engine's walk over the text nodes (`matchGrammar`), shared by every
language.

Mixed string and identifier quotes (ms, best of 2):

| Unit                | Ours 1k → 4k → 16k | Prism 1k → 4k → 16k |
| ------------------- | ------------------ | ------------------- |
| `` '"` ``           | 19.4 → 43.8 → 985  | 5.7 → 135 → 7499    |
| `` a'b"c` ``        | 3.9 → 18.9 → 399   | 4.6 → 55 → 2559     |
| ``"'`--`` + newline | 4.6 → 27.3 → 532   | 4.1 → 47.7 → 1921   |
| ``"'`/*``           | 5.1 → 25.0 → 486   | 24.9 → 5694 → —     |
| ``'"`/*``           | 1.3 → 28.1 → 439   | 26.5 → 5445 → —     |

Ours is quadratic and faster than Prism (which is quadratic to cubic on these: the `/*` ones
take Prism over 5 s at 4k characters). The time is in the engine's rematch walk, not in a
matcher.

## Speed

`check-language` (185 real files, 1.03 M characters):
`{"coldMs":{"ours":128,"prism":71},"warmMs":{"ours":46.2,"prism":39.9},"warmRatio":1.16}`
(with the comment memo; before it, on a less busy machine: warm 41.9 against 26.4, 1.59).

## For a reviewer

- Real PL/SQL on this machine: none outside the corpus. `test/corpus/plsql.txt` lists 22 SQL
  files from `/nix/store` (migrations, test schemas, tree-sitter indent tests); the PL/SQL itself
  comes from RosettaCode (42 solutions) and GitHub (117 files in `github.json`).
- `sql.ts` now exports `quotedEnd`; nothing else in it changed.
