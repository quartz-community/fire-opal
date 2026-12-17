# Oz

`src/languages/oz.ts`, from `prism-oz.js` (no other component changes it, no hook). Token types
in Obsidian's order: `comment` (greedy), `string` (greedy), `atom` (greedy, alias `builtin`),
`keyword`, `function` (two patterns), `number`, `variable`, `attr-name`, `operator`,
`punctuation`. No `inside` grammars.

## Prism quirks reproduced

- **`comment`**: `\/\*[\s\S]*?\*\/|%.*`. A `/*` needs its `*/` (from two characters on: `/*/` is
  no comment); without one no later `/*` has one either, so the first `%` decides. `%.*` stops at
  every line terminator `.` excludes (U+2028 and U+2029 too) and matches an empty rest (`%` at a
  line end is a comment).
- **`string` and `atom`** span lines; an escape takes any character (a quote, a line break);
  the first unescaped quote closes. A backslash at the very end leaves the quote unclosed.
  `''` and `""` are tokens (`*`, not `+`).
- **`variable`** (`` `(?:[^`\\]|\\.)+` ``) needs one unit (` `` ` is no variable, but its second
  backtick may start one) and its escape takes no line terminator (`` `\ `` + LF stops it).
  It isn't greedy: it runs on the fragments between tokens.
- **`keyword`**: `$` and `[]` without `\b`; `else(?:case|if)?` is tried as `elsecase`, `elseif`,
  `else`, each before a `\b` (`elsex` is no keyword); `_` is a keyword only alone (`\b_\b`).
- **`function[0]`** `\b[a-z][A-Za-z\d]*(?=\()`: no `i` flag; `_` isn't in the class, so `f_x(`
  has no function (`x` has no `\b` before it).
- **`function[1]`** `(\{)[A-Z][A-Za-z\d]*\b`: the `{` (lookbehind) at `from` or later; a name
  followed by `_` has no `\b` anywhere in its run, so `{Foo_` has no function.
- **`number`** (`i` flag without `u`: `0X`, `0B`, `A-F`, `E` fold, ASCII only):
  - `0[bx][\da-f]+\b` needs the whole hex run to end before a non-word character (`0x1g`: no
    number at all, `0` before `x` has no `\b`).
  - `\d+(?:\.\d*)?(?:e~?\d+)?\b` backtracks: `1.5x` is `1.` (the fraction given back to nothing,
    where `.` before a digit is a `\b`), `1.e5x` is `1.`, `1ex` is no number, `2e~` is `2`.
  - `&(?:[^\\]|\\(?:\d{3}|.))`: `&` and any character (a line break too), `&\123`, else `&\` and
    one character that isn't a line terminator (`&\12x` is `&\1`); `&\` before a line break or
    the end is no number.
- **`attr-name`** `\b\w+(?=[ \t]*:(?![:=]))`: only spaces and tabs before the `:` (U+00A0
  isn't), and not before `::` or `:=`.
- **`operator`**: `:` alone isn't one (it is punctuation), `::` and `:::`, `:=`; `=<:`, `=:`,
  `>=:`, `>:`, `\=:`; `\` without `=` is nothing. `andthen`, `div`, `mod`, `orelse` need `\b`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                          | Caught by                                           |
| ---------------------------------------------------------------------------- | --------------------------------------------------- |
| fraction not given back to `1.` (backtracking)                               | `number[0]`, random input (all kinds)               |
| `{`'s lookbehind may sit one before `from` (lookbehind edge)                 | `function[1]`                                       |
| `variable`'s escape accepts a line terminator (escape rule)                  | `variable[0]`, random input (all kinds)             |
| `0X` / `0B` not folded (case folding without `u`)                            | `number[0]`, random input, real files               |
| `%.*` stops at LF only, not CR / U+2028 (line-terminator rule)               | `comment[0]`, random input (all kinds)              |
| a memoized quote end at the fragment's very end rejected (off by one)        | `string[0]`, `atom[0]`, `variable[0]`, random input |
| `attr-name` accepts U+00A0 before the `:` (`[ \t]` only)                     | `attr-name[0]`, random input (all kinds)            |
| exponent `e~` without digits keeps `e~` (backtracking)                       | `number[0]`, random input (all kinds)               |
| quote ends scanned without the memo (`quoteEnd`, `variableEnd`)              | the three escape-chain `growth` cases (18x to 20x)  |
| string/atom escape: a backslash at the end steps past the end (no end check) | survives: equivalent (the next step is at or past   |
|                                                                              | the end and ends the scan with no match)            |

## Growth

`check-language`'s growth search flags 4 of 596 inputs. Three are one rematch cascade of Prism's
own (`'"'`, `}'"'`, `&\ntrue'"'` repeated: ours 30.3x / 20.9x / 19.4x, Prism 31.9x / 55.1x /
41.0x for 4x the text); the fourth, `\` repeated, is timer noise (0.19 ms at 1k, 0.20 at 4k,
0.63 at 16k).

A later run (a busier machine) flagged the same three cascades (21.4x / 18.6x / 18.7x, Prism
61.8x / 57.7x / 43.4x) and five inputs of a few milliseconds at 8.5x to 9.8x:
`proc {P X ?Y} Y = X + 1 end in`, `` !!`a`` + LF + ``b` `` + LF, `==(`, `divxmod<=`, `` >:` ``.
All five are linear by hand (best of 3, ours at 4k / 16k / 64k / 256k, ms): 8.96 / 5.67 / 16.56 /
66.59, 5.19 / 7.36 / 25.89 / 115.15, 0.35 / 1.40 / 20.86 / 72.63, 0.51 / 1.69 / 6.60 / 23.83,
0.36 / 1.32 / 5.00 / 28.76: timing noise.

**Quadratic in Prism and in ours: an atom and a string that overlap.** With `'` and `"`
alternating (`'"`, `"'`, `'"'`, `'"'` + LF repeated), the strings are found first (`"''"`), then
each atom (`'"'`) swallows the start of a string; Prism removes the string, and the rematch
retries `string` on the rest, where every string now starts one quote later and swallows the
next one: the cascade runs to the end of the text, once per atom. The number of matcher calls is
Prism's (string matcher calls at 1k / 4k / 16k characters of `'"`: 21,084 / 334,334 /
5,337,334), so ours is quadratic as well, at about a tenth of Prism's time. Fixing it would need
a single-pass stage that reproduces the cascade's result (as for JSON's `/*/*"a`). Likewise
`/*/*"` repeated: each string swallows a comment and `comment` is retried to the end (comment
matcher calls 3,369 / 53,469 / 853,869); there ours is about 2x Prism's time.

