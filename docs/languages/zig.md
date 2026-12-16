# zig

`src/languages/zig.ts`: prism-zig.js as Obsidian loads it. No other component modifies it, it is
built on no other language, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts zig 3`) is prismjs 1.30.0's file. Prism knows it only as `zig`.

`class-name[1]` and `class-name[2]` tokenize their text with Zig itself (prism-zig.js sets their
`inside` to `Prism.languages.zig`); `zig.ts` does the same with its own grammar object.

## TYPE

Most of the work is `class-name[1]` and `[2]`, whose regexes are built from prism-zig.js's
`TYPE`:

```
TYPE        = (?!\s)(?:!?\s*(?:PREFIX_TYPE_OP\s*)*SUFFIX_EXPR)+
PREFIX      = \? | \bpromise-> | (?:\[[^[\]]*\]|\*(?!\*)|\*\*)(?:\s*ALIGN|\s*const\b|\s*volatile\b|\s*allowzero\b)*
SUFFIX_EXPR = \bpromise\b | (?:\berror\.)?ID(?:\.ID)*(?!\s+ID)
```

followed by a lookahead (`[=;,)]`, `{` or `;`, each optionally after an `ALIGN`). A regex engine
backtracks through every way of splitting the text into these units. `typeEnd` doesn't: every
choice but the greedy one at each step (fewer qualifiers after `[]`/`*`, a shorter `.` chain,
`promise` as a name instead of `promise->`, fewer spaces) leaves a keyword (`const`, `align`, …,
which is no ID) or a `.` next, where no further unit and none of the lookaheads can match. So
there is one path, walked greedily, and the regex's result is the last unit end on it where the
lookahead holds (backtracking tries the ends from the last one back). The parity suite compares
this with the regex on random input that has the qualifiers, chains and lookaheads in every
order.

Smaller points:

- `ID` is `\b(?!KEYWORD)(?!\d)\w+\b`: a whole word that isn't a keyword and doesn't start with a
  digit (`(?!\b(?:align|…)\b)` rejects only the whole word: `constx` is an ID).
- `(?!\s+ID)` after the chain: `a b` is no type (`: a b =` gives nothing), `a.b c` gives `a` only
  if something after `a` can end it, which `.` never does: also nothing. `\s` takes line breaks,
  U+00A0, U+2028 and the like.
- The qualifiers have no `\b` before them (`[]const` is the slice prefix with `const`), but
  `const\b` after: `*constx` is `*` then the ID `constx` (`: *constx =` is a type).
- `ALIGN` (`align\s*\((?:[^()]|\([^()]*\))*\)`) takes one level of nested parentheses; a second
  level fails it, so `align(f(g(x)))` is no qualifier.
- `\bpromise->` needs a word boundary, `promise` as a suffix needs no ID check (`: promise x =`
  continues with `x`).
- `class-name[1]` tries, at each start, the `:` alternative (its token starts after the `:` and
  the spaces) before the bare `TYPE` before `{`.

## Other Prism quirks reproduced

- `string[0]` `(^|[^\\@])c?"…"`: for a quote at `q`, the start `q - 2` (with the `c`) comes before
  `q - 1` (the `c` as lookbehind character): `xc"a"` is `c"a"`, `@c"a"` is `"a"`, `@"a"` is
  nothing. A backslash before CR, LF, U+2028 or U+2029 fails the string; a bare U+2028 inside it
  is fine.
- `string[1]` (multiline `\\` lines): the lookbehind is a CR or LF, then at least one space or tab
  (no indentation, no string), an optional `c` and `\\`. Further lines need exactly the same
  indentation and prefix (`\2`); `\r\n?` gives back the `\n` only where `\2` couldn't follow
  anyway, so a CR LF, CR or LF line break continues it and U+2028 ends it.
- `char`: one unit then `'`, alternatives in order: any character but `'`, `\`, CR, LF (U+2028 is
  fine), then a surrogate pair, then an escape (`\` and one character that isn't a line
  terminator, `\xHH`, `\u{H…}` with one to six hex digits). `'\u{1234567}'` is no char.
- `label`: `break :x` and `continue :x` label `x` (after the lookbehind; `x` may start with a
  digit there), and any non-digit word before `:` and `{` or `while\b`. Both alternatives are
  tried at each word start, the first one first (`break: while` labels `while`).
- `number`, with backtracking that ends numbers mid-word: `1.5x` gives `1.` (the empty fraction's
  `.` is a boundary before `5`), `0x1.g` gives `0x1.`, `0x1.8pz` gives `0x1.`, `1..2` gives `1`
  and `2`, `0b12` and `0X1` give nothing. No `i` flag: `0X` is no hex prefix, `0x1P+F` is a hex
  float.
- `operator`: `**=` is `**` then `=` (`\*\*` comes before `[-+*]%` and `=?`), `*%=` is one
  operator, `..` and `...` are operators but `.` alone is punctuation, `=>` and `->` are one.

## Planted bugs

Each bug was planted alone in a copy of `zig.ts`, the suite run, and the file restored from the
copy (`cp`):

| Bug                                                                               | Caught by                                                     |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| number: no fallback to the empty fraction (`1.5x` → `1.`; backtracking)           | `number[0]`, random tokens (all three kinds), real files      |
| char: the lookbehind character may lie before `from` (lookbehind edge)            | `char[0]`, random tokens (all three kinds), cascades          |
| string: a backslash escapes U+2028 (escape rule, line terminator)                 | `string[0]`, random tokens (all three kinds)                  |
| TYPE: `(?!\s+ID)` sees only spaces, not line breaks (line terminator)             | `class-name[1]`, `class-name[2]`, random tokens               |
| ALIGN: nested parentheses at any depth (backtracking of `(?:[^()]\|\([^()]*\))*`) | `class-name[1]`, random tokens (all three kinds)              |
| TYPE qualifiers: `const` without `\b` after it (`*constx`)                        | after adding pieces (`: *constx =`, `*volatilex {`, …)        |
| TYPE memo: positions after the last match on a walk get that match, not "none"    | not caught: equivalent (below)                                |
| `error.` without its `\b`                                                         | not caught: equivalent (below)                                |
| TYPE memo: one memo for all fragment ends; or consulted at a fragment's start     | not caught: equivalent (below)                                |
| TYPE memo off (no memo on the whole text)                                         | the "brace at the end" growth tests (timeouts of 75 to 295 s) |
| label: the second alternative tried before `break\|continue :` (`break: while`)   | after adding pieces (`break: while`, `continue :while`, …)    |
| `.` chain memo: ends stored without the fragment's offset                         | "memoized chains in later fragments" (see below)              |

The `.` chain memo bug was first caught only on text 371 of the long random test, by a
`RangeError` after about 200 s: an end read back before the scan's own position sent `typeEnd`
back over the same units forever. `typeEnd` now stops when a suffix doesn't move past its start
(never on correct memos: a suffix is never empty), and a test in `zig.test.ts` builds the case
directly: a fragment after a comment, string or char (offset 2, 4 or 6), a `.` chain of 40 units
that `class-name`'s block lookahead fails on (and memoizes), then the return type after `)`, which
reads the memo. An even offset lands the end on a `.` and the return type is lost (an odd one
lands on the last name, and the walk heals).

The equivalent ones:

- A walk that finds a match returns it, and the pattern isn't greedy: the engine next calls it on
  the rest of the fragment, from the match's end, so the memo entries for positions after the
  match's end are never read by a walk in that fragment.
- `SUFFIX_EXPR` is only tried where a word can't continue from the left: at a word start, after
  spaces, `!`, `?`, `]`, `*`, `->` or `)`. `\berror\.` there is always at a boundary.
- The memo is on the whole text, keyed by the fragment's end. Within one pass of a pattern the
  fragments are disjoint and only cut from the front by its own matches (the class-name patterns
  are not greedy and come after every greedy one, so no rematch reruns them), so the key never
  separates two fragments that overlap; and a fragment that starts at a match's end starts at a
  non-word character, where `\b` sees the same either way. Both are defensive.

## Growth

`check-language.ts`' growth search (688 inputs, pieces and pairs/triples of pieces repeated to 4k
and 16k characters) flags nothing. Its first run flagged 7 inputs at 5 to 11 ms; re-timed with
three runs each they were linear (2x to 5x), JIT warm-up.

Probing by hand (units repeated to 4k and 16k characters, ours from the built package, then Prism;
tokens equal at 7 repetitions and at 4k):

Prism is quadratic and ours linear; these are `growth("zig", …)` cases. `TYPE` is tried at every
start, and from each it runs through all the type units after it; `typeEnd` memoizes the result
from each unit position (after 16 steps), and long `.` chains are memoized too:

| Unit repeated | Ours (4k → 16k) | Prism         |
| ------------- | --------------- | ------------- |
| `a?`          | 3.6x, 3.1 ms    | 15.0x, 1.14 s |
| `?`           | 4.4x, 1.3 ms    | 15.8x, 701 ms |
| `*`           | 2.5x, 0.7 ms    | 16.4x, 960 ms |
| `**`          | 3.6x, 1.6 ms    | 15.7x, 927 ms |
| `a.`          | 2.6x, 1.8 ms    | 15.9x, 457 ms |
| `!a`          | 3.8x, 3.3 ms    | 15.5x, 1.11 s |
| `**a?**a?*[]` | 2.6x, 1.7 ms    | 12.3x, 1.26 s |
| `[a][b]`      | 4.6x, 1.6 ms    | 15.6x, 162 ms |
| `*align(1)`   | 4.1x, 2.2 ms    | 15.8x, 127 ms |
| `[]const `    | 3.7x, 1.0 ms    | 13.6x, 89 ms  |
| `promise->`   | 3.8x, 0.6 ms    | 15.0x, 27 ms  |

With one `{` after the repeated unit (so `TYPE`'s `{` alternative is tried), every type inside
the brackets is a match that cuts the fragment, and the next call walked the units up to the `{`
again: ours was quadratic and slower than Prism (`[:x,]a?` then `;{`: 19.8x, 866 ms; Prism
16.8x, 333 ms). The walk results are now memoized on the whole text (`located`), per fragment
end, so the rest of a cut fragment reuses them: 2.3x to 4.6x, 10 to 21 ms at 16k, Prism 14x to
20x, 168 to 678 ms (`[:x,]` then `{`, `[:x,]a?` then `;{`, `?[:x)]` then `;{`). These are tests
of their own in `zig.test.ts` (the `growth` helper only repeats a unit).

Quadratic in both, Prism's own rematch cascade (recorded, not fixed):

| Unit repeated | Ours          | Prism         |
| ------------- | ------------- | ------------- |
| `'"'`         | 17.2x, 708 ms | 18.0x, 727 ms |
| `'"' `        | 18.4x, 1.13 s | 18.1x, 1.15 s |
| `'"'x`        | 12.6x, 1.08 s | 17.1x, 1.11 s |
| `c'"'`        | 18.0x, 1.22 s | 17.1x, 1.06 s |
| `'"''`        | 20.5x, 1.32 s | 20.1x, 1.47 s |
| `''"`         | 23.9x, 2.16 s | 22.9x, 1.80 s |
| `'''"`        | 16.0x, 2.18 s | 18.8x, 2.08 s |

In `'"''"''"'…` the string pattern (greedy, first) finds `"''"` across each pair of units; then
`char` finds `'"'`, which overlaps the next string and swallows it, and the rematch runs `string`
over the rest, which finds a string reaching into the next unit, and so on, once per unit. A
profile of ours shows the engine's list walk (`matchGrammar`, about half) and garbage collection,
not a matcher: the engine runs Prism's algorithm step for step, and so does its quadratic
cascade. Ours is about as fast as Prism here (Go's similar cascades are 20 to 35 times faster
than Prism; there Prism grows faster than quadratically). Fixing it needs a single-pass stage
that reproduces the cascade's result. `CASCADES` in `test/parity/zig.test.ts` checks the tokens
at 1, 2, 5 and 300 repetitions, with no timing test.

Other probes that stayed linear in both: strings, chars, comments and multiline strings mixed
(`"//"` LF, `'//'` LF, `"'`, `"a'`, `c"`, `` LF `  \\"` ``, `"` LF `  \\`, `\\"`, `@"`, `'\'`,
`'//`), unclosed brackets and `align(` (`[`, `[a`, `align(`, `: [*]align(1`), labels, builtins and
numbers.

## Speed

From `scripts/check-language.ts zig`, on 289 corpus files (1.21 M characters):
`{"coldMs":{"ours":159.1,"prism":110.6},"warmMs":{"ours":97.3,"prism":74.4},"warmRatio":1.31}`.

## For a reviewer

- The corpus: 203 RosettaCode solutions (every second of 405), Prism's 10 fixtures, and 76 local
  files from `/nix/store` (a random sample of Ghostty's `src/` and `pkg/`, its vendored
  libghostty-vt, libxev, and `build.zig` files; duplicates by content removed). No GitHub files
  are listed for zig in `test/corpus/github.json`.
- The claim in "TYPE" (one live path, so the last end where the lookahead holds) is the part to
  read: the matcher tests compare `class-name[1]` and `[2]` with the regex on 10,000+ random
  inputs each, including the qualifier/keyword/chain edges above.
- `TypeMemos` (memo maps on the whole text, keyed by the fragment's end, resolved after 16 steps)
  uses `located` and `memo` from `textindex.ts` as they are; no shared file changed apart from
  `registry.ts` (generated).
