# AL

`src/languages/al.ts`, from `prism-al.js` (Microsoft Dynamics 365 Business Central; no other
component changes it, no hook). Token types in Obsidian's order: `comment`, `string` (greedy),
`function` (lookbehind), `keyword` (two lists), `number`, `boolean`, `variable`, `class-name`,
`operator`, `punctuation`. No pattern has an `inside` grammar; `string` is the only greedy one,
so the only rematches are a string swallowing a comment found before it.

## Prism quirks reproduced

- **Strings end only at `\r` and `\n`** (`[^'\r\n]`): U+2028 and U+2029 are inside a string,
  while `.` in a line comment stops at all four line terminators.
- **Doubled quotes, and no backtracking**: `'(?:''|[^'\r\n])*'(?!')`. The loop's two choices
  exclude each other, and giving one back never helps (the closing quote would then be followed
  by the quote it gave back), so a string is: pairs of quotes and other characters up to a single
  quote. A run of quotes is taken in pairs and an odd one closes on its last quote: `'''` is `'`
  then the string `''`; `'a''` is no string at its first quote but `''` at its second. An
  unclosed string fails at its quote and the search goes on at the next quote (of either kind).
- **`function`**: the lookbehind is `\b(?:event|procedure|trigger)\s+` or `(?:^|[^.])\.\s*`,
  so the keyword has to be the whole word followed by whitespace (`procedureX(` and `event(` are
  no function; `trigger\tOnRun(` is), and a name after `..` is none (`a..b(`: the `[^.]` before
  the second `.` is a `.`), while `^.x(` at a fragment's start is one. The lookahead `\s*\(`
  takes any whitespace (U+00A0, U+2028) before the `(`.
- **Numbers**: `\b` before a `.` needs a word character before it (`a.5` has the number `.5`;
  ` .5` is `.` punctuation and the number `5`). Every choice is tried in the regex's order: the
  fraction `1.` is given back when no `\b` follows it (`1. ` is `1` then `.`, while `1.x` is the
  number `1.`, as `.x` is a `\b`), an exponent without digits is given back but then `e` follows
  the `1` (`1e+5x` has no number: `1e`, operator `+`, `5x`), and the suffixes are tried `F`,
  `LL`, `L`, `ULL`, `UL`, `U`, none (`7ULLx` no number, `0x1fUL` one number, `0x1fg` none; in
  `0x1F` the hex digits take the `F`).
- **Case**: every pattern but `variable` has `i` without `u`: ASCII folding only. Unobservable
  outside ASCII here: every case-insensitive word sits between `\b`s and the non-ASCII letters
  that fold onto ASCII (`ſ`, Kelvin sign) are no `\w`. `variable` is case-sensitive: `Rec`,
  `xRec`, `CurrPage`, … but not `rec` or `XRec`.
- **Word lists**: `\b(?:…)\b` over words of `\w` only means the whole word has to be listed, so
  the alternatives' order (`in` before `indataset`) doesn't matter.
- `:` alone is punctuation, `:=` and `::` operators; `...` is `..` then `.` (punctuation);
  `<>` comes before `<`/`<=`.

## How it is fast

- **One table of listed words per text.** Six patterns look up words in lists (two keyword
  lists, booleans, variables, class names, word operators, and `function`'s
  `event|procedure|trigger`). Each would scan every fragment again; instead one pass over a text
  of 256 characters or more records, for each list, where its words start and end, and each call
  is a binary search. A fragment's words are the text's because no token starts or ends inside a
  word (every pattern's edges are a `\b` or a non-word character); the matcher still checks the
  fragment's edges and scans the fragment if one cuts a word (a planted removal of that check
  survives: it never happens). The table is kept for the last text, by value, so it can't go
  stale.
- **Strings** go from quote to quote by lookup (`nextOccurrence` for the quote, `\n` and `\r`),
  memoized per quote kind (`al-string-single`, `al-string-double`).
