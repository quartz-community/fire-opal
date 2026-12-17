# YANG

`src/languages/yang.ts`, from `prism-yang.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `string` (the only greedy one), `keyword`, `namespace`,
`boolean`, `operator`, `punctuation`. No inside grammars, no aliases.

## Prism quirks reproduced

- **Comments**: `/* … */` needs its `*/` (an unclosed `/*` is plain text, and its `*` and `/`
  stay plain); `//` runs to any line terminator (`\n`, `\r`, U+2028, U+2029). `//*` is a line
  comment (`//` comes first).
- **Double-quoted strings** span lines; a backslash takes any character but a line terminator
  (`"a\` + line break + `"` is no string: the `"` after the break may open one). A `"` whose
  string fails leaves every escaped `"` up to the failure point failing too (same path), so the
  search jumps past it. **Single-quoted strings** have no escapes and span lines.
- **`keyword`**: any name (`[a-z_][\w.-]*`, `i` flag without `u`: ASCII letters only, so `ſ` and
  the Kelvin sign are no name start) at the start of the fragment (`^` without `m`), or after
  `{`, `}`, `;`, `\r` or `\n` and spaces and tabs only. U+2028 and U+00A0 neither lead nor are skipped.
  Being non-greedy, it runs on the text between strings and comments: a name right after a
  string or comment is no keyword unless the fragment starts with it.
- **`namespace`**: a name after any `\s` (U+00A0, U+2028, `\v` too) directly followed by `:`.
  The lookbehind space must lie in the fragment, so a prefix right after a string or at a
  fragment's start is no namespace (`"x"\na:` → `a` is a keyword, then `:`).
- **`boolean`** is case-sensitive (`True` is plain).

## Planted bugs (recipe step 5)

Each planted alone in the final code (from a saved copy, restored with `cp`); all caught:

| Bug                                                                       | Caught by                                                          |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| block comment closes at the last `*/` instead of the first (backtracking) | `comment[0]`, random input (all three kinds), real files           |
| `keyword`'s lead character allowed one before `from` (lookbehind edge)    | `keyword[0]`                                                       |
| `namespace`'s space allowed at `from - 1` (lookbehind edge)               | `namespace[0]`                                                     |
| name start lower case / `_` only (case folding)                           | `keyword[0]`, `namespace[0]`, random input (all three), real files |
| U+2028 escapable in a double-quoted string (line-terminator rule)         | `string[0]`, random input (all three kinds)                        |
| after a failed `"`, the next candidate looked for two characters too late | `string[0]`, random input (all three kinds)                        |
| U+2028 accepted as a keyword lead (line-terminator rule)                  | `keyword[0]`, random input (all three kinds)                       |
| U+00A0 skipped like a space between a keyword's lead and name             | `keyword[0]`, random input (all three kinds)                       |
| U+212A (Kelvin sign) accepted as a name start (`i` folding without `u`)   | `keyword[0]`, random input (all three kinds)                       |

A review found the Kelvin plant surviving: the pieces had an ASCII `K` only. They now have
U+212A alone, after `{`, before `:` and starting a word.

An earlier plant, "a backslash at the end of the text escapes", is equivalent: the scan then
fails past the end, which gives the same no-match.

The lookbehind plants show only in the matcher tests: in a tokenize, a non-greedy pattern runs
on its fragment from 0.

## Growth