Repeat units probed by hand (best of 3, ms; ours at 4k / 16k / 64k, Prism at 4k / 16k):

| Unit                                     | Ours 4k / 16k / 64k     | Prism 4k / 16k  |
| ---------------------------------------- | ----------------------- | --------------- |
| `'"`                                     | 79.2 / 1468.9 / 30552.6 | 316.9 / 17577.7 |
| `"'`                                     | 60.6 / 1260.2 / 27265.7 | 246.2 / 17407.1 |
| `'"'` + LF                               | 59.1 / 1086.3 / 23014.0 | 224.1 / 14105.9 |
| `'"'` (from 1k: 8.1 ms ours, 14.7 Prism) | 122.5 / 2151.7 / -      | 494.9 / -       |
| `/*/*"`                                  | 11.0 / 200.2 / 4441.2   | 6.6 / 111.0     |
| `"\`                                     | 1.22 / 3.54 / 14.28     | 4.28 / 68.36    |
| `'\`                                     | 1.02 / 3.00 / 12.81     | 4.46 / 68.45    |
| `` `\ ``                                 | 1.73 / 3.08 / 13.72     | 4.27 / 67.41    |
| `/*"`, `"/*`, `'/*`, `/*'`               | ~0.2 / ~0.9 / ~4        | ~1.5 / ~18      |
| `'""'`                                   | 0.37 / 1.48 / 15.20     | 1.23 / 16.49    |
| `'%` + LF + `'`                          | 0.47 / 2.36 / 12.28     | 1.39 / 18.36    |
| `"'"`, `"*/`, `'*/`, `"\"`, `'\'`        | ~0.3 / ~1.3 / ~8        | ~0.3 / ~1.2     |
| `"%`, `%"` + LF, `/*%`, `%/*`, `` `a ``  | ~1 or less / ~2 / ~9    | ~0.2 / ~0.7     |

Linear where Prism is quadratic (growth cases in `test/parity/oz.test.ts`): unclosed escape
chains (`"\`, `'\`, `` `\ ``: each quote scans the chain to the end again in Prism; ours
memoizes where a quoted body ends, one memo per quote kind, `variable`'s on the text its fragment
is part of), an unclosed `/*` before quotes (`/*'`, `'/*`: `*/` found by lookup), `'""'`.
Planting the scan without the memo back makes the escape-chain cases fail (18x to 20x for 4x
the text).

## Speed

From `check-language` (182 corpus files, 86,042 characters):
`warmMs {"ours":6.2,"prism":5}`, ratio 1.22; cold 52.7 ms against 24.1 ms. A later run on a busy
machine: warm 10.2 against 6.2 ms, ratio 1.63; cold 97.7 against 47.7 ms.

## For a reviewer

- `numeralEnd`: the order of `\d+(?:\.\d*)?(?:e~?\d+)?\b`'s backtracking (full fraction with and
  without exponent, then the empty fraction, then no fraction) is argued in its comments.
- `comment` takes the first `%` when the first `/*` is unclosed: no later `/*` closes either.
- Corpus: RosettaCode's Oz solutions (345; `corpus()` takes every second one, 173) and Prism's
  9 fixtures: 182 files, 86,042 characters. No Oz files on this machine (searched `/nix/store`,
  `/usr/share`, `~` for `.oz`, `.ozf`); `test/corpus/github.json` has no Oz entries.
