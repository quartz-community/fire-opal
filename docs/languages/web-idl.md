# Web IDL

`src/languages/web-idl.ts`: prism-web-idl.js. Obsidian's effective grammar
(`npx tsx scripts/dump-grammar.ts web-idl 3`) is the file's grammar unchanged: 9 token types, 17
patterns, no hook. `webidl` is an alias. The types inside `class-name` tokens are tokenized with
`typeInside`: prism-web-idl.js's grammar without `class-name`, holding the same pattern objects
(ours too). Only `comment` and `string` are greedy.

## How the patterns are reproduced

Prism builds most patterns from two pieces:

- ID = `(?:\B-|\b_|\b)[A-Za-z][\w-]*(?![\w-])`
- TYPE = `(?:\b(?:unsigned\s+)?long\s+long(?![\w-])|\b(?:unrestricted|unsigned)\s+[a-z]+(?![\w-])|(?!(?:unrestricted|unsigned)\b)ID(?:\s*<(?:[^<>]|<[^<>]*>)*>)?)(?:\s*\?)?`

| Pattern                         | Regex (shortened)                                                                     | Here                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `comment`                       | `\/\/.*\|\/\*[\s\S]*?\*\/` (greedy)                                                   | `/` by lookup; line end, `*/` by lookup; after an unclosed `/*` only `//` |
| `string`                        | `"[^"]*"` (greedy)                                                                    | two quotes by lookup                                                      |
| `namespace`, `class-name[7]`    | `(\bnamespace\s+)ID`, `(\b(?:implements\|includes)\s+)ID`                             | `afterKeyword` (`indexOf` per keyword, `\b` before), `spacesThenId`       |
| `class-name[0]`                 | `(^\|[^\w-])(?:iterable\|maplike\|setlike)\s*<…>`                                     | `collection`, `genericEnd`                                                |
| `class-name[1]`, `[2]`, `[3]`   | `(\b(?:attribute\|…)\s+)TYPE` and the like                                            | `typeEnd` with its first choice                                           |
| `class-name[4]`                 | `(\b(?:…\|interface(?:\s+mixin)?)\s+)(?!(?:interface\|mixin)\b)ID`                    | `mixin` first, then without                                               |
| `class-name[5]`                 | `(:\s*)ID`                                                                            | `:` by `indexOf`                                                          |
| `class-name[6]`                 | `ID(?=\s+(?:implements\|includes)\b)`                                                 | `idRuns`: decided once per run of `[\w-]`                                 |
| `class-name[8]`                 | `TYPE(?=\s*(?:\.{3}\s*)?ID\s*[(),;=])`                                                | `typeBeforeName`: TYPE's choices in backtracking order, once per run      |
| `builtin`, `keyword`, `boolean` | `\b(?:…)\b`                                                                           | `words`                                                                   |
| `number`                        | `(^\|[^\w-])-?(?:0x…\|(?:\d+(?:\.\d*)?\|\.\d+)(?:e…)?\|NaN\|Infinity)(?![\w-])` (`i`) | `numberEnd`                                                               |

An ID's `[\w-]*` never gives back (the `(?![\w-])` after it would fail), so every ID that starts
inside a run of `[\w-]` ends where the run ends. TYPE's choices, in the order the regex tries them:
the `long long` alternative, the `unsigned`/`unrestricted` alternative, then the ID with its
generic part, then without; each with `\s*\?` first, then without. Only `class-name[8]` has
something after TYPE that can fail (its lookahead), so only there are the later choices reached;
whether the ID alternative's choices pass depends only on where the run ends, so they are decided
once per run, and the first two alternatives only start at `u` and `l`. The generic part's loop
has no choices (no element starts with `>`, a nested pair ends at its `>`): it ends at its first
`>` or fails.

## Prism's behaviour reproduced

- **IDs start inside words with hyphens**: `\B-` needs a non-word character before the `-`, which
  can be another `-` (`a--b` has the ID `-b`, and `b` after `a-` is an ID of its own).
- **`unsigned`/`unrestricted` block the ID alternative** only before a `\b`: `unsignedx` is an
  ID; `unsigned-x` is no type at its `u` (the `\b` holds before `-`), but `x` is.
