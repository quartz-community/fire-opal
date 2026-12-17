# lilypond

`src/languages/lilypond.ts`: prism-lilypond.js as Obsidian loads it (id `lilypond`, alias `ly`).
No other component modifies it, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts lilypond 5`) is prismjs 1.30.0's file. It requires Scheme: the
`embedded-scheme` token's `scheme` part is tokenized with `{ embedded-lilypond, rest: scheme }`,
and `embedded-lilypond` (`#{ … #}`) has LilyPond again inside (the grammar refers to itself, as
in Prism). Scheme's grammar object (`src/languages/scheme.ts`) is reused through `rest`, and its
`string` matcher for LilyPond's `string` (the same regex, `"(?:[^"\\]|\\.)*"`, greedy). No shared
file changed apart from `registry.ts` (generated); `scheme.ts` is unchanged (it already exported
`scheme` and `schemeMatchers`).

Greedy: `embedded-scheme`, `string`, and `embedded-lilypond` inside Scheme.

## Prism quirks reproduced

- `comment` `%(?:(?!\{).*|\{[\s\S]*?%\})`: `%` not followed by `{` runs to the line's end (any
  line terminator); `%{` to the first `%}` after it (`%{%}` is a whole comment). An unclosed `%{`
  is no match at that `%`, and the search goes on (a later `%` may start a line comment).
