# APL

`src/languages/apl.ts`, from `prism-apl.js` as Obsidian loads it. No other component changes it,
it has no hook and no other language inside it. The effective grammar
(`scripts/dump-grammar.ts apl 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment`, `string` (greedy), `number` (`i`), `statement`, `system-function` (`i`, alias
`function`), `constant`, `function`, `monadic-operator` and `dyadic-operator` (alias
`operator`), `assignment` (alias `keyword`), `punctuation`, `dfn` (alias `builtin`). No
lookbehinds and no inside grammars. The only shared file that changed is `registry.ts`, which is
generated.

## Prism quirks reproduced

- **`comment`** (`(?:⍝|#[! ]).*$`, `m`): `#` starts a comment only when a `!` or a plain space
  (U+0020, not a tab or U+00A0) follows it. Otherwise `#` is a `constant`. `.*` stops at every
  line terminator, U+2028 and U+2029 included. The pattern isn't greedy, so a string swallows a
  comment it overlaps (`'⍝'` is a string).
- **`string`** (`'(?:[^'\r\n]|'')*'`, greedy): `''` inside a string is a doubled quote. Only
  `\r` and `\n` end the body, so a string can span U+2028. When the line ends before a lone
  closing quote, the loop gives back its last `''` pair and that pair's first quote closes the
  string: `'a''b` (unclosed) is the string `'a'` followed by `'b`. `''''` is one string (an
  opening quote, one `''` pair, a closing quote). A string with no quote before the line's end is no match,
  and the next start is past that line end.
- **`number`**:
  `¯?(?:\d*\.?\b\d+(?:e[+¯]?\d+)?|¯|∞)(?:j¯?(?:(?:\d+(?:\.\d+)?|\.\d+)(?:e[+¯]?\d+)?|¯|∞))?`
  with `i`. Nothing comes after it, so the first choice that succeeds wins. The backtracking that
  matters is in `\d*\.?\b\d+`. The `\b` holds after a dot, or at the run's start after a
  non-word character, and never inside a run of digits. So `a1.5` has the number `1.5` (the
  `\b` comes after the dot), `a1` and `_2` have none, and `1.` is `1` followed by a
  `dyadic-operator` `.`. `¯` and `∞` are numbers on their own, as are `¯¯` and `¯∞`. In the
  imaginary part, `j¯` with nothing valid after the `¯` keeps the `¯` as the part, so `1j¯x`
  is `1j¯`. `1e` and `1e+` back off to `1`. `-` is never a sign: it is a `function`. Without
  `u`, `i` folds only ASCII `e`/`E` and `j`/`J` (the Kelvin sign and U+0130 don't fold).
- **`statement`** (`:[A-Z][a-z][A-Za-z]*\b`, case-sensitive): the letters can't give back
  usefully, so the run of letters has to end at a non-word character: `:Ab1` and `:Ab_` are no
  statement (a `dfn` `:` and text), `:AB` neither (second letter lower case).
  `:Abc:Def` is two statements.
- **`system-function`** (`⎕[A-Z]+`, `i`): ASCII letters of either case only (`⎕ſ` and `⎕K`
  with a Kelvin sign are a `constant` `⎕` and text).

## Planted bugs (recipe step 5)

Each one was planted on its own in a saved copy of the module and then restored with `cp`. All
were caught:

| Bug                                                                              | Caught by                                                      |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| string: no give-back of the last `''` pair at the line's end (backtracking)      | `string[0]`, random input (all three)                          |
| string: `''` closes instead of doubling (escape rule)                            | `string[0]`, random input (all three), real files              |
| string body stops at U+2028 / U+2029 too (line terminator)                       | `string[0]`, random input (all three)                          |
| number: the `\b` before a digit run ignores `_` and digits (boundary edge)       | `number[0]`, random input (all three), real files              |
| number: `j` lower case only (case folding)                                       | `number[0]`, random input (all three), real files              |
| number: `j¯` with no valid part after the `¯` backs off to no `j` (backtracking) | `number[0]`, random input (all three)                          |
| number: the exponent accepts the Kelvin sign (case folding)                      | `number[0]`, random input (all three)                          |
| system-function folds U+017F onto `S` (case folding)                             | `system-function[0]`, `statement[0]`, random input (all three) |
| statement: first letter in either case                                           | `statement[0]`, random input (all three), real files           |
| statement: the closing `\b` ignores digits                                       | `statement[0]`, random input (all three)                       |
| comment: `#` followed by a tab starts a comment                                  | `comment[0]`, random input (all three)                         |

The U+017F plant survived at first: no piece had `ſ`. The pieces `⎕ſ`, `⎕K` (Kelvin sign),
`ſ`, `K`, `:Aſ`, `1ſ` and `1İ` were added, and the plant is caught now.

## Growth

`check-language`'s growth search: 0 of 624 inputs (618 before the case-folding pieces were added) grow faster than 8x for 4x the text.

The only greedy pattern is `string`, so the only rematches come from a string swallowing a
comment it overlaps. I probed repeat units that mix string and comment openers and unclosed
constructs by hand (built package, best of 3, ms, ours / Prism, at 4k and 16k characters). All
of them are linear in both, with the same tokens:

| Unit         | 4k        | 16k       |
| ------------ | --------- | --------- |
| `'x`         | 2.6 / 2.7 | 3.0 / 2.1 |
| `'⍝`LF       | 1.3 / 0.8 | 2.8 / 1.4 |
| `'`CR`⍝`     | 0.9 / 0.7 | 2.4 / 1.6 |
| `⍝'`LF`'`    | 0.6 / 0.5 | 3.0 / 4.1 |
| `''`LF`⍝`    | 0.8 / 0.5 | 3.2 / 2.5 |
| `'`U+2028`⍝` | 3.1 / 1.3 | 3.8 / 3.0 |
| `⎕`          | 3.4 / 2.9 | 3.2 / 2.3 |
| `1.`         | 0.9 / 0.4 | 1.1 / 0.9 |
| `:Ab`        | 0.3 / 0.1 | 0.8 / 0.6 |

Units on a single line with a comment opener (`'⍝`, `⍝'`, `'# `, `''⍝`, `'a''⍝`, `x'⍝⍝`, …)
are a single comment or string to the end of the line, and both take under 0.5 ms. At 64k and
256k characters (same format):

| Unit                                         | 64k         | 256k        |
| -------------------------------------------- | ----------- | ----------- |
| `avg←{(+⌿⍵)÷≢⍵}`LF                           | 9.4 / 9.3   | 56.3 / 43.0 |
| `life←{⊃1 ⍵ ∨.∧ 3 4 = +/ +⌿ ¯1 0 1 ∘.⊖ …}`LF | 11.7 / 10.2 | 61.2 / 53.2 |
| `⍳⍴`                                         | 10.5 / 11.0 | 79.3 / 73.4 |
| `'x`                                         | 7.0 / 5.3   | 40.6 / 35.0 |
| `'a`LF                                       | 3.8 / 0.4   | 13.8 / 1.6  |
| `⎕`                                          | 15.6 / 13.4 | 69.8 / 74.6 |
| `1.`                                         | 5.2 / 5.5   | 42.4 / 35.2 |
| `x1`                                         | 3.0 / 0.5   | 13.3 / 1.8  |
| `:Ab`                                        | 5.3 / 3.1   | 27.6 / 28.1 |

I found no input that is superlinear in either implementation, so `test/parity/apl.test.ts`
has no `growth` cases. The string matcher finds quotes and line ends by lookup
(`nextOccurrence`), so a text with no `'`, `\r` or `\n` costs no scan to the end.

## Speed

`check-language` (239 files, 56,439 characters):
`{"coldMs":{"ours":16.2,"prism":16.1},"warmMs":{"ours":3.8,"prism":4},"warmRatio":0.94}`

Symbol-dense code is as fast as Prism: the one-character classes are `oneOf` table and set
lookups.

## For a reviewer

- Two inputs are slower than Prism, though still linear. Text where no pattern matches (`x1`
  repeated) takes ours 7x Prism's time, because each pattern makes a JavaScript scan where
  Prism makes a native regex scan. Lines that each hold an unclosed string (`'a`LF) take 8x.
  Both stay under 15 ms at 256k characters. Neither was profiled further.
- The corpus is small: the corpus counts 239 files, 56k characters in all. They are RosettaCode's
  APL solutions, which are mostly a few lines each, plus Prism's 11 fixtures. There are no
  GitHub files (`test/corpus/github.json` lists none for `apl`) and no local APL files on this
  machine, so `test/corpus/apl.txt` only says so.
