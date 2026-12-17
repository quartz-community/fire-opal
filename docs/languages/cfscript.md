# cfscript

`src/languages/cfscript.ts`: prism-cfscript.js as Obsidian loads it. It extends clike
(`Prism.languages.extend('clike', …)`), replaces `comment`, `keyword` and `operator`, adds `scope`
(alias `global`) and `type` (alias `builtin`), inserts `function-variable` (alias `function`)
before `keyword` and deletes `class-name`. No hook. Prism knows it as `cfscript` and `cfc`.
Effective grammar: `scripts/dump-grammar.ts cfscript 3` (no other component changes it).

## Reused from clike

`comment[1]` (the line comment), `string`, `boolean`, `function` and `number` are clike's regexes,
and their matchers come from `clikeMatchers`. The grammar object is CFScript's own (Prism's
`comment` differs). No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **The block comment is not greedy** (clike's is): `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)` runs on the
  text between tokens, so a `/*` inside a string stays in the string, and a block comment that
  starts before a string ends at the fragment's end when unclosed (`$`). Our matcher is CFScript's
  own: it jumps from one `/*` to the next by lookup (see Growth).
- **Annotations** inside block comments: `(?:^|[^.])@[\w\.]+`, alias `punctuation`, without a
  lookbehind, so the character before the `@` is part of the token (`/* @hint */` gives the token
  ` @hint`, with the space; `\n@a` takes the line break). `^` is the start of the fragment: at the
  comment's start (impossible, it starts with `/*`) or right after a previous annotation
  (`/*@a@b*/` gives `*@a` and `@b`). `.@a` is none; `@@a` from a fragment's start is one token.
- **`function-variable`** is JavaScript's older pattern: no `#?`, no `async`, and the first
  character is `[_$a-zA-Z\xA0-\uFFFF]` without `(?!\s)`, so U+00A0, U+2028, U+3000, U+FEFF, …
  start a name (`x\u00a0y = function` gives the function name `\u00a0y`; a run of U+00A0 before
  `= function` is a run of one-character names). The rest of the name and the name after `=`
  before `=>` do exclude whitespace. The name is always the longest (a shorter one leaves a name
  character where the lookahead needs whitespace, `=` or `:`). `f == function` has none (after
  the first `=` comes `=`, not `function`).
- **Keywords** have the lookahead `(?!\s*=)`: `var = 1` has no keyword (`var` is then a plain
  word), `xml = …` falls through to `type` (`xml` is in both lists), `if ==` has none either.
- **Operators**: `++ -- && || :: =>`, then `!==` / `===`, then one of `-+*/%&|^!=<>` with an
  optional `=`, `?` with an optional `.` or `:`, and `:`. So `+=` and `&=` are one token, `+++` is
  `++` `+`, `=>=` is `=>` `=`, `:` is always an operator (never punctuation, though `punctuation`
  lists it). The word operators (`and`, `eq`, `gte`, `mod`, …) are case-sensitive: `AND` is none.

## Planted bugs

Each bug was planted alone in a copy of `cfscript.ts`, the suite
(`test/parity/cfscript.test.ts`) run, and the file restored from the copy (`cp`):

| Bug                                                                                   | Caught by                                              |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| backtracking/search: after a keyword whose `(?!\s*=)` fails, stop instead of going on | `keyword[0]`, random tokens (all four), real files     |
| lookbehind edge: block comment's lookbehind character may lie before `from`           | `comment[0]`                                           |
| escape rule: a backslash before `/*` doesn't stop the block comment                   | `comment[0]`, random tokens (all four)                 |
| whitespace rule: a name can't start with whitespace above U+009F (`isIdStart`)        | `function-variable[0]`, random tokens (all four)       |
| whitespace rule: the memoized `\s*` before `[=:]` takes only ASCII space, tab, CR, LF | `function-variable[0]`, random tokens (all four)       |
| line-terminator rule: an annotation's `[^.]` doesn't take a line break                | `comment[0] > annotation[0]`, random tokens (all four) |
| range edge: a name's first character stops below U+FFFF (`c < 0xffff`)                | `function-variable[0]`, random tokens (all four)       |
| memo: the lookahead after `=` / `:` is not memoized (the version before the fix)      | the shaped growth tests (time only; tokens alike)      |

A review then planted six more (`parensEnd` one nesting level deeper, the `spaceEnd` memo without
U+FEFF, `!>` as one operator, the annotation's lookbehind edge `>` for `>=`, the keyword's
`(?!\s*=)` with ASCII whitespace only, and the U+FFFF edge above); all but the U+FFFF edge were
caught. The pieces `\uffff = function`, `\uffff` and `x\uffff = function` now catch it.

"Random tokens (all four)" is random input, random input with other whitespace, the `cfc` alias
and long random input. The lookbehind-edge plant can't show in tokens: the block comment comes
first in the grammar, so it always runs from a fragment's start (`from` 0), where the edge doesn't
arise; the matcher test catches it.

## Growth

The first `check-language` growth search flagged 9 of 682 inputs. Three were quadratic here and
are fixed (ours / Prism, ms, repeated to the size given):

| Input    | before: 4k  | before: 16k   | after: 4k  | after: 16k  | after: 64k     |
| -------- | ----------- | ------------- | ---------- | ----------- | -------------- |
| `\u00a0` | 30.5 / 24.8 | 640.8 / 410.8 | 4.5 / 17.6 | 8.5 / 276.1 | 45.3 / 3,870.6 |
| `\u2028` | 48.1 / 50.6 | 681.7 / 677.4 | 1.7 / 24.7 | 8.0 / 594.1 | 50.8 / 9,630.5 |
| `'//'`   | 33.7 / 11.4 | 554.0 / 112.5 | 6.8 / 9.7  | 12.5 / 96.0 | 10.1 / 1,471.5 |

- **A run of whitespace above U+009F**: each character is a name for `function-variable`, whose
  lookahead `\s*` skips the rest of the run (Prism is quadratic too). The `\s*` before `[=:]` is
  now memoized (`cfscript-space`).
- **`'//'` repeated**: each string swallows the line comment that starts inside it (rematch), and
  the non-greedy block comment runs again on the rest of the text. clike's matcher steps from
  one `/` to the next (fine where the pattern is greedy and runs once); CFScript's jumps from one
  `/*` to the next with `nextOccurrence`, which looks up in the whole text's table.

The other six were noise or linear on a second look (`1e5`: ours 1.5 / 1.1 / 8.1 ms at 4k / 16k
/ 64k, Prism 11.5 / 266 / 4,401 ms, quadratic in Prism's `function-variable`, which tries every
position of one long word; `f = function(a) {}`: ours 2.3 / 3.6 / 13.3 ms, Prism 0.6 / 2.3 /
12.8 ms; `/*@a*/>=}`: ours 2.7 / 3.7 / 18.4 ms, Prism 2.0 / 2.2 / 23.6 ms).

Probed by hand at 4k and 16k (ours / Prism), all linear: openers of different kinds mixed
(`"'`, `'"`, `"/*`, `'//`, `/*'`, `//"`, `"//"; `, `'/*'`, `/*"a"*/`, `"'//`, `'"//`, `'//'f=function`),
unclosed constructs (`'a\n`, `"//\n`, `'/*\n`, `/* @a '`, `/*@`, `\/*`), `function-variable`
lookaheads that fail late (`f = (`, `f = ((`, `f=(a)'`, `f='=>'`, `x:\u00a0`, `f=\u00a0`). E.g.
`'//` 1.7 / 50.6 ms and `"'//` 2.7 / 69.2 ms at 16k (Prism quadratic, ours linear).

A later `check-language` growth search flagged 2 of 689 inputs (the final run: 0), both linear at larger sizes
(ours / Prism, ms): `f(` 3.8 / 1.8, 3.8 / 2.6, 14.0 / 17.5, 128.4 / 83.9 at 4k / 16k / 64k /
256k, and ours alone 19.4 / 106.3 / 287.3 at 64k / 256k / 1M (clike's own: 15.8 / 64.9 / 265.0:
a token per character pair, the collector decides); `>` + 70 spaces + `= function\r\n`: 1.4 /
0.3, 1.8 / 0.6, 3.8 / 1.2, 11.3 / 4.2 at 4k / 16k / 64k / 256k.

A review found a fourth quadratic input, not one unit repeated: a run of U+00A0 (each a
one-character name) before one `=` or `:` whose lookahead scans far. The `\s*` before `[=:]` was
memoized, but everything after the `=` (the `\s*`, the parameter list, the name, the `\s*` before
`=>`) was scanned again for every name in the run. It doesn't depend on the name, so it is now
memoized per position after the `=` / `:` (`cfscript-value`). Tokens matched Prism's before and
after. Ours / Prism, ms, at n = 4k / 16k / 64k (the reviewer's measurements before; ours after, one
run each, single process):

| Input (A = U+00A0)    | before                                 | after (ours)       |
| --------------------- | -------------------------------------- | ------------------ |
| A^n `=` spaces^n `x`  | 55.7 / 45.2, 343 / 559, 8,140 / 15,260 | 6.6 / 20.6 / 73.8  |
| A^n `=(` `a`^n `)`    | 44.6 / 86.6, 605 / 628, 8,107 / 17,641 | 5.7 / 23.6 / 80.4  |
| A^n `=b` spaces^n `x` | 40.6 / 16.2, 714 / 247, 8,600 / 5,854  | 5.0 / 27.3 / 108.2 |

Rematch cascades and unclosed or repeated constructs the review probed were linear here, several
of them quadratic in Prism (`"//'` 5.8 ms ours / 97 ms Prism at 16k, `"a\\` 13 / 248 ms,
`'*/'/*` 3.8 / 31 ms).

The `check-language` run after that fix flagged `f = ((a)) =>'//'/**/` (ours 11.4x, Prism 13.5x for
4x the text). It is quadratic in Prism's algorithm itself, as Prism is, and the core of it is
`'//'/**/` repeated on one line (ours, ms: 150 / 3,343 at 8k / 32k): the block comments come
first, the line comment in the first string swallows every token to the end of the line, the
string then swallows that comment, and the rematch after the string reaches the end of the text,
so every `/**/` after it is made again, for each string in turn. The tokens made grow with the
square of the text, so no matcher change helps (like JSON's `/*/*"a` in AGENTS.md's known cases).
`f = ((a)) =>'//'/**/` (ours / Prism, ms): 7.1 / 9.1, 89.4 / 69.2, 1,671 / 1,211 at 4k / 16k /
64k; ours 44,691 at 256k.

`test/parity/cfscript.test.ts` has `growth()` cases for the three fixed inputs and three more
where Prism is quadratic (`'/*'`, `"'//`, `1e5`), and shaped growth tests (with Prism's tokens at
small sizes) for the run of names before `=` / `:`. No input is known where ours is superlinear
and Prism is not; the one quadratic input known here is Prism's own rematch cascade (above).

## Speed

From `check-language` (156 files, 1.37M characters; same process, alternating):
`{"coldMs":{"ours":168.2,"prism":110.8},"warmMs":{"ours":76.9,"prism":68.5},"warmRatio":1.12}`
(after the review fix; before it 1.05 to 1.08).

## For a reviewer

- Real code: the 150 GitHub files `test/corpus/github.json` lists for cfscript (all `.cfc`, from
  17 repositories: framework-one, farcrycore, cfsimplicity, …; 72 of them are tag-based CFML
  components, `<cfcomponent>`, which test less but still test parity) and
  Prism's 6 fixtures. RosettaCode has a ColdFusion category, but `test/corpus/rosetta.json` maps
  no cfscript to it (much of it is tag-based CFML anyway); no CFML files on this machine
  (`*.cfc`, `*.cfm`, `*.cfml`, `*.cfs` under `/nix/store`, `/usr/share`, `~`), so
  `test/corpus/cfscript.txt` only says so.
- `function-variable` is CFScript's own matcher (not `jsMatchers.functionVariable`): the patterns
  differ in `#?`, `async` and the first character's `(?!\s)`.