- **`unsigned Long`** is no type (`[a-z]+` without `i`), and neither is `unsigned` as an ID.
- **`interface mixin mixin X`**, `interface mixin;`: no class name (the negative lookahead after
  both ways); `interface mixinX Y` gives `mixinX`.
- **Numbers back off**: `1.5x` is `1` (the fraction gives back all its digits, then `.` passes
  the `(?![\w-])`), `1.e5` is a number, `1e5x` and `0x1g` are none; `i` folds ASCII only
  (`nan`, `INFINITY`, `0XaB`). The lookbehind excludes `-` too: `a-1` has no number.
- **Type ending in `?`**: `Foo? bar;` tries the `?` first; `typedef (A or B)? T` has no type
  after `typedef` (the `(`).

## Planted bugs

One at a time, from a saved copy, restored with `cp` (`cmp` checked). All caught:

| Planted                                                            | Caught by                                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Number: fraction never given back (`1.5x` → nothing; backtracking) | `number[0]`, `class-name[0] > number[0]`, token comparisons        |
| Number lookbehind may start before `from` (lookbehind edge)        | `number[0]`, `class-name[0] > number[0]`                           |
| TYPE: no `?` tried before `?` (backtracking order)                 | `class-name[1]`, `[2]`, `[3]`, token comparisons, real files       |
| `NaN` case-sensitive (case folding)                                | `number[0]`, token comparisons, real files                         |
| Line comment ends at `\n` only (line terminators)                  | `comment[0]`, `class-name[0] > number[0]`, token comparisons       |
| `interface mixin` never tried first                                | `class-name[4]`, token comparisons, real files                     |
| ID: `\B-` accepts a word character before the `-`                  | `class-name[3]`, `[6]`, `[8]`, token comparisons                   |
| `class-name[8]`'s per-run decision never refreshed                 | `class-name[8]`, token comparisons, real files                     |
| `\b` before a class name's keyword left out                        | `namespace[0]`, `class-name[1]` to `[4]`, `[7]`, token comparisons |
| `unsigned [a-z]+` takes upper case                                 | `class-name[1]`, `[3]`, `[8]`, token comparisons                   |

Equivalent, not planted: in `class-name[8]` the order of the `?` and generic choices doesn't
matter (TYPE without its `?` or generic is followed by `?` or `<`, where the lookahead's ID can't
start), so only the first-choice patterns can tell it, and they do.

## Growth

`check-language`'s growth search flagged 2 of 594 inputs (`:true1.` 12x, `-Foo -bar( constructor`
8.1x, at 7 to 8 ms); measured again at 16k, 64k, 256k and 1M characters both grow 4x to 5x per
4x (`:true1.`: 48 → 234 ms from 256k to 1M): noise.

Prism is quadratic on these, ours linear (CPU time, best of three; each is a `growth()` case and
in `CASCADES` in `test/parity/web-idl.test.ts`):

| Repeated | Prism 4k → 16k → 64k   | Ours 4k → 16k → 64k | Why Prism grows                                           |
| -------- | ---------------------- | ------------------- | --------------------------------------------------------- |
| `-a`     | 36 ms → 514 ms → 7.7 s | 1.5 → 4.6 → 24 ms   | every ID start in a run of `[\w-]` rescans it to its end  |
| `a-a-`   | 29 ms → 468 ms → 7.9 s | 1.0 → 3.9 → 17 ms   | the same                                                  |
| `"a//"`  | 1.0 → 12.8 → 189 ms    | 0.3 → 1.4 → 5.9 ms  | strings swallow line comments; the rest is searched again |
| `"/*`    | 6.6 → 11 → 164 ms      | 8.6 → 2.8 → 8.3 ms  | an unclosed `/*` is retried at each later `/`             |
| `/*"`    | 0.8 → 10.6 → 164 ms    | 0.5 → 2.0 → 9.4 ms  | the same                                                  |
| `"//"/*` | 1.3 → 16 → 240 ms      | 0.8 → 2.9 → 13 ms   | both                                                      |

