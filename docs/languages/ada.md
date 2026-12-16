# Ada

`src/languages/ada.ts`, from `prism-ada.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `string`, `number` (based, then decimal), `attribute`
(alias `attr-name`), `keyword`, `boolean`, `operator`, `punctuation`, `char`, `variable`. No
pattern is greedy and none has an `inside` grammar, so there are no rematches: each matcher runs
once over each fragment between the tokens found so far.

## Prism quirks reproduced

- **Strings end only at `\r`, `\f`, `\n`.** `[^"\r\f\n]` lets U+2028, U+2029 and `\v` into a
  string (`"a b"` is one string), while `.` in `comment` and `char` stops at all four line
  terminators.
- **An unclosed string gives back its last doubled quote**: `"""x` is the string `""` (the loop
  takes `""`, finds no closing quote before the line break or the end, backtracks and closes on
  the first half of the last `""`). With no doubled quote there is no string at that quote, nor
  at any later quote on the same line (it would have been a doubled or a closing one), so the
  search continues after the line break.
- **Decimal numbers need a `\b` at the end**, and only whether the fraction (and exponent) are
  taken is backtracked: `1.5x` is the number `1` (then `.` punctuation, `5x` nothing, as
  `\b\d` never holds inside a word), `1e5x` is no number, `12x` none either. Each digit run
  (`\d(?:_?\d)*`) is always taken whole: a shorter one is followed by a word character.
  `1_` is no number at all (`_` is a word character).
- **Based numbers** (`16#FF#`, `16#F.8#E+2`) start at a word start: `x16#F#` has no based number
  (`x16` and `F` are variables). A fraction not followed by `#` is given back, and then the `#` is
  missing at the `.` (`16#A.#` is no based number: `16` decimal, `#` nothing, `A` variable).
  `E` is a hex digit inside the `#…#`, the exponent comes only after the closing `#`.
- **Case folding is ASCII only** (`i` without `u`), but this is unobservable here: every
  case-insensitive class (`[\dA-F]`, `E`, the keywords, `[a-z]`) sits between `\b`s or next to
  digits, and the non-ASCII letters that fold onto ASCII (U+017F `ſ`, U+0131 `ı`, U+212A Kelvin)
  are not `\w`, so they never sit inside a keyword (`ſome` is `ome`, a variable).
- **`attribute` (`\b'\w+`) needs a word character right before the `'`** (`X'Last`, `1'a`), and
  comes before `char`: in `T'a'` the attribute `'a` wins, `'` is left over. `''` and `'''` alone
  are nothing / a char `'''`.
- `:` alone is punctuation, `:=` an operator; `...` is `..` then `.`; `<<`/`>>` are two
  operators.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                         | Caught by                                    |
| --------------------------------------------------------------------------- | -------------------------------------------- |
| decimal: the fraction is never given back (`1.5x` no number instead of `1`) | `number[1]`, random input (all three kinds)  |
| based number: start allowed before `from` (lookbehind / `\b` edge)          | `number[0]`                                  |
| attribute: `\b` not read before `from` (lookbehind edge)                    | `attribute[0]`                               |
| string: `\f` allowed in a string (class rule)                               | `string[0]`, random input (all three kinds)  |
| string: U+2028 ends a string (line-terminator rule)                         | `string[0]`, random input (all three kinds)  |
| char: `.` accepts U+2028 (line-terminator rule)                             | `char[0]`, random input (all three kinds)    |
| exponent: only upper-case `E` (case folding)                                | `number[0]`, `number[1]`, random, real files |
| hex digits: only upper case `A-F` (case folding)                            | `number[0]`, random input, real files        |
| exponent takes hex digits                                                   | `number[0]`, `number[1]`, random input       |
| ASCII folding extended to `ſ`/Kelvin sign                                   | not caught: equivalent (see quirks above)    |

A first plant, dropping the fraction-without-exponent end of a decimal number, survived: it is
equivalent (without the exponent, the fraction is followed by its `E`, so no `\b`), and that
redundant candidate was removed from the matcher.

## Growth

`check-language`'s growth search: 0 of 558 inputs grow faster than 8x. A first run flagged
`Interface16#F.8#E+2` (9.4x at 5 ms): noise; by hand it is linear for both (ms, best of 3):

| Unit                  | Ours 16k / 64k / 256k / 1M | Prism 16k / 64k / 256k / 1M |
| --------------------- | -------------------------- | --------------------------- |
| `Interface16#F.8#E+2` | 1.71 / 4.11 / 24.8 / 118   | 2.09 / 2.36 / 20.5 / 86     |
| `"a`                  | 1.08 / 4.22 / 30.0 / 133   | 6.40 / 6.30 / 34.0 / 187    |
| `a'`                  | 3.45 / 13.3 / 70.7 / 433   | 2.15 / 10.6 / 67.2 / 327    |
| `_1#`                 | 0.56 / 2.78 / 8.60 / 35.1  | 0.20 / 0.44 / 1.33 / 5.42   |
| ` abc`                | 1.15 / 2.70 / 15.4 / 93.1  | 1.03 / 2.15 / 17.8 / 89.2   |
| `"\f--`               | 0.04 / 0.14 / 0.56 / 2.26  | 0.06 / 0.04 / 0.14 / 0.51   |

Also probed at 4k / 16k / 64k, all linear and close to Prism: `"a--b\n`, `--"\n"`, `"""` +
U+2028, `16#F.8`, `1.5`, `"x""` + U+2028, `x'a''`, `1.5e5x `. The steps above 4x per 4x
(256k → 1M) are allocation of many small tokens, and Prism shows the same.

Since no pattern is greedy, every matcher is called once per fragment and searches it from its
start, so plain `indexOf` and forward scans are linear (the index's `nextOccurrence` would build a
whole-text occurrence table to find the first `--`; it made `"\f--` 4x slower). No growth cases
in `ada.test.ts`: nothing superlinear had to be fixed.

`_1#` (no tokens at all) is ~6x slower than Prism, linearly: ten JavaScript scans of the text
against native regex failures. Keyword lookups compare in place (an earlier version built a
lower-case string per word and was 2x slower there).

## Speed

From `check-language` (294 corpus files, 422,747 characters):
`warmMs {"ours":18.1,"prism":14.9}`, ratio 1.21; cold 39.7 ms against 28.4 ms.

## For a reviewer

- `basedNumber` jumps from `#` to `#` and walks back over digits and `_` to the word start; the
  walk stops at the previous `#`, so walks don't overlap.
- The corpus is RosettaCode's Ada solutions plus 12 local files (zlib's Ada binding in
  `/nix/store`, nvim-treesitter-context's `test.adb`); `test/corpus/github.json` has no Ada
  files, and no other Ada sources exist on this machine.