- **Line comments** end by lookup (`nextLineEnd`); block comments find their `*/` by lookup.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                    | Caught by                                   |
| ---------------------------------------------------------------------- | ------------------------------------------- |
| number: a fraction is never given back (backtracking)                  | `number[0]`, random input (all), real files |
| number: the exponent's sign also takes a `.`                           | `number[0]`, random input (all three kinds) |
| number: suffix `F`/`L`/`U` only upper case (case folding)              | `number[0]`, random input (all three kinds) |
| function: `^\.` taken at `from` instead of only at 0 (lookbehind edge) | `function[0]`                               |
| function: the `.` alternative's `[^.]` taken before `from`             | `function[0]`                               |
| function: keyword without the `\s+` after it                           | `function[0]`, random input, real files     |
| function: the lookahead's `\s*` takes only ASCII spaces                | `function[0]`, random input (all three)     |
| string: U+2028 ends a string (line-terminator rule)                    | `string[0]`, random input (all three kinds) |
| string: only `\n` ends a string, not `\r`                              | `string[0]`, random input (all three kinds) |
| string: a doubled quote right after the opening one closes (escape)    | `string[0]`, random input (all three kinds) |
| variable: case-folded                                                  | `variable[0]`, random input (all three)     |
| word table: the case-sensitive list's case ignored                     | random input (all three kinds)              |
| string: one memo for both quote kinds                                  | not caught: equivalent (below)              |
| word table: fragment edges not checked                                 | not caught: equivalent (above)              |

A first version of the exponent-sign plant was caught by random input only; `1e.5`, `2e-.` and
`1E+.5` were added to the pieces, and it is now caught by `number[0]` too. A shared string memo
is equivalent: memoized positions are those right after a quote (the opening one or a doubled
pair), so a `'` scan and a `"` scan never meet at one position.

The word-table plants are caught only at the token level: the matcher comparisons run on short
texts, where the matchers scan (the tables are for 256 characters and more). Long random input
reaches the tables.

## Growth

`check-language`'s growth search: 0 of 624 inputs grow faster than 8x.

Probed by hand (ours / Prism, ms, best of 3, at 4k / 16k / 64k characters):

| Unit     | Ours               | Prism              |
| -------- | ------------------ | ------------------ |
| `'/*`    | 1.92 / 2.61 / 5.59 | 1.72 / 10.7 / 148  |
| `"//";`  | 2.19 / 2.03 / 9.48 | 2.15 / 12.6 / 180  |
| `'//';`  | 0.42 / 1.74 / 8.83 | 0.99 / 12.3 / 179  |
| `/*'`    | 0.38 / 1.50 / 8.23 | 0.79 / 9.94 / 149  |
| `'"/*`   | 0.76 / 1.22 / 5.82 | 0.57 / 7.55 / 111  |
| `/*"'`   | 0.28 / 1.21 / 6.60 | 0.61 / 7.32 / 112  |
| `'a`     | 1.54 / 2.19 / 10.7 | 0.24 / 0.95 / 4.17 |
| `''''x`  | 0.66 / 1.98 / 9.75 | 0.40 / 0.81 / 3.18 |
| `'\n`    | 0.44 / 1.03 / 3.99 | 0.06 / 0.11 / 0.43 |
| `x.y(`   | 0.54 / 2.30 / 10.7 | 1.21 / 1.52 / 8.85 |
| `'a'Rec` | 0.35 / 1.43 / 9.18 | 0.19 / 0.75 / 3.08 |
| `//"\n'` | 0.69 / 2.04 / 11.3 | 0.23 / 0.86 / 3.87 |

Also linear for both: `. `, `. x`, `a.b`, `procedure `, `procedure x`, `1.e`, `1.1.1`, `0x1fg`,
`begin `, `Rec `, `and `, `"//'`.

Prism is quadratic on a string that swallows a comment (`"//";` repeated on one line: each
string swallows the line comment that starts inside it, and the comment is matched again on the
rest of the line) and on unclosed block comments between strings. A first version of ours was
quadratic on `"//";` too, worse than Prism (64k: 2.3 s against 0.4 s), as its line comment
scanned to the end of the line on each rematch; it now looks the line end up. Those four inputs
are in `al.test.ts`'s growth block.

Unclosed quotes (`'\n`, `'a`) are linear but several times slower than Prism per character:
each failed quote costs a few lookups where Prism's regex fails natively.

## Speed

From `check-language` (158 corpus files, 653,148 characters):
`warmMs {"ours":25.6,"prism":15.6}`, ratio 1.64; cold 84.9 ms against 39.5 ms (an
earlier run: 1.68).

Before the word table, the six word-list scans made it 2.2 to 2.4x Prism.

## For a reviewer

- The word table (`wordTables`) is module state: the last text (by value) and its tables. It
  holds one string alive until the next AL text is tokenized.
- The corpus is the 150 GitHub files in `test/corpus/github.json` plus Prism's 8 fixtures.
  RosettaCode has no AL, and no AL sources exist on this machine (the only `*.al` files are Perl
  AutoLoader stubs), so `test/corpus/al.txt` lists none.
