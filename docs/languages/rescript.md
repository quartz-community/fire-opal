# ReScript

`src/languages/rescript.ts`, from `prism-rescript.js` as Obsidian loads it (alias `res`): no other
component changes it, no hook. Token types in Obsidian's order (`scripts/dump-grammar.ts rescript
3`): `comment`, `char`, `template-string` (inserted before `string`), `string` (all four greedy),
`class-name`, `function` (lookbehind), `number` (`i` flag), `boolean`, `attr-value`, `constant`
(lookbehind), `tag` (lookbehind, `operator` inside), `keyword`, `operator`, `punctuation`.

Inside grammars:

- `template-string`: JavaScript's template string, the same regexes: `template-punctuation`
  (`^`|`$`, alias `string`), `interpolation` with `interpolation-punctuation` (`^\$\{|\}$`, alias
  **`tag`**, not JavaScript's `punctuation`) and `rest: rescript` (`dump-grammar` shows
  `rest=rescript`), then `string` (`[\s\S]+`).
- `tag`: `operator` `<|>|\/`.

Reused matchers: JavaScript's `templatePunctuation`, `interpolation`, `interpolationPunctuation`
and `everything` (`jsMatchers`; the regexes are the same). The template string's own scan
(`templateEnd`, with its interpolation and brace groups) is ReScript's own copy of JavaScript's,
with every level memoized (see "Growth"), found by lookup (`nextOccurrence`, not `indexOf`, as the
pattern is greedy). No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)` (no `m`): an unclosed `/*` runs to the end of the
  text, not of the line. `/*/` doesn't close itself (the `*/` is searched from after `/*`).
- **`char`** `'(?:[^\r\n\\]|\\(?:.|\w+))'`: any one character but \r, \n and `\` (U+2028 and `'`
  itself too: `'''` is a char); `\` and one character but a line terminator (`.`), or `\` and a
  whole word run (`'\u{1F600}'` is not a char, `'\123'` and `'\x41'` are). `'\` U+2028 `'` is
  nothing.
- **`string`**: `\` escapes anything (a \r\n pair as one), an unescaped \r or \n ends the string
  without a match (U+2028 doesn't).
- **`class-name`** `\b[A-Z]\w*|@[a-z.]*|#[A-Za-z]\w*|#\d`: `@` alone is a class name (`[a-z.]*`
  may be empty), `@Ab` is `@` only; `#1abc` is `#1`; `#_` is nothing; `aB` has no `\b` before
  `B`.
- **`function`** `[a-zA-Z]\w*(?=\()|(\.)[a-z]\w*`: no `\b`, so `_f(` gives `f` and `1f(` gives
  `f` (the first letter of a word run followed by `(`); `f (` is nothing. A `.` and a lower-case
  letter make a function token of the name after the dot (`a.b` gives `b`, `.map` gives `map`;
  `x.Y` nothing, `Y` is a class name).
- **`number`** (`i` without `u`, ASCII folding only): `0x` with no hex digit backs off to `0`;
  `0x1.` and `0x.5` are hex; `p`/`e` exponents back off when no digit follows (`1e-` is `1`);
  `[ful]{0,4}` in any case (`1full`, `1fulls` is `1full`, `0x1Fl`). `\B\.\d+`: `.5` only after a
  non-word character (in `a.5` only `5` is a number).
- **`attr-value`** `[A-Za-z]\w*(?==)`: like `function`, no `\b` (`_a=` gives `a`), `a =` is
  nothing.
- **`constant`** `(\btype\s+)[a-z]\w*`: `\s+` takes line breaks, U+00A0, U+2028; `xtype t` and
  `typex t` are nothing; `type T` is nothing (left for `class-name`).
- **`tag`** `(<)[a-z]\w*|(?:<\/)[a-z]\w*`: `<div` is a tag token `div` (the `<` is the lookbehind,
  then an `operator`), `</div` is one token `</div` whose inside gives `<` and `/` operators.
- **`operator`**: `...` but not `..`; `->` before `-`; `-.`, `+.`, `*.`, `/.`; `===`, `==`, `=>`;
  `'`, `#`, `` ` `` alone; word operators `asr land lor lsl lsr lxor mod` as whole words.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                 | Caught by                                         |
| ------------------------------------------------------------------- | ------------------------------------------------- |
| `number`: `e[+-]` without digits not given back (backtracking)      | `number[0]`, random input (all kinds), real files |
| `constant`: the `\b` before `type` dropped (lookbehind edge)        | `constant[0]`, random input (all kinds)           |
| `string`: `\` + \r\n taken as `\` + \r (escape rule)                | `string[0]`, random input (all kinds)             |
| `char`: `\` + `.` accepting line terminators (line-terminator rule) | `char[0]`, random input (all kinds)               |
| `number`: `[ful]` suffix case-sensitive (case folding)              | `number[0]`, random input (all kinds), real files |

An independent review planted nine more (`/*/` closing itself, `\B` before `.5` dropped, the `\b`
before word operators dropped, `@[a-z.]*` taking upper case, `char` rejecting U+2028/U+2029, an
empty `${}` accepted, `function`/`attr-value` starting at `_`, `constant`'s `\s+` ASCII only, the
third brace level rejecting a nested `{`); the suite caught all nine.

## Growth

Fixed (linear here; `growth()` cases in `test/parity/rescript.test.ts`): an interpolation whose
brace groups never close while its innermost groups do (`<div${a}`${a`repeated: every`{`opens a group that the next unit's`}` closes) scanned to the end of the text from every backtick.
Prism does the same (quadratic). The template body, the interpolation and the second brace level
are each memoized by position (`rescript-template`, `rescript-interpolation`,
`rescript-brace2`): scans from different openers meet at the end of an inner group. Measured
(ms, best of 3):

| Unit (repeated) | 4k: ours / Prism | 16k: ours / Prism | 64k: ours / Prism |
| --------------- | ---------------- | ----------------- | ----------------- |
| `<div${a}`${a`  | 3.1 / 2.0        | 4.0 / 20.0        | 18.9 / 306.1      |
| `${a}`${{a}`    | 1.0 / 2.0        | 4.6 / 28.1        | 25.5 / 507.8      |

Before the fix, `<div${a}`${a` at 64k took 226.5 ms here. Also linear here where Prism is
quadratic: `` `${}`/* a\n b */+ `` (an empty `${}` fails the template, which then searches the
next backtick: 64k ours 15.0 ms, Prism 149.7 ms; 256k ours 99.7 ms, Prism 3,195 ms), a growth case
too.

