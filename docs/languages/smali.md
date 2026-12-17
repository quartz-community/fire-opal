# smali

`src/languages/smali.ts`: prism-smali.js as Obsidian loads it. No other component modifies it, it
requires no other language and has no hook. The effective grammar (`scripts/dump-grammar.ts smali 3`)
is prismjs 1.30.0's file. **Only `string` is greedy**: the only rematch possible is a string
swallowing a comment, and a comment runs to the end of its line, so there is no cascade. Every
other pattern runs once over the text between the tokens found before it (a new fragment after
each match, where `^` holds at the fragment's start). No shared file changed apart from
`registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`#.*`) comes first and isn't greedy; the greedy `string` then searches the whole
  text and swallows a comment that starts inside a closed string (`"a#b"` is one string token),
  while an unclosed `"a#b` stays an opener followed by a comment.
- `string`:
  - `"(?:[^\r\n\\"]|\\.)*"`: the first unescaped `"` closes it; CR or LF fails it, U+2028 and
    U+2029 don't, but a backslash before any of the four line terminators (`.`) or at the end
    fails it. No unit starts with `"`, so giving units back can't help. Memoized on the whole
    text (`smali-string-double`).
  - `'(?:[^\r\n\\']|\\(?:.|u[\da-fA-F]{4}))'`: exactly one unit. `\u` is first taken as `\` +
    any character, and only when no `'` follows that, as `\u` + four hex digits: `'\u'` and
    `'A'` are both strings, `'\u004'` is not, `''` and `'''` are none.
  - The first `"` or `'` (whichever comes first, by lookup) that starts a closed string wins.
- `class-name`
  (`(^|[^L])L(?:(?:\w+|`[^`\r\n]*`)\/)_(?:[\w$]+|`[^`\r\n]_`)(?=\s*;)`): the segment loop
  takes every segment it can (each segment's end is fixed: `\w+` can only give back word
  characters, a backticked name can't give back past its backtick). Giving a segment back makes
  the last part start where that segment started and end where it did, at its `/`, where the
  lookahead fails; so only the full loop counts. `\w` in segments but `[\w$]` in the last part:
  `La$b/c;` is no class name at `L` (the `$` stops the segment, the last part ends at `/`), and
  `La/b$/c;` neither. `LL…` is never a start after another `L`. `LFoo ;`, `LFoo ;` and
  `LFoo\n;` are class names (`\s*` crosses line breaks).
  - inside: `(^L|\/)(?:[\w$]+|`…`)$` must reach the token's end (no `m` flag), so ours starts
    from the last `[\w$]` run or from the backtick before the last one; `^(L)(?:segment)+` is the
    namespace (with `/` as punctuation), `^L` the builtin.
- `builtin`: `([();\[])[BCDFIJSVZ]+` (the whole run) and `([\w$>]:)[BCDFIJSVZ]` (one letter).
- `keyword`: `(\.end\s+)[\w-]+` (`\s+` across lines: `.end\n field-x`), then directives
  `(^|[^\w.-])\.(?!\d)[\w-]+` (`.1`, `a.b`, `..x` are none), then the modifiers with
  `(?![\w.-])`: no modifier is the start of another, so at most one fits at a position.
- `function` (`(^|[^\w.-])(?:\w+|<[\w$-]+>)(?=\()`): either run counts only at its longest (`f (`
  is none).
- `field` (`[\w$]+(?=:)`, no lookbehind): every start in a run ends at the run's end, so the
  match starts at `from` when `from` is inside a run followed by `:`.
- `register`, `boolean`: `(^|[^\w.-])…(?![\w.-])` (`v10`, `v0.`, `xv0`, `truex` are none).
- `number` (`i` flag, without `u`): the lookbehind also refuses `/` (`const/4`). Every way the
  regex tries is written out in its order (runs longest first, optional parts first): the `-`
  (without it no alternative could start at a `-`), `NAN`, `INFINITY`, hex with `.` and a `p`
  exponent, decimal with `.` and an `e` exponent, then `[dflst]?(?![\w.-])`, given back when the
  lookahead fails after it (`1d` is a number, `1dx` none). ASCII folding only: `İnfinity`
  (U+0130 lower-cases to `i` + a dot) and `1ſ` (U+017F upper-cases to `S`) are no numbers.
- `label` (`(:)\w+`), `operator` (`->|\.\.|[\[=]`), `punctuation`.

## Planted bugs

Each bug was planted alone in a copy of `smali.ts` (saved before, restored with `cp`, checked with
`cmp`), and `test/parity/smali.test.ts` run:

| Bug                                                                                         | Caught by                                                                     |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `'\u…'`: `\u` taken as `\u` + four hex digits without trying `\` + `.` first (backtracking) | survived at first; after adding `'\u'`, `'\u''`, `'\uu'`: `string[0]`, tokens |
| class-name: the `[^L]` lookbehind character allowed one before `from` (lookbehind edge)     | `class-name[0]`                                                               |
| `"…"`: a backslash before U+2028/U+2029 taken as an escape (escape rule)                    | `string[0]`, random tokens (three suites)                                     |
| number: case folded with `toLowerCase` (`İ` → `i`; case folding)                            | survived at first; after adding `İnfinity`, `İNFINITY`: `number[0]`, tokens   |
| backticked names stopping at U+2028 too (line terminators: only CR and LF stop them)        | `class-name[0]`, random tokens with other whitespace, long random input       |
| number: `[dflst]` kept without its lookahead (backtracking the optional suffix)             | `number[0]`, random tokens (three suites)                                     |
| `wordDollarRunEnd` sharing the `smali-word-run` memo with `wordRunEnd` (memo names)         | survived at first (review); after adding the long-run pieces: random tokens   |

The memo plant survived because no piece made a run long enough to be recorded: a run's first
64 characters are scanned inline (`RUN_INLINE`) and its memo records only after 64 more steps, on
texts of 256 characters or more. The `LONG` pieces in `test/parity/smali-pieces.ts` (200-character
`\w`, `[\w$]` and backticked runs, e.g. `L` + 200 `a` + `$b;`, where a `\w` run recorded at the
`$` would end the last part's `[\w$]` run there) now reach the memos in every random suite.

Two more plants survived and are equivalent: run ends and backticked-name ends memoized on the
whole text and not clipped to the fragment. A run (`\w`, `[\w$]`) can't go past a fragment's end,
since the token after it starts with `#`, `"` or `'`; a backticked name's closing backtick found past
the fragment leaves the lookahead or the `/` reading past the fragment's end, where `at()` gives
-1 and the match fails as it should. The clipping is kept for clarity.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) finds nothing above 8x (669
inputs). Probed by hand at 16k → 64k characters (CPU ms, best of three); Prism is quadratic on
these, ours linear (all four are in `test/parity/smali.test.ts`):

| Unit repeated | Prism       | Ours     | Why Prism is quadratic                                        |
| ------------- | ----------- | -------- | ------------------------------------------------------------- |
| `La/a/`       | 150 → 2,403 | 18 → 77  | the segment loop from every `L` runs to the end, finds no `;` |
| `aLa/`        | 166 → 2,438 | 26 → 96  | the same, the `L`s inside word runs                           |
| `La$`         | 498 → 7,510 | 8.2 → 37 | the last part `[\w$]+` from every `L` runs to the end         |
| `a$a$L`       | 386 → 6,301 | 4.9 → 24 | the same                                                      |

On a second run with the machine under load (load average 30), the search reported 12 inputs
between 8.2x and 9.7x at 6 ms (`{`, `)`, `,`, `(Landroid/os/Bundle;)V.1`, `1dx:Q`, …; Prism 4x
to 11x on the same). Measured again at 16k → 64k → 256k they grow like Prism (`{`: ours
3.5 → 16 → 96, Prism 2.1 → 10 → 84; `(Landroid/os/Bundle;)V.1`: 3.4 → 16 → 102, Prism 1.7 → 7.4 →
76; `1dx:Q`: 2.8 → 11 → 64, Prism 1.4 → 6.1 → 47): token-heavy inputs where garbage collection
grows the time a little faster than linear in both. Timer noise at 6 ms, not superlinear matchers.

A third run under the same load reported three others (`"\n"` repeated at 12.6x, 14 ms;
``L`a b`;'a'``; a line of `iget`): at 16k → 64k → 256k, `"\n"` is ours 2.7 → 16 → 73, Prism
1.6 → 7.3 → 49, and ``L`a b`;'a'`` ours 1.8 → 9.3 → 79, Prism 2.2 → 11 → 60: linear like
Prism. The search's picks change from run to run on a loaded machine; none of them repeats.

Ours memoizes the segment loop (on the fragment: a segment needs its `/` inside it) and the runs
and backticked names (on the whole text, mapped back). Mixed openers and fragment cutters probed
by hand are linear in both (16k → 64k, ours / Prism): `"#` 0.4→1.2 / 0.0→0.1, `"\\"` 1.5→8.8 /
0.7→5.0, `'\'` 2.3→9.0 / 0.9→3.6, `"'` 1.3→6.6 / 1.7→3.8, `L`` ` 2.5→10 / 0.3→1.0, `La/'a'`-style
units with strings cutting the fragments (`La/a/'a'` 2.1→9.5 / 0.8→3.0, `La$'a'` 2.3→9.5 /
0.9→3.8), class names cutting them (`La/La;` 4.0→35→175 at 256k / 2.1→32→161, `La$La;`
2.7→21→117 / 1.6→27→127: both about 5x per 4x from 64k on, garbage collection of the many
tokens). There is no rematch cascade (`string` is the only greedy pattern).

## Speed

`check-language`: `{"language":"smali","files":146,"chars":896390,"coldMs":{"ours":113.9,"prism":66.6},"warmMs":{"ours":56,"prism":39},"warmRatio":1.44}`.
On inputs where nothing matches (`L`` ` repeated, `<$`, `0x1.`), ours is several times slower
than Prism in absolute terms (a few ms at 64k): every matcher is a JavaScript loop where Prism
runs a native regex search that fails fast. Linear in both.

Segment chains without a `;` (a review note: `La/` repeated) are linear but cost more per
character: every `L` runs the segment loop for up to 64 segments before the memo is looked up
(`memoized`'s threshold), one run per segment. The runs are now scanned inline for their first
64 characters instead of through the memo handle (`runEnd`), which halved the time. Best of three
at 4k → 16k → 64k characters, load average 29 (ms, before → after; Prism at 4k and 16k):

| Unit repeated | Before            | After             | Prism      |
| ------------- | ----------------- | ----------------- | ---------- |
| `La/`         | 7.2 → 21.7 → 97.8 | 3.0 → 11.5 → 46.6 | 12.3 → 213 |
| `aLa/`        | 4.2 → 18.1 → 75.4 | 2.6 → 9.6 → 34.6  | 9.6 → 148  |
| `La/a/`       | 3.4 → 15.3 → 59.2 | 1.8 → 7.4 → 32.8  | 7.8 → 124  |

Warm, ours is faster than Prism from 4k characters on these; the review's 3 to 5x slower below
8k was measured before this change.

## Corpus

No RosettaCode language maps to `smali`. Real code: 129 GitHub files from `test/corpus/github.json`
(decompiled Android apps and smali tooling), Prism's fixtures, and 6 local files in
`test/corpus/smali.txt` (nvim-treesitter's smali tests and nvim-treesitter-context's sample,
deduplicated by content: the only smali files on this machine).

## For a reviewer

- `number`'s backtracking is written out by hand (`mantissaThenRest`, `exponentThenSuffix`,
  `suffixEnd`); most of the back-off paths can't change the result (a shorter run leaves a
  `[\w.-]` character before the lookahead), but they are tried in the regex's order anyway.
- `innerClassName` (inside `class-name`) is computed from the text's end backwards; it is only
  ever run on class-name tokens, but the suite checks it on random input too.