`check-language`'s growth search: 0 of 513 inputs grow faster than 8x (507 before the Kelvin pieces). It missed one quadratic unit (below). Every scan is by lookup
(`nextOccurrence` for `"`, `\`, `'`, `//`, `/*`, `*/`; `nextLineEnd`), a failing `"` jumps past
its failure point, and a failing `'` or `/*` rules out every later one. Successful string scans
don't overlap (the next greedy search starts after the token).

The double-quoted scan (one step per escape) is `memoized` across matcher calls. A review found
`'\"` repeated (a single quote, a backslash, a double quote) quadratic, which the growth search
missed: each `'\"'` token is followed by a new greedy search, whose `"` (an escaped one) scans
over every later escaped `"` to the end of the text, and the jump past a failed `"` only helped
within one call. CPU ms, best of 3, at 4k / 16k / 64k, before: 39.8 / 870.3 / 16567.3 (Prism
2.8 / 50.0 / 523.7, quadratic too); after: 30.4 / 38.2 / 158.6 (tsx; the 4k figure is warm-up).
Related units, all linear now (64k): `'\"/*` 91 ms (Prism 580), `'\"x` 116, `'\";` 126,
`'\"` + `\n` 121, `'\" a:` 83, `x'\"/*` 79. `'\"` and `'\"/*` are growth cases.

Rematch cascades and failing openers probed by hand (CPU ms, best of 3, tsx, at 4k / 16k / 64k
characters). Prism is quadratic on these; ours is linear. They are the growth cases in
`test/parity/yang.test.ts`:

| Unit        | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ----------- | ------------------- | -------------------- |
| `"\`        | 7.1 / 1.6 / 6.3     | 5.6 / 129.6 / 1821.5 |
| `"/*`       | 0.4 / 2.0 / 8.1     | 2.7 / 38.7 / 580.4   |
| `"a//"`     | 8.4 / 6.4 / 13.6    | 6.0 / 30.6 / 232.5   |
| `"//"; `    | 0.8 / 2.9 / 13.4    | 0.8 / 11.7 / 163.8   |
| `"\` `\n/*` | 1.2 / 1.7 / 7.3     | 1.9 / 20.0 / 259.1   |
| `/*'`       | 1.6 / 2.1 / 6.7     | 2.7 / 37.7 / 568.3   |
| `'/*'`      | 0.4 / 1.3 / 6.3     | 2.5 / 30.4 / 525.4   |
| `'"/*`      | 3.3 / 1.6 / 8.4     | 2.4 / 32.5 / 459.9   |
| `'\"`       | 30.4 / 38.2 / 158.6 | 2.8 / 50.0 / 523.7   |
| `'\"/*`     | 6.6 / 23.0 / 91.2   | – / – / 580 (review) |

(`"\` `\n/*` is `"`, a backslash, a line feed, `/*`.) Also probed, linear in both: `'//`,
`'*/'/*`, `//"\n`, `/*"*/`, `"'`, `'"`, `"//'`, `"\`+`\n'`, `'a;' `, `"a;"`, `'//'\n`, `"'//`,
`/*"'`, `"'/*`, `'"//\n`, `//'"\n`, `'a//'"b/*"` (Prism 242.5 ms at 64k, ours 12.2), `a: `,
` a: b:`, `{a`, `; b c:`, `"`, `'`, `/*`, `x\n`, `"\\`, `"\\\"a"`, `"x"/*\""`.

## Speed

`check-language` (160 files, 2,737,752 characters), after the memoized string scan: cold ours 88.8 ms / Prism 51.7 ms, warm 41.2 / 23.6 ms (ratio 1.74; both sides faster than the runs below, so the machine was less loaded and the ratio moves with it). Before it: cold ours 143.6 ms / Prism 101.3 ms,
warm 54.2 / 42.6 ms (ratio 1.27); the run before it: warm 64.3 / 46.7 ms (ratio 1.38). A first version scanned double-quoted strings with `memoized` (a
closure call per character) and searched `/` and namespace candidates character by character:
warm 117.2 / 35.7 ms (ratio 3.28). Now strings jump from `"`/`\` to the next, comments look up
`//` and `/*`, and `namespace` jumps from colon to colon (a match ends at a `:` and starts where
the name run before it starts). What remains is mostly the engine and building the line-end
table for `//` comments.

## For a reviewer

- RosettaCode has no YANG. The corpus is GitHub's 150 files, Prism's fixtures and the 5 local
  files on this machine (nvim-treesitter's test files, three copies of one `module.yang` and
  two of one `test.yang`): enough to pass, but the local part adds little.
- `keyword` keeps a per-character loop over the fragment (looking for `{};\r\n`); fast enough
  on the corpus.