Ours alone was quadratic on `partial interface Window {`, `dictionary `, `getter any
item(unsigned long index);` and the like (12x per 4x in the growth search, Prism 3.9x) after the
first speed fix: the keyword-led class names searched each keyword with `indexOf`, and a keyword
that doesn't occur (`callback`) was searched to the end of the text again on every fragment (each
match leaves the rest of the text as a new fragment). They search with `nextOccurrence` now, which
remembers that a keyword doesn't occur: 16k → 64k → 256k of `partial interface Window {` takes
15 → 7 → 28 ms (Prism 4.7 → 2.6 ms at 16k and 64k). These are `growth()` cases too.

What keeps ours linear: IDs decided once per run of `[\w-]` (`idRuns`), the comment's `/`, line
end and `*/` by lookup, and after an unclosed `/*` only a `//` searched for (no later `/*` can
close either).

**Quadratic in ours too**: strings and block comments that overlap so that each match swallows
the start of the next. Found by an exhaustive search over units of up to three atoms from `"`,
`/*`, `*/`, `//`, `/`, a line break, `a`, `<` (512 units, 4k and 16k characters): exactly these
cycles and their rotations. Each comment `/*/""/*/` ends inside the next string's text, the string
swallows its start, and the rematch builds the next one: Prism's algorithm, not a matcher (the
profile is the engine's node walk, the matchers are lookups). Tokens equal Prism's (in
`CASCADES`). CPU time, best of two:

| Repeated | Prism 4k → 16k | Ours 4k → 16k | Ours 64k (Prism) |
| -------- | -------------- | ------------- | ---------------- |
| `"/*/"`  | 10 → 167 ms    | 18 → 344 ms   | 11.9 s (7.4 s)   |
| `/*//"`  | 9 → 115 ms     | 15 → 292 ms   | 4.9 s (2.0 s)    |
| `"/*/*`  | 18 → 142 ms    | 22 → 201 ms   |                  |
| `"/*//`  | 7 → 108 ms     | 17 → 277 ms   |                  |
| `"*/*/`  | 8 → 113 ms     | 25 → 274 ms   |                  |
| `/*"/*`  | 7 → 114 ms     | 11 → 199 ms   |                  |
| `/"/*`   | 10 → 165 ms    | 19 → 323 ms   |                  |

Ours is about 2x slower than Prism on these: the engine's rematch bookkeeping, as for the other
languages' cascades. Making them linear needs a single-pass stage that reproduces the cascade's
result (AGENTS.md, JSON's `/*/*"a`).

Other hand probes (4k to 1M characters), all linear and with Prism's tokens: `A<<c>`, `a<`,
`iterable<a<b`, `iterable<<a>`, `Foo<a<b `, `A<x> `, `attribute A<<b>`, `unsigned `,
`attribute `, `typedef `, `long long `, `: `, `x ... `, `1.5x `, `.5e`, `- `, `x"y" z(`,
`a /*b*/ c(`, `"/`, `///*⏎`.

## Speed

`check-language` (load varies on this machine):
`{"language":"web-idl","files":130,"chars":1367922,"coldMs":{"ours":183.2,"prism":132},"warmMs":{"ours":108.5,"prism":76.3},"warmRatio":1.42}`

The first version was 1.8x to 1.9x Prism warm: the six keyword-led class names each walked every
word of every fragment in JavaScript. They now find their keywords by lookup (`nextOccurrence`) (no keyword of a
list starts another, so the nearest is the only one at its position): 1.45x on `scripts/bench.ts`, 1.42x in `check-language`.
Most of what is left is the shared `words` matcher (`builtin`, two `keyword` lists, `boolean`)
and the engine.

## For a reviewer

- There is no RosettaCode Web IDL, and no Web IDL file on this machine. The corpus is 130 files:
  80 from GitHub (`test/corpus/github.json`: WICG, wasm-bindgen's weedle tests, Khronos, serulian,
  …; a few are license texts saved as `.webidl`), Prism's 11 fixtures, and 39 Microsoft IDL files
  from Wine's headers (`test/corpus/web-idl.txt`): not Web IDL, but the same family (interfaces,
  attributes, typedefs, enums, `[…]` attributes, C comments) and real text.
- `class-name[5]` (`(:\s*)ID`) and `class-name[0]` search with `indexOf` / a character loop:
  they are not greedy, so they run once per fragment.
