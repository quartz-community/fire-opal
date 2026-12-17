# Roboconf

`src/languages/roboconf.ts`, from `prism-roboconf.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment`, `keyword`, `component` (alias `variable`),
`property`, `value` (alias `attr-value`), `optional` (alias `builtin`), `wildcard` (alias
`operator`), `punctuation`. No inside grammars. No pattern is greedy, so there are no
rematches: each pattern runs once on each fragment the earlier ones left, from its start.

## Prism quirks reproduced

- **`comment` (`#.*`) needs no line start** and comes first: everything after a `#` on its line
  is comment text, `=` and `{` included. It ends at any line terminator (`\n`, `\r`, U+2028,
  U+2029).
- **`keyword`'s `^` has no `m` flag**: it holds only at the start of a fragment. Elsewhere a
  keyword needs a `\s` before it (any whitespace: U+00A0, `\v`, U+2028 too), and that
  character must lie in the fragment. A keyword right after a token (`;import`) is no keyword.
  `^` is tried before `\s`, so at the fragment's start `external` at 0 wins over one at 1.
- **`external` and `import` need only a `\b` after them** (`imports:` is a property,
  `import.x` is a keyword followed by punctuation and `x`); `facet` and `instance of` need
  `[ \t]+[\w-]+[ \t]*\{` after them: only spaces and tabs (not `\v`, U+00A0 or a line break),
  one name of `[\w-]` (no `.`), then `{`. `instance  of` (two spaces) is no keyword. No `\b`
  before `facet`: `facetF {` has none because `F` is not a blank, not because of a boundary.
- **`component` and `property`** are the longest run of `[\w-]` (`[\w.-]`) followed by spaces
  or tabs and `{` (`:`). Every start inside a failed run fails too, so the matcher skips the
  run; this is also why Prism is quadratic on a long run (see Growth).
- **`value`'s lookbehind takes all blanks after `=`** (`(?![ \t])` forbids giving one back),
  then `[^,;]+` runs across line breaks to the next `,` or `;`: `a = b {` makes `b {` a value,
  and an unterminated value swallows the rest of the fragment (several lines, `{`, `}` and
  later properties). A `=` followed only by blanks and then `,`, `;` or the fragment's end
  matches nothing, and the next `=` is tried (`= =x` gives the value `=x`).
- **`wildcard`** is the `*` of `.*`; its `.` (lookbehind) must be in the fragment.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                            | Caught by                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------ |
| `value`'s `[^,;]+` stops at `\n` (line-terminator rule)        | `value[0]`, random input (all kinds), real files                   |
| `keyword`'s `^` holds at any `from` (lookbehind edge)          | `keyword[0]` (pattern level; the engine passes a fragment's start) |
| blanks `[ \t]` also take U+00A0 (character class)              | `keyword[0]`, `component[0]`, `property[0]`, `value[0]`, random    |
| `comment` stops only at `\n` (line-terminator rule)            | `comment[0]`, random input (all kinds)                             |
| `value`'s lookbehind gives blanks back (backtracking)          | `value[0]`, random input (all kinds), real files                   |
| `external` without its `\b` (word boundary)                    | `keyword[0]`, random input (all kinds)                             |
| `wildcard`'s `.` read before `from` (lookbehind edge)          | `wildcard[0]` (pattern level)                                      |
| `component`/`property` skip one character too many after a run | `component[0]`, `property[0]`, random input, real files            |

The two caught only at the pattern level are bugs the engine can't show (it calls non-greedy
matchers on a fragment from 0).

## Growth

`check-language`'s growth search: 0 of 550 inputs grow faster than 8x.

Prism is quadratic on a long run of name characters with no `{` or `:` after it: V8 retries
`[\w-]+(?=[ \t]*\{)` and `[\w.-]+(?=[ \t]*:)` from every start inside the run, each scanning
to its end. Ours tries a run once. Repeat units at 4k / 16k / 64k characters (best of 3, ms,
ours / Prism; a loaded machine):

| Unit  | 4k        | 16k         | 64k          |
| ----- | --------- | ----------- | ------------ |
| `a`   | 0.15 / 97 | 0.59 / 1544 | 2.22 / 16456 |
| `-`   | 0.61 / 69 | 0.40 / 902  | 1.26 / 14821 |
| `a-`  | 0.08 / 47 | 0.29 / 822  | 1.16 / 13753 |
| `_`   | 0.13 / 65 | 0.32 / 1003 | 1.81 / 15465 |
| `a.`  | 0.25 / 26 | 0.87 / 403  | 4.08 / 6555  |
| `a.-` | 1.08 / 37 | 1.93 / 410  | 9.01 / 6897  |

`a`, `a-` and `a.` are `growth` cases in `test/parity/roboconf.test.ts`.

Probed by hand as well, all linear for both (no greedy patterns, so no rematch cascades):
`=`, `= `, `=,`, ` `, ` facet`, ` facet a`, ` facet a {`, `instance of`, `a `, `a {`, `a{`,
`a:`, `a.b :`, `#`, `# x\n`, `(optional`, `(optional)`, `.*`, `=a {`, `=\n,`, `facet\t`,
`- -{`, ` \t= ;`, ` external`, `a:b=c,`, `{=#`, `a\t`, `a` U+00A0, `é`, ` facet a\t\t`,
`instance of a`, `=\t\t`, `a=`, `a #`.

The non-greedy matchers scan forward from `from` to their first match; each fragment's failing
prefix is scanned once. `comment` uses `nextOccurrence` (a fragment with no `#` would
otherwise be scanned to its end after every comment; it is one character, so `indexOf` would
also do). The lookaheads of `facet` / `instance of` scan one blank run and one name, which
belong to that keyword only.

## Speed

From `check-language` (107 real files, 968,018 characters):
`warmMs {"ours":29.1,"prism":29.5}`, ratio 0.98; cold 55.7 ms against 38.4 ms (an earlier run:
ratio 0.97, cold 73 ms against 41.8 ms).

## For a reviewer

- **The real code is thin.** RosettaCode has no Roboconf; this machine has no `.graph` or
  `.instances` Roboconf files (only git commit-graph files share the extension), so
  `test/corpus/roboconf.txt` lists none. Of GitHub's 100 `.graph` files
  (`test/corpus/github.json`) nearly all are other formats (DOT, JSON, N3/Turtle, number
  lists, TSPLIB); at most one has Roboconf keywords. They still exercise every pattern on varied
  text, and Prism's fixtures cover each token type, but the random inputs do most of the work.
- `runBefore` (component and property) skips a whole failed run; the argument is in its comment.
- `keyword` checks the `^` alternative only with `from` 0, then each `\s` from `from` on.
