# reStructuredText

`src/languages/rest.ts`, from `prism-rest.js` (Prism id `rest`; no other component changes it,
and it has no hooks). Token types in Obsidian's order: `table` (grid, simple), `substitution-def`,
`link-target` (footnote/citation, hyperlink), `directive`, `comment`, `title` (overlined,
underlined), `hr`, `field`, `command-line-option`, `literal-block`, `quoted-literal-block`,
`list-bullet`, `doctest-block`, `inline`, `link` (footnote reference, reference), `punctuation`.

**No pattern is greedy**, so there are no rematches: every pattern runs on the text between the
tokens of the patterns before it, and `^`/`$` see that text's edges as line edges. Every inside
grammar is its own object (nothing is shared with another language or another pattern).

## Prism quirks reproduced

Each regex was read for where backtracking changes the result; most of them turn out
deterministic once read that way, which is what the matchers implement (comments at each one).

- **Line breaks**: `(?:\r?\n|\r)` is CR LF, LF or CR; U+2028/U+2029 end a `.+` but are no line
  break, so a grid-table row, a simple-table line, a comment line or a literal-block line that
  ends with one ends the construct. `^` and `$` with `m` hold at U+2028/U+2029 (and between the
  CR and LF of a CR LF). `(?:\r?\n|\r){2}` consumed before a title, an `hr` or a literal block is
  any run of 2 to 4 CR/LF characters that splits into exactly two breaks (`\r\n` alone is two:
  CR, then LF); as a lookahead it is any two CR/LF characters.
- **Grid tables**: the first border must be followed by a line break; rows are `[+|]…[+|]` with
  the table's indentation exactly, ending with CR or LF. A border line is a row too, so the rows
  are taken to the end and given back: the table ends at the _last_ border-starting line of its
  rows, and that closing border is only a prefix of its line (`+--+--x` closes at `+--+`: the
  loop gives back its last unit when no `+` follows). The inner `punctuation` has the same
  give-back.
- **Simple tables**: a border line `=+ [ =]*=` has to end at its last `=` right before CR/LF;
  every non-empty line with the indentation follows, and the table ends at the last later line
  (not the first one after the header) that is a border followed by two CR/LF characters or by
  white space up to a line terminator or the end.