Prism's own rematch cascades (recorded, not fixed): the greedy `comment`, `char`,
`template-string` and `string` swallow each other (a template swallows a string's or comment's
start, the rest is rematched, the next string swallows the template's close, …). The engine runs
Prism's algorithm step for step, so these stay superlinear, as in Prism; the test file checks
their tokens (no timing test).

| Unit (repeated) | 4k: ours / Prism | 16k: ours / Prism |
| --------------- | ---------------- | ----------------- |
| `` `" ``        | 119 / 803        | 4,126 / 38,889    |
| ``"`"\n``       | 94 / 706         | 1,932 / 29,774    |
| ``"` ``         | 84 / 527         | 2,351 / 24,336    |
| ` ```" `        | 66 / 383         | 1,932 / 19,620    |
| `` `' ``        | 65 / 190         | 1,085 / 8,263     |
| ``'` ``         | 58 / 154         | 985 / 7,997       |
| `'"`            | 61 / 165         | 1,032 / 7,538     |
| `"'`            | 60 / 165         | 1,031 / 7,471     |
| `` `'" ``       | 41 / 287         | 1,165 / 12,685    |
| ``'`"``         | 40 / 274         | 924 / 13,304      |
| ``"'` ``        | 38 / 259         | 930 / 12,451      |
| `` `"/*/ ``     | 58 / 91          | 851 / 3,066       |
| ``"`/*/``       | 35 / 78          | 685 / 2,019       |
| `` `/*/ ``      | 33 / 21          | 357 / 187         |
| `"/*/`          | 17 / 11          | 321 / 180         |
| `` /*/` ``      | 17 / 11          | 327 / 179         |
| `/*/"`          | 19 / 11          | 325 / 182         |
| `` `x/*/ ``     | 12 / 9           | 221 / 207         |
| ``'`/*/``       | 12 / 9           | 220 / 127         |
| `'"/*/`         | 20 / 15          | 338 / 235         |
| ``'\abc`x/*/``  | 4.2 / 2.9        | 61 / 37           |

`` `" `` is worse than quadratic in both (4x the text, ~35x here, ~48x in Prism). Any two or
three of the openers `` ` ``, `"`, `'` repeated cascade the same way (found in review: the rows
from ``"` `` to ``"'` `` and from `"/*/` to `/*/"`, measured later, best of 2; tokens checked up
to 1000 repetitions, and every unit is in the test's `CASCADES`). Where ours
is slower (`` `/*/ ``, `"/*/`, `` /*/` ``, `/*/"`: ~1.7x to ~2x, one reviewer run measured 2.04x
for `"/*/`), the cost is the engine replaying Prism's rematches, not a scan: each rematch here
costs a little more than Prism's single regex call, and the count of rematches is Prism's.

## Speed

`scripts/check-language.ts rescript` (196 real files, 952,837 characters):

```
{"language":"rescript","files":196,"chars":952837,"coldMs":{"ours":119.5,"prism":75.7},"warmMs":{"ours":52.1,"prism":42.8},"warmRatio":1.22}
```

The growth search's one REVIEW is ``'\abc`x/*/`` (ours 17.2x, 69 ms; Prism 10.4x, 47 ms): a
rematch cascade of Prism's, in the table above. One run on a loaded machine listed a dozen more
inputs at 8.1x to 9.2x with 6 to 7 ms runs (Prism's equally noisy); each, measured again at 16k,
64k and 256k characters, grows linearly here (`"/*"`, `'\n'`, `0X1f</`, `${a}}`, `typex t#é`, …).

## For a reviewer

- Real code is thin: RosettaCode has 38 ReScript solutions, `test/corpus/github.json` 142 files,
  and this machine only 4 real `.res` files (nvim-treesitter's indent tests and nvim-ts-autotag's
  sample); 196 real files in all with Prism's fixtures.
- The template string copies JavaScript's `templateEnd`/`interpolationEnd` instead of importing
  them, to memoize the brace levels without changing `javascript.ts` (JavaScript has the same
  quadratic input; the same change would fix it there).
