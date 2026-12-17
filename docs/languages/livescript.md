# livescript

`src/languages/livescript.ts`: prism-livescript.js as Obsidian loads it. No other component
modifies it, and it has no hook. The effective grammar (`scripts/dump-grammar.ts livescript 3`) is
prismjs 1.30.0's file. Prism knows it only as `livescript`; it requires no other language. Inside
grammars: the interpolated string's `{ variable, interpolation, string }`, whose `interpolation`
holds `{ interpolation-punctuation, rest: livescript }` (as in Prism:
`…['interpolation'].inside.rest = Prism.languages.livescript`), and the `//…//` regex's
`{ comment }`. Greedy: `interpolated-string`, `string[0]`, `string[1]`, `regex[0]`, `regex[1]`.
No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment[0]` `(^|[^\\])\/\*[\s\S]*?\*\/` and `comment[1]` `(^|[^\\])#.*` (no `m`): `\/*` and
  `\#` are no comments (the lookbehind character must not be `\`), but `^` only holds at the
  start of a fragment. An unclosed `/*` is no comment, and neither is a later one. `#` runs to the
  next line terminator (`\r`, U+2028, U+2029 too). Neither is greedy: `"a" # b "c"` has a string,
  then a comment that ends at the line, but `# "a`…`"` is a comment cut by nothing: comments are
  found first, so `"#{x}"` on a line starts a comment at its `#` (the interpolated string, greedy,
  then swallows the comment and the earlier types are tried again on what is left).
- `interpolated-string` `(^|[^"])("""|")(?:\\[\s\S]|(?!\2)[^\\])*\2(?!")` (greedy): the body
  can't take an unescaped delimiter, so it ends at the first one, and the match needs no `"`
  right after it: `"a""` is no string at its first `"` (the body ends at the second, followed by
  the third); the search goes on, and the second and third make the string `""` (the `a` before
  them is fine as lookbehind). `"""` is tried before `"`, and an opening `"` never follows a `"`. A `\` at the very end
  stops the body: no close, no match.
  - `variable` `(^|[^\\])#[a-z_](?:-?[a-z]|[\d_])*` (`m`, no `i`): lower case only: `#a-B` is
    the variable `#a` (the `-` needs a lower-case letter after it).
  - `interpolation` `(^|[^\\])#\{[^}]+\}` (`m`): to the first `}`, with at least one character
    between (`#{}` is none), so `"#{f {a: 1}}"` ends the interpolation at the first `}`. Its
    inside is `#{` (only at its start) and a `}` at its very end (`interpolation-punctuation`,
    alias `variable`), then LiveScript.
  - Both have `m`: `^` also holds at a line start, which only matters for a search from a
    position after a line break (a fragment's start is `^` anyway).
- `string[0]` `('''|')(?:\\[\s\S]|(?!\1)[^\\])*\1` (greedy): `'''` to the first unescaped `'''`,
  else `'` to the first unescaped `'` (so an unclosed `'''` is the string `''`).
- `string[1]` `<\[[\s\S]*?\]>` (greedy): to the first `]>`, across lines.
- `string[2]` `\\[^\s,;\])}]+`: a backslash and the characters up to a space or one of `,;])}`
  (`\\` too: `\\a` is one string).
- `regex[0]` `\/\/(?:\[[^\r\n\]]*\]|\\.|(?!\/\/)[^\\\[])+\/\/[gimyu]{0,5}` (greedy), with
  `comment` `(^|[^\\])#.*` inside. Each position has one way on at most (a `[` only the class, a
  `\` only the escape, anything else but `//`), so the body is one deterministic scan that stops
  at a `//`, at a `[` without its `]` before a `\r` or `\n` (U+2028 is fine in a class), at a `\`
  before a line terminator (`.` excludes all four) or at the end; it needs one unit or more, and
  no shorter body ends at a `//` (a boundary it passed can't hold one). The body crosses lines:
  LiveScript's floor division `a // b` starts a regex that ends at the next `//`, however far.
  The body can't start with `//`, so `////` holds no regex (four `/` operators); `//a///` is the
  regex `//a//` and the operator `/`.
- `regex[1]` `\/(?:\[[^\r\n\]]*\]|\\.|[^/\\\r\n\[])+\/[gimyu]{0,5}` (greedy): the same on one line
  (`\r`, `\n` stop it, U+2028 doesn't), so every `a / b / c` holds the regex `/ b /`.
- `keyword` `(^|(?!-).)\b(?:…|for(?: ever)?|…)(?!-)\b`, `keyword-operator`
  `(^|[^-])\b(?:(?:delete|require|typeof)!|(?:…|import(?: all)?|…|is(?: not|nt)?|…)(?!-)\b)`
  (alias `operator`) and `boolean` (all `m`): the two lookbehinds are the same (a `.` that isn't
  a line terminator, or `^` after one; `[^-]`): a word after `-` is none (`a-if` is one identifier). `\b` before:
  `aif` has none. `(?!-)\b` after: `if-`, `for ever-` (then `for` alone), `is nothing` (`is`).
  `delete!`, `require!`, `typeof!` have no check after the `!`. `in` is tried before
  `instanceof`, `is not` before `isnt` before `is`, `import all` before `import`.
- `argument` `(^|(?!\.&\.)[^&])&(?!&)\d*` (`m`, alias `variable`): no `&&`, not the second `&`
  of one, not the `&` of `.&.` (that is an operator), unless at a line start.
- `number` `\b(?:\d+~[\da-z]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[a-z]\w*)?)` (`i`, no `u`: ASCII only):
  a digit at a word start; `16~ff` is a radix number; otherwise the second alternative always
  matches: `1.x` is `1` then `.x`… (the fraction needs a digit), `10PX` takes its suffix, `a1` has
  no number (no `\b`).
- `identifier` `[a-z_](?:-?[a-z]|[\d_])*` (`i`): `foo-bar` is one identifier, `a-1` is `a`.
- `operator[0]` `( )\.(?= )`: a `.` between two U+0020 spaces only (a tab or U+00A0 is no
  space here). `operator[1]`: the alternatives in order, longest of each family first (`.>>>.`
  before `.>>.`, `!~=` before `!=`, `!-->` before `!->`, `!~~>` before `!~>`, `<<<<` …).

## Planted bugs

Each planted alone in a copy of `livescript.ts` (`cp` before, restored from the copy, `cmp`
after), then `test/parity/livescript.test.ts` run (matchers and tokens):

| Bug                                                                                   | Caught by                                                        |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `"""` string: no `(?!")` after the close (backtracking / lookahead)                   | `interpolated-string[0]`, random tokens (all three kinds)        |
| keyword lookbehind: a word at `from` (> 0) accepted without a line start (lookbehind) | `keyword[0]`, `keyword-operator[0]`, `boolean[0]`                |
| regex `\\.`: only `\n` refused after `\` (`\r`, U+2028 taken; line terminators)       | `regex[0]`, `regex[1]`, random tokens (all three kinds)          |
| number suffix `[a-z]` without `i` (case folding)                                      | `number[0]`, random tokens (all three kinds)                     |
| regex class: U+2028 stops `[…]` (line-terminator rule)                                | `regex[0]`, `regex[1]`, random tokens (all three kinds)          |
| argument: `.&.` not refused (lookahead in the lookbehind)                             | `argument[0]`, random tokens, real files                         |
| interpolated-string: the opening `"` allowed at `from` (> 0) (lookbehind edge)        | `interpolated-string[0]`, random tokens                          |
| variable: `-` followed by an upper-case letter taken (case rule)                      | `variable[0]` (after adding `"#a-B"` and others), random tokens  |
| single and double quotes share a memo name                                            | long runs of escapes (the test added for it), first: survived    |
| the two regex body scans share a memo name                                            | long runs of escapes                                             |
| `'''` and `"""` scans share a memo name                                               | long runs of escapes, real files                                 |
| fragment lookup: a candidate past the fragment's end taken                            | long random input, long runs of escapes, real files              |
| fragment lookup: searched from one before `p`                                         | survived: equivalent (see below)                                 |
| greedy search: the lookup after the direct 32 characters starts one later             | matcher comparisons (all four greedy), random tokens, real files |
| quoted body: the memoized scan after the direct 32 characters starts one later        | `interpolated-string[0]`, random tokens, long runs of escapes    |
| fragment lookup: short-fragment threshold 300 instead of 256                          | survived: equivalent (see below)                                 |
| the next-start memos of `'` and `"` (or `\` and `#`) share a name                     | survived: equivalent (see below)                                 |

The memo-sharing plant survived at first: the suite's random texts never have a string body of
more than 64 steps (escapes), where scans are remembered. `test/parity/livescript.test.ts` now
has texts with long runs of escapes, classes and the odd quote between openers of every kind
(`tokens are Obsidian's on long runs of escapes`), which catch it.

Equivalent plants: the lookup of a non-greedy pattern's next accepted candidate (`/*` and `#` not
after `\`, `\` before a word character) starts at `from + 1` (or `from` for `\`); one before that
is `from` itself, which the engine only passes as 0, where `^` accepts a candidate anyway (checked
before the lookup); the matcher comparisons run outside a tokenize, where the direct scan is used.
The short-fragment threshold of `firstAcceptedIn` only chooses between a direct scan of the
fragment and a lookup in the whole text's table, which give the same candidate (the table holds
the accepted candidates, and the lookup is bounded by the fragment's end): any threshold is
correct.
The next-start memos (`firstAccepted`) record and read positions right after an occurrence of
their own needle, so two needles of one character never meet at a position.

## Growth

The growth search first reported (before the fixes) inputs where ours was superlinear and Prism
too, or Prism only, and two where only ours was: `<[ x\n]>:"` and `"a b"`, both at under 10 ms
(timer noise: 2.7 / 2.5 ms and 0.8 / 1.9 ms at 4k / 16k when probed by hand).

Fixed (ours linear now, in `test/parity/livescript.test.ts` as `growth` cases):

- `string[2]` (backslash word) is not greedy and runs again on every fragment a rematch leaves:
  its word ran to the end of the text each time (`/\//`, `with/\//`: Prism 31 s at 16k, ours was
  45 ms at 16k and 0.7 s at 64k). The word's end is now memoized on the whole text (`located`),
  after a direct scan of 64 characters in the fragment.
- `comment[0]`, `comment[1]`, `string[2]` passed every candidate that fails its lookbehind (`\/*`,
  `\#`, `\` before a space) on every fragment: `"#x"\/* x */\t` repeated. Their next accepted
  candidate is now looked up in a table of the whole text's accepted candidates, built once
  (`firstAcceptedIn`). A first version memoized that search on the whole text instead: unbounded
  by the fragment, it took up to 64 steps past the end of every short fragment
  (`"a"b"@//\` + `\n//`: 6.4 s at 16k, Prism 1.2 s; now 0.9 s).
- The greedy patterns' searches pass every opener that doesn't match (an unclosed `'`, a `/`
  whose body ends at a line break): the next accepted start is memoized (`firstAccepted`), and
  the body scans are memoized per position (one memo name per scan: `livescript-double`,
  `-triple-double`, `-single`, `-triple-single`, `-regex-double`, `-regex-single`).
- An unclosed regex class `[` scanned to the line's end at each `[`: its `]` and line breaks are
  looked up.

Prism's rematch cascades, quadratic in ours too (not in the `growth` tests). A greedy match
that starts in plain text and ends inside a token swallows it, and the earlier patterns run again
on what is left, where the quotes or slashes now pair differently; the next match does the same,
to the end of the text, and each greedy pattern after that starts another cascade. The time goes
to the engine (`matchGrammar`'s list walks and garbage collection: about two thirds in profiles),
not to the matchers, which answer by lookup. Times in ms, the unit repeated to 4k / 16k characters (ours
from `dist`, best of three, same process, after the direct scans below; a busy machine, so read
them as ratios):

| Unit                    | Prism 4k / 16k | Ours 4k / 16k |
| ----------------------- | -------------- | ------------- |
| `'/`                    | 307 / 16076    | 72 / 1236     |
| `/'`                    | 395 / 16628    | 91 / 1392     |
| `'//`                   | 165 / 7868     | 59 / 650      |
| `//'`                   | 158 / 7871     | 43 / 867      |
| `/*"`                   | 106 / 2169     | 61 / 1483     |
| `"/*`                   | 102 / 2135     | 54 / 1249     |
| `'"/`                   | 165 / 3023     | 109 / 1665    |
| `''''"`                 | 97 / 2254      | 52 / 1017     |
| `/a "b/`                | 295 / 8971     | 126 / 2435    |
| `'a // bfunction`       | 8 / 353        | 4 / 50        |
| `"a'b/c//`              | 81 / 1706      | 31 / 655      |
| `//` + line break + `'` | 132 / 5217     | 48 / 721      |
| `/a'`                   | 169 / 10182    | 62 / 921      |
| `'/a`                   | 181 / 9477     | 53 / 962      |
| `'''"/`                 | 62 / 1204      | 50 / 905      |
| `"'/`                   | 107 / 1647     | 58 / 1483     |
| `'''"/*`                | 42 / 644       | 35 / 525      |
| `"""'"/`                | 26 / 376       | 16 / 263      |
| `'''"//`                | 37 / 767       | 32 / 556      |
| `'''"/a`                | 41 / 629       | 36 / 544      |
| `"""'/`                 | 32 / 632       | 19 / 305      |
| `'''/`                  | 85 / 4146      | 36 / 607      |
| `//'''`                 | 58 / 2647      | 20 / 337      |
| `'''//`                 | 54 / 2606      | 23 / 309      |
| `/*'''`                 | 58 / 2813      | 20 / 336      |

Every unit's tokens are Prism's at 1, 2, 3, 7, 50 and 120 repetitions (`tokens are Obsidian's on
rematch cascades` in `test/parity/livescript.test.ts` lists them all, with `/a/`). Linear in
both: mixes of `"` and `'` openers alone, `<[` with quotes, `"#{'`, `#"`, `"#`.

A review found the units from `'''"/` down (a triple quote, or a quote of one kind, with a quote
of the other kind and a slash) missing from this table, and ours 1.4x to 2x slower than Prism on
the first seven of them at 16k (`'"/` too, listed then as "about Prism's time"). A profile of
`'"/` showed why: a cascade calls each matcher hundreds of thousands of times (300k calls of
`interpolated-string` and of both comments at 4k characters), each on a short fragment or for a
candidate a few characters on, and the per-call cost was the lookups' (memo handles and step
closures made per call, a binary search per candidate), not the scans'. Now:

- the greedy searches (`firstAccepted`) look at the next 32 characters directly, and only then
  look up (memoized from there: the result doesn't depend on where the search started);
- a quoted body (`quoteClose`) is scanned directly for 32 characters, then memoized from where
  the direct scan stopped;
- the comments' and the backslash word's next accepted candidate (`firstAcceptedIn`) is searched
  directly in a fragment shorter than 256 characters (bounded by the fragment), and looked up in
  the whole text's table only in a longer one;
- the candidate tests are functions made once, not per call.

Ours went from about Prism's time or slower to 0.55x to 0.9x of it on those units, and on every
unit above it is faster than Prism. Each direct step is bounded (32 characters, or a fragment of
under 256), so the linear `growth` cases stay linear.

The growth search's last report (all five are such cascades; ours ahead of Prism):

| Unit                 | ours 16k (ratio) | Prism 16k (ratio) |
| -------------------- | ---------------- | ----------------- |
| `/a/`                | 5819 (21.6x)     | 51637 (55.0x)     |
| `/[` tab `]/`        | 5547 (18.2x)     | 22566 (20.9x)     |
| `/[/]/`              | 2459 (18.8x)     | 22344 (51.8x)     |
| `/a` tab `b/`        | 1874 (17.9x)     | 23694 (58.7x)     |
| `"a"b"@//\` + `\n//` | 587 (17.2x)      | 1004 (16.8x)      |

(Earlier runs, before the direct scans: `/a/` 11773 ms, 18.9x, and 8033 ms, 24.4x, against
Prism's 53344 ms and 50216 ms.)

Fixing these needs the engine to stop replaying Prism's passes (a single-pass stage that
reproduces the cascades' results), as for JSON's `/*/*"a` (AGENTS.md, Known cases).

## Speed

From `check-language` (150 corpus files, 450k characters), final run (after the direct scans):
warm ours 31.8 ms, Prism 28.7 ms (1.11x); cold ours 87.0 ms, Prism 59.2 ms. Earlier runs (warm):
38.0 / 31.7 ms (1.20x), 34.4 / 31.2 ms (1.10x), 35.9 / 36.3 ms (0.99x).

## For a reviewer

- The corpus is thin: 3 RosettaCode solutions, 133 GitHub files (`test/corpus/github.json`), 12
  Prism fixtures and 2 local files (core-js's build scripts, the only LiveScript on this machine).
- `regex[0]` and `regex[1]` are deterministic scans (argued above and in the doc comments); the
  planted line-terminator bugs on them were caught by both matcher comparisons and tokens.
- The cascades above are slow in absolute terms (seconds for 16k characters of `/a/`), though
  faster than Prism; a LiveScript file is unlikely to repeat one such unit thousands of times on
  end, and the corpus runs at Prism's speed.
