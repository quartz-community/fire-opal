# IEC 61131-3 Structured Text

`src/languages/iecst.ts`, from `prism-iecst.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (two greedy patterns: block, line), `string` (greedy),
`keyword` (two lists), `class-name`, `address` (alias `symbol`), `number`, `boolean`,
`operator`, `function`, `punctuation`. No pattern has an `inside` grammar.

## Prism quirks reproduced

- **Three block comments, unclosed to the end**: `/* */`, `(* *)` and `{ }` (CODESYS pragmas such
  as `{attribute 'x'}` are comments), each lazily to its first closer or, failing that, to the end
  of the text (`$` without `m`). Every opener not after a backslash is a match. The closer is
  searched after the opener: `/*/` and `(*)` are unclosed.
- **Lookbehinds** `(^|[^\\])` and `(^|[^\\:])`: the character before the opener has to be at
  `from` or later (`^` only at 0). A `//` after `:` is no comment (`http://x`), but in `://` the
  second `/` starts `//` at the next position when a third `/` follows (`:///`).
- **Strings**: `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1`. A backslash escapes anything,
  `\` + `\r\n` as a whole (else the `\n` would end the string); only `\r` and `\n` end a string,
  not U+2028/U+2029. The loop's choices exclude each other, so no backtracking changes the
  result. IEC's own `$'` escape isn't known to Prism: `'it$'s'` is the string `'it$'` then `s`
  and an unclosed `'`.
- **Case**: only `keyword[0]` (the block keywords `PROGRAM`, `VAR_INPUT`, `END_…`) and `number`
  and `function` have `i` (without `u`: ASCII folding only). `keyword[1]` (`IF`, `THEN`, …),
  `class-name`, `boolean` and the word operators are case-sensitive: `if` is no keyword, `int`
  no class name, `true` no boolean.
- **Word lists**: every `\b(?:…)\b` list is of `\w` words, so a match is a whole listed word, in
  any order of alternatives (`FUNCTION_BLOCK`/`FUNCTION`, `VAR_INPUT`/`VAR`, `INITIAL_STEP`).
- **Numbers**, four alternatives tried in order at each position:
  - `16#`, `2#`, `0x` with their digits need a `\b` after the whole run (`16#1G` and `2#12` are
    not these; `16` then becomes a decimal number);
  - `D#`, `DT#`, `T#`, `TOD#` (any case) take `[\d_shmd:]*` (any case);
  - `\b[A-Z]*#[\d.,_]*`: letters then `#` (`INT#5`, `REAL#1.5,2`), or `#` alone right after a word
    character (`x1#` has the number `#`, as `1` is no `\b` start there);
  - decimals: `1.` keeps its `.`, `\B\.\d+` needs no word character before the `.` (`a.5` is `a`,
    `.`, `5`), and an exponent without digits is given back (`1e+` is `1`).
- **Operators**: `S?R?:?=>?` has no `\b`, so `S`/`R` inside a word start an operator before `=`:
  `VARS:=` has the operator `S:=`, `SR:=` is one operator. `:` alone is an operator too (there is
  no `:` punctuation).
- **Function**: the name is a whole word (giving `\w*` back leaves a word character where `\s*\(`
  would start), then any `\s` (U+00A0, U+2028) and `(`; a name starting with a digit is none.

## How it is fast

- **Block comment openers in a table**: for a text of 256 characters or more (inside a
  tokenize), one pass lists every opener not after a backslash (`/*`, `(*`, `{`), and each
  search is a binary search; the closer is looked up (`nextOccurrence`). Kept for the last text,
  by value. Three `nextOccurrence` lookups per search before it: 64k characters of `"x/*/`,
  7.0 s before, 5.9 s after.
- **Line comments** end by lookup (`nextLineEnd`), their `//` by `nextOccurrence`.
- **Strings**: the quotes by `nextOccurrence`; the body scan is memoized per quote kind
  (`iecst-string-double`, `iecst-string-single`): `"\"\"\"…` unclosed on one line is linear.
- The other patterns aren't greedy and scan their fragment once per call.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`), all caught:

| Bug                                                                     | Caught by                                    |
| ----------------------------------------------------------------------- | -------------------------------------------- |
| number: `16#`/`2#`/`0x` run without the `\b` after it (backtracking)    | `number[0]`, random input (all three kinds)  |
| number: exponent sign kept without digits after it (backtracking)       | `number[0]`, random input (all three kinds)  |
| comment[1]: lookbehind character taken before `from` (lookbehind edge)  | `comment[1]`, random input (all three kinds) |
| comment[0]: lookbehind character taken before `from` (lookbehind edge)  | 5 tests (matcher and token level)            |
| comment[0]: escaped openers in the table (escape rule, long texts only) | random input (all three kinds)               |
| string: `\` + `\r\n` taken as two characters (escape rule)              | `string[0]`, random input (all three kinds)  |
| string: U+2028 ends a string (line-terminator rule)                     | `string[0]`, random input (all three kinds)  |
| number: `[\d_shmd:]` without upper case `SHMD` (case folding)           | `number[0]`, random input (all three kinds)  |
| operator: `S?R?:?=` only at a word start                                | 4 tests (matcher and token level)            |
| number: `#` after a word not tried as a start (the scan's skip)         | 5 tests (matcher and token level)            |
| operator: `#` missing from the first-character table                    | 5 tests (matcher and token level)            |
| function: the lookahead's `\s*` takes only ASCII spaces                 | 5 tests (matcher and token level)            |