- `embedded-scheme` (greedy, `m` flag, lookbehind `(^|[=\s])`): the `#` must be at a line start or
  after `=` or whitespace (U+00A0, U+2028 etc. included); the lookbehind character has to be at
  `from` or later, `^` holds after any line terminator. After the `#`:
  - `"(?:[^"\\]|\\.)*"` first; a failed string (unclosed, or a `\` before a line terminator or at
    the end) leaves `#"` (the second alternative's `[^\s()]` takes the quote).
  - Otherwise `[^\s()"]*(?:[^\s()]|<expr>)`: a run of anything but whitespace, parentheses and
    `"`; a `"` right after it is taken (`#a"`); a `(` after it starts a Scheme expression, and if
    that fails the run gives its last character back to `[^\s()]`: the same end. An empty run
    with no closing expression is no match (`#)`, `# `, `#(` unclosed).
  - The expression is Prism's template `\((?:[^();"#\\]|\\[\s\S]|;.*(?!.)|"…"|#(?:\{…#\}|[^{])|<expr>)*\)`
    substituted into itself five times: parentheses nest **32** levels deep, and a 33rd level
    fails the whole expression (checked against the regex: 32 nested pairs match, 33 don't). Every
    unit is decided by its first character and has one way to match, and none starts with `)`,
    so the scan is forced: `;` runs to the line's end, `\` takes any next character (a line
    break too), `#` takes any next character but `{` (`#(`, `#)`, `#"`, `#;` are one unit), and
    `#{` runs to the first `#}` (unclosed: the expression fails). An inner failure fails every
    level around it.
- `scheme` `^(#)[\s\S]+$`: everything after the leading `#`; `punctuation` `#` takes the `#`.
- `embedded-lilypond` `#\{[\s\S]*?#\}` (greedy) inside Scheme, with `punctuation` `^#\{|#\}$`
  and the rest as LilyPond (`language-lilypond`).
- `class-name` `(\\new\s+)[\w-]+`: case-sensitive, no `\b` after `\new` (so `\newStaff` has none).
- `keyword` `\\[a-z][-\w]*` with `i` but no `u`: ASCII letters only (`\é` is none, and neither
  is `\K` with U+212A KELVIN SIGN or `\ſ`, which fold to `k`/`s` only with `u`).
- `operator` `[=|]|<<|>>`.
- `punctuation`: `(^|[a-z\d])` (lower case only, no `i` flag; `^` is the fragment's start) before
  an articulation `'+|,+|[_^]?-[_^]?(?:[-+^!>._]|(?=\d))|[_^]\.?|[.!]`, tried before the other
  alternatives at each start, then `[{}()[\]<>^~]`, `\\[()[\]<>\\!]`, `--`, `__`. After the dash,
  a `[_^]` that leaves neither a class character nor a digit next is given back to the class
  (which holds `_` and `^`): `-^x` is `-^`. `C'` has no articulation (upper case).
- `number` `\b\d+(?:\/\d+)?\b`: `1/2b` backs off to `1` (the boundary before `/`), `4a` is none.

## Linearity

- The expression scan (`levelScan`) is iterative (deep nesting costs no stack) and memoized at
  every unit start on the whole text (`lilypond-expr`; the pattern is greedy, so it always gets
  the whole text): the result is the end of the enclosing level and the deepest nesting after
  that point, packed in one number, so the 32-level limit is checked from the memo for any
  depth the scan started at. A failure is recorded for every unit start of every open level.
- Strings inside expressions use a memoized scan (`lilypond-string`); LilyPond's `string` uses
  Scheme's matcher (memo `scheme-string`).
- The `[^\s()"]*` run after a `#` keeps only the last run scanned (text, start, end): a
  per-position memo made a map entry per character of a long run (`#1` repeated to 1M
  characters: 993 ms, mostly in `memoized`; with the last run kept: 114 ms). The cached text is
  compared by `===` (pointer-equal for the greedy pattern's whole text) and holds a reference to
  the last text until the next call.
- `%`, `#`, `\`, `\new`, `%}`, `#{` and `#}` are found with `nextOccurrence`.

## Planted bugs

Each bug was planted alone in a copy of `lilypond.ts` (`cp` from a saved copy, restored with `cp`
and checked with `cmp`), and `test/parity/lilypond.test.ts` run:

| Bug                                                                                 | Caught by                                               |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------- |
| run not given back after a failed expression (`#ab(` unclosed: no match; backtrack) | `embedded-scheme[0]`, random tokens (all kinds)         |
| lookbehind `=`/space before `from` accepted (lookbehind edge)                       | `embedded-scheme[0]`                                    |
| `\` before a line terminator taken as an escape in strings (escape rule)            | `embedded-scheme[0]`, random tokens (all kinds)         |
| keyword `[a-z]` lower case only (`i` flag case folding)                             | `keyword[0]`, random tokens (all kinds), real files     |
| punctuation lookbehind takes upper case (no `i` flag)                               | `punctuation[0]`, random tokens (all kinds), real files |
| 33 nesting levels instead of 32                                                     | random tokens (plain, other whitespace, long)           |
| `-` + `[_^]` not given back to the class (`-^x`; backtracking)                      | `punctuation[0]`, random tokens (all kinds)             |
| number: `1/2b` not backing off to `1` (backtracking)                                | `number[0]`, random tokens (all kinds)                  |
| `;` in an expression ending only at `\n` (line terminators)                         | random tokens with other whitespace, long random tokens |
| memo: a unit start recording only the depth after it                                | long random tokens                                      |
| last-run cache keyed by length instead of the text                                  | `embedded-scheme[0]`, random tokens                     |
| keyword `[a-z]` taking U+212A KELVIN SIGN and U+017F LONG S (`u`-flag folding)      | `keyword[0]`, random tokens (all kinds)                 |

The Kelvin/long-s plant came from a review: it survived until the pieces `\Key`, `\K`, `\ſ`
and `\ſet` (Kelvin sign and long s after a backslash) were added; the code was already
ASCII-only.

A first attempt at the dash bug (no give-back when a digit doesn't follow) was equivalent: the
fall-through to the class gives the same end. Replaced by the one above.

## Growth

The growth search (`check-language`) reported nothing in the final run (0 of 578 inputs). A
review run flagged `"s"#"` repeated as REVIEW (ours 9.2x for 4x the text, 6 ms at 16k
characters); the reviewer measured it from `dist/` (CPU time, best of 5): 4.5 ms at 64k, 38.4 ms
at 256k, 160.6 ms at 1M, about 4x per 4x, so linear (Prism: 39.6, 107.2, 224.1 ms). An
earlier run flagged a dozen units at 5 to 7 ms (16k characters): measured again from `dist/` at
16k to 1M characters, all of them grow ~4x per 4x (some 5x to 7x at 256k → 1M, from map growth
and GC); `#1` repeated was the run memo described above, fixed.

Probed by hand (units mixing string, comment and `#` openers, unclosed expressions, `#{`, `%{`,
escaped quotes), tokens compared with Prism's at 4k and 16k: all identical. Prism is quadratic on
unclosed expressions (its regex scans them to the end from every `#(`) and on escaped quotes;
ours is linear. Times in ms (ours from `dist/`, best of three; Prism once; a machine with other
jobs running):

| Unit      | Prism 4k / 16k / 64k  | Ours 4k / 16k / 64k |
| --------- | --------------------- | ------------------- |
| ` #(a`    | 10.5 / 168.6 / 2193.4 | 1.2 / 3.4 / 8.4     |
| ` #("`    | 13.3 / 101.2 / 1877.5 | 3.7 / 3.3 / 10.4    |
| `"⏎#(`    | 19.9 / 274.0 / 3920.8 | 0.7 / 3.3 / 16.4    |
| `"\`      | 12.7 / 140.7 / 2296.8 | 1.2 / 1.3 / 6.3     |
| `\"`      | 12.0 / 115.7 / 2069.0 | 0.4 / 1.0 / 4.9     |
| ` #(;"`   | 9.7 / 114.5 / 2394.2  | 1.6 / 2.0 / 6.1     |
| ` #(#{`   | 7.7 / 139.1 / 1773.5  | 1.2 / 4.3 / 11.7    |
| `=#("\`   | 9.8 / 92.8 / 1536.0   | 1.7 / 2.2 / 16.8    |
| `" #(a`   | 6.0 / 93.6 / 1681.8   | 0.7 / 2.1 / 14.3    |
| `%{ #("`  | 7.8 / 129.8 / 1767.9  | 0.7 / 3.9 / 15.1    |
| `" #("`   | 7.1 / 115.5 / 1831.7  | 0.3 / 1.8 / 11.1    |
| ` #(#{ "` | 6.3 / 95.3 / 1240.5   | 0.5 / 1.9 / 8.6     |

Prism is also quadratic on unclosed block comments (`%{ ` repeated: its lazy `[\s\S]*?%\}`
scans to the end from every `%{`): reviewer's measurements, Prism 1026 ms at 64k, 5965 ms at
256k, 110 s at 1M; ours 6.3, 46.7 and 184 ms.

These units, and `%{ `, are in `test/parity/lilypond.test.ts` (`growth`). Other probed units
(`"%`, `% "`, `" #`, `"=#`, ` #"`, `" #"`, `%{"`, `"%{`, ` #"\`, `" #{`, ` #{"`, `"% "⏎`,
` #"a" "`, `=#"""`, `"; ⏎ #(`, ` #(a "%`, ` #a" "`, ` #( #{ %{ #}`, ` #(#{ #} (`, ` #"\⏎`) are
linear in both (ours checked to 1M characters). No superlinear case is recorded: none was found
where ours grows faster than linear.

## Speed

From `check-language` (147 corpus files, 555k characters), the final run: warm ours 38.1 ms,
Prism 26.8 ms (1.42x); cold ours 100.5 ms, Prism 47.6 ms. (Earlier runs: 1.50x, 1.54x, 1.45x,
1.49x.)

## For a reviewer

- Real LilyPond is thin locally: none on this machine (searched `/nix/store`, `/usr/share`, `~`
  for `*.ly`, `*.ily`, `*.lyi`), so `test/corpus/lilypond.txt` lists nothing. The corpus is
  RosettaCode (5 files), GitHub (136 files from 15 repositories in `test/corpus/github.json`:
  Mutopia, openlilylib, nsceaux, Frescobaldi's wbsoft, …) and Prism's 6 fixtures: 147 files.
- `levelScan` is the matcher to read closely: the packed `(end, depth)` memo and the claim that
  the expression has no backtracking choices (each unit decided by its first character, none
  starting with `)`). The 33-level plant is caught only by the token comparisons (random pieces
  of 33 parentheses), not the matcher test.
- The memo for `levelScan` holds an entry per unit start of every scanned expression in a long
  text (a `Map`): fine to the 1M characters measured, but heavy on texts made of nothing but
  parentheses.
