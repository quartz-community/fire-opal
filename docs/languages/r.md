# r

`src/languages/r.ts`: prism-r.js as Obsidian loads it. No other component modifies it, and it has
no hook. The effective grammar (`scripts/dump-grammar.ts r 3`) is prismjs 1.30.0's file. Prism
knows it only as `r`. It requires no other language and has no inside grammars. Only `string` is
greedy; no pattern has a lookbehind group or a flag. No shared file changed apart from
`registry.ts` (generated).

## Prism quirks reproduced

- `comment` `#.*` (not greedy): to the next line terminator (U+2028 and U+2029 end it too). As
  it comes before `string`, a `#` inside a string first makes a comment to the end of the line;
  the greedy string then swallows it and the rest of the line is tokenized again (the rematch).
- `string` `(['"])(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy):
  - Single line: CR and LF end it as a failure, but U+2028 and U+2029 are in the body
    (`[^\\\r\n]`).
  - `\\.`: a backslash escapes any character but a line terminator. A backslash before LF, CR,
    U+2028 or U+2029, or at the end of the text, stops the loop on the backslash, where no quote
    is: no string from that quote (the search moves on to the next quote).
  - No backtracking path ends earlier on a quote (a quote inside is always escaped, and giving
    `\\.` back leaves a backslash where the quote is needed): one pass, its first 32 steps
    directly, then memoized per quote kind (`r-string-dq`, `r-string-sq`).
  - The next quote of each kind is found in the next 64 characters directly, then by lookup
    (`nextChar`, as in lua.ts).
- `percent-operator` `%[^%\s]*%` (alias `operator`): any characters but `%` and JavaScript's `\s`
  (U+00A0, U+3000, U+FEFF, line breaks… end it as a failure) between two `%`. `%%` matches;
  `% %` doesn't (the second `%` then starts the next try). No `%` in `operator`, so a lone `%`
  is plain text.
- `boolean` `\b(?:FALSE|TRUE)\b`, `number[0]` `\b(?:Inf|NaN)\b`, `keyword`: case-sensitive
  (`T`, `F`, `true`, `null` are plain). `NA` is tried first and fails its `\b` before
  `NA_character_` etc. (`words`), and `NA_foo_` is nothing.
- `ellipsis` `\.\.(?:\.|\d+)`: `...` and `..1`, `..12` (all digits); `....` gives `...` then a
  plain `.`; `..a` gives nothing at the first dot, and the search continues at the second.
- `number[1]` `(?:\b0x[\dA-Fa-f]+(?:\.\d*)?|\b\d+(?:\.\d*)?|\B\.\d+)(?:[EePp][+-]?\d+)?[iL]?`:
  no lookahead at its end, so the first alternative that matches at a start decides and every
  part is taken greedily:
  - `0x` is lower case only (`0X1` gives `0` and nothing more of `X1`); `0x` without a hex digit
    is `0`. A hex number's fraction takes decimal digits only (`0x1.f` gives `0x1.`), and its
    hex digits take `E` (`0x1E5` is one hex run).
  - The exponent letter is any of `EePp` for both kinds (`1p2`, `0x1p-2`); without digits after
    it (and the sign) there is no exponent (`1e+` gives `1`). `[iL]` follows (`5Li` is `5L`).
  - A digit needs `\b` (no word character before: `a1` is nothing, `x.5` gives `5`), a leading
    `.` needs `\B` (no word character before it: `.5` at the start or after a space).
- `operator`: `-`, `->`, `->>`; `<<-`, `<-`, `<=`, and `<` otherwise (`<<` is two `<`); `>=`,
  `==`, `!=`; `:`, `::` (`:::` is `::` then `:`); `&&`, `||`; one of `+*/^$@~`. `|>`, `?` and `` ` ``
  are not operators (`|>` is `|` and a `>`).

## Planted bugs

Each bug was planted alone in a copy of `r.ts`, the suite (`test/parity/r.test.ts`) run, and the
file restored from the copy (`cp`):

| Bug                                                                          | Caught by                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------ |
| string: a backslash escapes a line terminator too (escape rule)              | `string[0]`, random tokens (all three kinds)     |
| string: U+2028 ends a string (line-terminator rule)                          | `string[0]`, random tokens (all three kinds)     |
| number: `\B\.\d+` without the `\B` check (`a.5` gives `.5`; lookbehind edge) | `number[1]`, random tokens (all three kinds)     |
| operator: `<<` not followed by `-` taken as one (backtracking of `<?-`)      | `operator[0]`, random tokens (all three kinds)   |
| number: an exponent with a sign and no digits taken (`1e+`; backtracking)    | `number[1]`, random tokens (all three kinds)     |
| number: `0X` accepted as a hex prefix (case folding the regex doesn't have)  | `number[1]`, random tokens (all three kinds)     |
| percent-operator: only ASCII spaces end it (U+00A0 is `\s`)                  | `percent-operator[0]`, random tokens (all three) |
| ellipsis: `..` and a single digit only (`\d+` greedy)                        | `ellipsis[0]`, random tokens (all three kinds)   |

Every one was caught (4 failing tests each: the matcher's own comparison and the three random
token comparisons: plain, other whitespace, long).

## Growth

`scripts/growth.ts r 8 400`: 0 of 603 inputs grow faster than 8x. Rematch cascades probed by hand
(each unit repeated on one line; best of three, ms, built package):

| Unit     | Prism 4k | Prism 16k | ours 4k | ours 16k | ours 64k |
| -------- | -------- | --------- | ------- | -------- | -------- |
| `"#"`    | 2.8      | 19.4      | 2.4     | 1.8      | 8.4      |
| `'#'`    | 3.0      | 22.6      | 2.3     | 2.2      | 8.9      |
| `"#'"`   | 1.1      | 15.7      | 1.2     | 1.1      | 11.5     |
| `"#"'#'` | 1.4      | 18.7      | 1.7     | 1.4      | 8.0      |
| `"#"%%`  | 1.0      | 13.0      | 1.0     | 1.5      | 12.0     |
| `%a "#"` | 3.5      | 14.2      | 5.8     | 3.6      | 7.8      |
| `"#"1.5` | 0.8      | 10.4      | 1.5     | 1.5      | 7.4      |

Prism is quadratic on all of them: each string swallows the comment that starts inside it (to
the end of the line), and the rematch runs `comment` over the rest of the line again. Ours is
linear (the comment's line end is looked up; string scans are memoized): these are the `growth`
cases in `test/parity/r.test.ts` (with unclosed strings, `"a` and `"a\`), which measure at up to
1M characters. Unclosed strings, unfinished percent operators and string/percent/comment mixes
(`"%`, `%"`, `"a\\`, `"\\\n`) are linear in both. No input was found where ours is superlinear.

## Speed

`scripts/check-language.ts r` (15 files, 28,217 characters):
`{"coldMs":{"ours":8.3,"prism":3.9},"warmMs":{"ours":1.1,"prism":0.6},"warmRatio":1.67}` (within
2x warm; the corpus is small, so these timings are of about 1 ms).

## For a reviewer

- The corpus is small: 15 R files with distinct contents are all there are on this machine (no
  R installation; nixpkgs' `generate-r-packages.R`, nvim-treesitter's R test files, scipy's and
  pre-commit's R scripts). The corpus gate is REVIEW for that reason (fewer than 20 files); the
  random-input comparisons carry most of the weight.