- **Substitution definitions**: the closing `|` is the first one (it can't follow white space),
  and `[^:]+::` runs over lines to the first `:`, which has to be `::`. Its inner `directive` has
  a ` ` lookbehind and `(?! )`.
- **Hyperlink targets**: ``_`name`:`` first, else characters over lines and backslash escapes
  (not before a line terminator: that ends it) to the first unescaped `:`.
- **Comments**: after `..`, the rest of the line (with a space) and every following non-empty
  line (lines end at their terminator, where `$` holds); with no following line, the line alone;
  with no space, only following lines (`..\n x`).
- **Titles**: the overlined one needs the third line to be exactly the overline (`$` after it);
  the underlined one has no `m`: it starts at the fragment's start or after two line breaks, and
  its underline (2+ of one punctuation character) must be followed by CR, LF or the fragment's end.
- **`command-line-option`** (`im`): every unit takes all it can, an argument has to be taken when
  there is one, and the lookahead (`  ` then a non-space, optionally after a line break) only
  holds after the whole `, `-separated list: the list or nothing. `<…>` arguments run over lines.
- **`list-bullet`** (`im`): a letter alone is tried before a run of roman numerals, digits are all
  taken; ASCII-only case folding (`[a-z]`, `[ivxdclm]`).
- **`inline`**: the lookbehind is `^` (line start, `m`) or one of `\s - : / ' " < ( [ {`. A role
  prefix takes the first `:` (over lines) and the first backtick on the line after it; a role
  suffix's lazy `` `.*? `` stops at each backtick on the line, the first `` `: `` followed by a
  non-`:` closes. The quoted forms (`**`, `*`, ` `` `, `` ` ``, `|`, the double ones tried before
  the single) stop their units at the first opener or line end (`z`) and close either on the
  non-space at `z` followed by the opener, or on the non-space before `z`. Inside, `bold`,
  `italic`, `inline-literal`, `interpreted-text` and `substitution` match only whole tokens on one
  line (`(^X).+(?=X$)` without `m`).
- **`link`**: a reference name's parts (`[_.:+]` separated) take all they can, so only the name's
  end can be followed by `_`/`__`; `\b` before it reads the character before the fragment's
  start. The inner punctuation `^_?`|`$|`?_?_$` is the leftmost suffix of the forms `` ` `,
` `__ ``, `` `_ ``, `__`, `_`.
- **`punctuation`**: `|` before a space or line end, `--`/`---`/`—`/`..`/`__` before a space,
  `..` at a line end.

## Implementation notes

- Patterns that start after a line's indentation (tables, explicit markup, fields, options,
  bullets, doctests, line marks, overlined titles) visit only the lines whose first character
  after the blanks they can start with: a per-text table (line starts and that character, kept
  with the text index in a `WeakMap`) gives each pattern its candidate lines once; a fragment's
  start that isn't a line start of the whole text is tried on its own.
- Long scans across lines (`[^:]+`, `[^|]*`, `[^\]]+`, `[^`]+`, `<[^<>]+>`) are lookups of the
next character (`nextOccurrence`).
- The role suffix's search for `` `: `` + non-`:` is memoized on the whole text (`located`): each
  interpreted text leaves a new fragment, and every backtick's search crossed the rest of the line.
- A failed hyperlink-target scan stops every later start before its stop point in the same search
  (they are positions that scan passed), and a failed reference name skips its own parts.

## Planted bugs (recipe step 5)

Each was planted alone in a copy and the suite run; all were caught, the file restored by `cp`.

| Bug                                                                     | Caught by                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| final grid border doesn't give back its last unit (backtracking)        | `table[0]`, `table[0] > punctuation[0]`, random-input tokens |
| `inline`'s lookbehind character allowed before `from` (lookbehind edge) | `inline[0]`                                                  |
| hyperlink target's `\\.` accepts a backslash before a line terminator   | `link-target[1]`, random-input tokens                        |
| `[a-z]` without `i` (case folding)                                      | `command-line-option[0]`, `list-bullet[0]`, `link[1]`        |
| comment lines ending at U+2028 continue (line terminator)               | `comment[0]`, random-input tokens                            |
| `(?:\r?\n\|\r){2}` not accepting `\r\n` as two breaks                   | `title[1]`, `hr[0]`, `literal-block[0]`, `quoted-literal…`   |
| simple table's `\s*$` only at LF (not CR, U+2028, end)                  | `table[1]`, random-input tokens                              |
| grid row accepts `\|\|` (empty `.+`: `le < k + w + 2`)                  | `table[0]`, random-input tokens                              |
| substitution-def's closing `\|` allowed after white space               | `substitution-def[0]`, random-input tokens                   |
| option argument `<[^<>]+>` searching only for `>` (`-a <b<c>`)          | `command-line-option[0]`, random-input tokens                |

A review planted 20 more; the three rows above survived it at first (no piece had a two-character
row `||`, a space before a substitution's closing `|` followed by `::`, or a `<` inside an
argument) and are caught since the pieces `+--+\n||\n+--+`, `.. |x | y::` and `-a <b<c>  x` were
added. Three plants that survive are equivalent:

- `roleSuffixedEnd`'s `b + 2 >= text.length` as `>`: at `b + 2 === text.length` the colon search
  from `b + 3` finds nothing, so it fails anyway.
- the hyperlink target's `dead = k + 1`: it skips a start `x === k` too, but a start at the scan's
  stop point (the end, a `:`, or a backslash before a line terminator or the end) never matches.
- `afterTwoBreaks` without `from` in `Math.max(from, a, r - 4)`: `a` is the next CR/LF at `k`
  or later, and `k` starts at `from`.

## Growth

`scripts/growth.ts` found no input over 8x (0 of 610). Probed by hand (repeated units at 4k, 16k
and 64k characters, ours vs Prism, ms):

| Unit        | Ours (4k / 16k / 64k) | Prism (4k / 16k / 64k) | Note                                |
| ----------- | --------------------- | ---------------------- | ----------------------------------- |
| ``␠`::``    | 24.7 / 401.6 / 9094   | 1.7 / 30.8 / 292.5     | before the role-suffix memo (cubic) |
| ``␠`::``    | 5.3 / 13.8 / 59.5     | 1.8 / 16.4 / 269.4     | after it: linear                    |
| `a.a`       | 0.1 / 0.5 / 0.6       | 5.2 / 89.1 / 1528      | Prism quadratic, ours linear        |
| `.. _a\n`   | 0.5 / 1.9 / 1.9       | 5.3 / 72.2 / 1271      | Prism quadratic, ours linear        |
| ``␠`a``     | 0.4 / 1.0 / 4.4       | 1.6 / 19.0 / 316.9     | Prism quadratic, ours linear        |
| ` ␠`a`␠ ``  | 0.9 / 2.1 / 4.8       | 1.3 / 9.9 / 153.0      | Prism quadratic, ours linear        |
| ``:a:`b``   | 0.3 / 1.2 / 5.1       | 0.8 / 11.5 / 175.3     | Prism quadratic, ours linear        |
| `` `a`_␠ `` | 0.7 / 1.9 / 11.6      | 0.9 / 11.9 / 182.1     | Prism quadratic, ours linear        |

These are in `test/parity/rest.test.ts` (`growth`). Every other unit probed (unclosed tables,
titles, literal blocks, options with `<`, substitution definitions without `::`, CR/LF runs,
U+2028 lines) is linear in both.

One known superlinear shape is not a repeated unit and is Prism's too: simple-table headers each
indented one space more than the previous (`= =`, ` = =`, `  = =`, …). Each header's lines run to
the end (they all start with its indentation) and none closes it (a closing border needs exactly
its indentation), so every header scans the rest: about O(n^1.5) in characters. Measured (lines,
characters: ours / Prism, ms): 200, 20.7k: 12.2 / 4.9; 400, 81.4k: 66.2 / 24.4; 800, 322.8k:
518.5 / 166.7. Ours grows like Prism's but is about 3x slower on it (each line's end and
indentation are compared character by character); left as is, as it needs a deliberately built
staircase of headers.

## Speed

`check-language`: `{"language":"rest","files":203,"chars":1648251,"coldMs":{"ours":120.5,"prism":67.9},"warmMs":{"ours":67.2,"prism":56.7},"warmRatio":1.19}`.
Before the per-line candidate table it was 2.08x warm.

Some synthetic repeated units are linear but a constant factor slower than Prism (256k
characters, ours / Prism, ms): `\na` 89 / 4, `- a\n` 152 / 34, `|\n` 128 / 53, `::\n\n` 135 /
76 (measured by a review; not profiled). Left as is: the speed gate on the real corpus passes.

## For a reviewer

- `linesByIndex` is a `WeakMap` keyed by the text index object (`indexOf(root)`), so the line
  table lives exactly as long as the tokenize's cache; nothing in `src/core` changed.
- The corpus has no RosettaCode solutions for reST; 139 GitHub files plus 49 local `.rst` files
  (CMake, scikit-learn, Inkscape, GNU parallel, Python, NumPy, pip, Nim, Wayland, Ghostty, …) and
  Prism's fixtures.