A planted `c | 0x20` in place of `lower(c)` for a folded word's first character survives: it is
equivalent (it differs only on `_` and non-letters, and no listed word starts with one).

## Growth

`check-language`'s growth search: on the first runs 1 of 718 inputs grew faster than 8x,
`"x/*/TIME_OF_DAY` (ours 13.0x, Prism 12.6x; 16.1x against 7.5x on a second run): quadratic in
Prism too (below). The last run flagged five others at 5 to 10 ms (`:=\/*`, `'s'\/*\t`,
`if%QW2'`, `x1#NON_RETAIN_f\t(`, ` // TODO\n{attribute 'qualified_only'}`) and not that one;
measured by hand at 4k / 16k / 64k they are linear (e.g. `:=\/*` 2.4 / 6.9 / 8.9 ms), so load
on the machine.

Probed by hand (ours / Prism, ms, best of 3, at 4k / 16k / 64k characters):

| Unit    | Ours               | Prism              |
| ------- | ------------------ | ------------------ |
| `"//";` | 5.72 / 4.96 / 21.8 | 9.53 / 64.7 / 1137 |
| `'//';` | 1.23 / 2.50 / 19.6 | 3.51 / 54.6 / 1060 |
| `"{`    | 1.52 / 6.77 / 34.2 | 6.04 / 76.4 / 1075 |
| `'(*`   | 0.72 / 2.84 / 25.6 | 3.58 / 49.0 / 801  |
| `"/*`   | 1.16 / 4.98 / 26.0 | 4.83 / 59.3 / 876  |
| `"{}"`  | 1.17 / 4.56 / 22.6 | 1.70 / 20.9 / 284  |
| `"(*)`  | 2.42 / 4.07 / 23.9 | 2.95 / 9.30 / 162  |
| `'"{`   | 4.55 / 5.41 / 33.6 | 6.15 / 66.5 / 1082 |
| `'//"`  | 6.44 / 3.33 / 27.8 | 8.21 / 75.3 / 1082 |
| `"/*" ` | 0.99 / 2.85 / 25.7 | 3.44 / 49.6 / 843  |
| `'x{}`  | 3.12 / 4.95 / 27.8 | 4.29 / 13.7 / 185  |
| `"x/*/` | 25.4 / 344 / 5856  | 17.6 / 214 / 4987  |
| `'x/*/` | 22.9 / 303 / 5142  | 18.5 / 201 / 4102  |
| `"x(*)` | 20.3 / 296 / 6118  | 13.7 / 288 / 4612  |
| `'x(*)` | 11.9 / 240 / 5674  | 8.97 / 153 / 3756  |

Also linear for both: `"x`, `'a`, `\\"`, `\\{`, `"\\{`, `://`, `"\n`, `"(*//`, `//"\n'`,
`a a `, `f `, `x1#`, `x:=1;`, `16#FF `, `T#1s `, `%IX0.1 `, and real statements.

The first eleven are quadratic in Prism only (a string swallows a comment that starts inside it,
and the comment is matched again on the rest); they are in `iecst.test.ts`'s growth block.

**Quadratic in both**: `"x/*/`, `'x/*/`, `"x(*)`, `'x(*)` repeated (and the growth search's
`"x/*/TIME_OF_DAY`). Each string closes inside a block comment whose closer lies in the next
string, so every string swallows a comment and leaves its tail, where the comment pattern finds
the next opener, whose comment swallows the next comment, and so on to the end of the text: each
string match starts a cascade over the rest of the text (Prism's rematch cascade, the same in our
engine). Ours is 1.2 to 1.5x Prism's time there; the profile is mostly the engine's
`matchGrammar` (shared), not the matchers. Making it linear would need a single-pass stage that
reproduces the cascade's result.

## Speed

From the final `check-language` (157 corpus files, 783,270 characters):
`warmMs {"ours":61.9,"prism":37.9}`, ratio 1.64; cold 150.1 ms against 113.8 ms. An earlier
run on a loaded machine gave 79 against 53.4 (1.48): the ratio moves between about 1.5 and 1.7.
The growth search's final run: 0 of 718 inputs grow faster than 8x.

The first version was 1.69, then 2.09 on another run: the word lists sliced and lower-cased
every word, and `number` and `operator` tried every position. Word lists now look a word up by
first character and length and compare in place, `number` skips the inside of words (every
alternative needs a `\b` there), and `operator` skips characters no operator starts with.

## For a reviewer

- The opener table (`openers`) is module state: the last text (by value) and its table. It holds
  one string alive until the next IEC ST text of 256 characters or more is tokenized.
- The corpus is thin in real Structured Text: of `test/corpus/github.json`'s 150 `.st` files only
  21 are IEC ST (PLC-lang/rusty, imkishan96/Inverted_Pendulum,
  WengerAG/structured-text-utilities); the rest are Smalltalk (same extension). RosettaCode has
  no Structured Text and no IEC ST file exists on this machine, so `test/corpus/iecst.txt` lists
  none. Prism's 7 fixtures are included. Parity holds on the Smalltalk files too, which still test
  something (quotes, comments in `"…"`, `:=`).
