# matlab

`src/languages/matlab.ts`: prism-matlab.js as Obsidian loads it. No other component modifies it,
it requires no other language, has no inside grammars and no hook. The effective grammar
(`scripts/dump-grammar.ts matlab 3`) is prismjs 1.30.0's file. Prism knows it only as `matlab`.
No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment[0]` `%\{[\s\S]*?\}%` (not greedy): closed by the first `}%` after the `%{` (`%{}%` is
  a comment; `%{%}%` too). Without a `}%` after it, no later `%{` closes either, so the matcher
  gives up at once (Prism's lazy body scans to the end at every `%{`). A `%{` that isn't closed
  is left to `comment[1]` (`%{` then the rest of the line).
- `comment[1]` `%.+`: a `%` needs at least one character before the line ends (`.` stops at LF,
  CR, U+2028 and U+2029); a `%` at a line's end is plain text, and the search moves on.
- `string` `\B'(?:''|[^'\r\n])*'` (greedy): the transpose rule. `\B` before a `'` means no word
  character before it: `a'`, `x1'`, `_'` are the operator `'` (transpose), while `)'`, `]'`, `.'`
  and `''` start strings (Prism tokenizes `x(1)'` as a string from the `'` on, if it closes). The
  character before can be in an earlier token (greedy: matched against the whole text).
  - The body stops at CR and LF only: U+2028 and U+2029 are inside strings.
  - Unclosed (line end or text end without a lone `'`), the regex gives the last doubled quote
    back and closes on its first half: `'x''y` is the string `'x'`, `'''` is `''`; no doubled
    quote, no match (the next `'` is tried).
  - The body scan is memoized after 64 steps (`matlab-string`): a closing quote's end, or the
    last doubled quote as `-(position + 2)`, as SQL's `quotedEnd`.
- `number`: `\b\d+(?:\.\d*)?` or `\B\.\d+`, then an optional complete exponent (`[eE][+-]?\d+`;
  `1e+` gives `1`), then an optional `i`/`j`. No `\b` after it: `12abc` gives `12`, `1ix` gives
  `1i`, `1..2` gives `1.` then `.2`. A number only starts a word (`x12` has none); `a.5` gives `5`
  (`\B\.` fails after a word character, and the `5` is a word start). `\b[ij]\b`: a lone `i` or
  `j` is a number.
- `keyword`: case-sensitive (`Inf` and `nan` aren't keywords); `else` fails its `\b` in `elseif`.
- `function` `\b(?!\d)\w+(?=\s*\()`: a whole word only (giving characters back leaves a word
  character before the lookahead); `1f(` has none. `\s` is JavaScript's (U+00A0, line breaks...).
- `operator`: `.'`, `.*`, `./`, `.\`, `.^` take the dot; a `.` before anything else is
  punctuation. `'` here is the transpose (left over after strings). `!` is punctuation, `~=` an
  operator.
- `punctuation`: `...` first, so `....` is `...` and `.`.

## Planted bugs

Each bug was planted alone in a copy of `matlab.ts`, the suite (`test/parity/matlab.test.ts`)
run, and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                   | Caught by                                                |
| --------------------------------------------------------------------- | -------------------------------------------------------- |
| unclosed string: no fallback to the last doubled quote (backtracking) | `string[0]`, random tokens (all three kinds)             |
| `\B`: the character before `from` not checked (a lookbehind edge)     | `string[0]`                                              |
| U+2028 ends a string (line-terminator rule: only CR and LF do)        | `string[0]`, random tokens (all three kinds)             |
| exponent only with a lower-case `e` (case rule)                       | `number[0]`, random tokens (all three kinds), real files |

A review planted more, in the string memo's hit path (a second scan reaching positions a first
one recorded). The first pieces never reached it: a hit needs a text of 256 characters or more and
two scans of over 64 steps on one line, and the pieces made short lines. Witnesses (each padded
past 256 characters with `z ` repeated after a line break), all now caught by the long-line pieces
at the end of `test/parity/matlab-pieces.ts`:

| Bug (on a memo hit)                                                 | Witness                                                                                | Caught by                         |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------- |
| H: the stored last doubled quote ignored (no fallback)              | `x %{'}% ` + 71 `a` + `''` + 70 `b` + `''c` (the comment hides the first scan's start) | long random tokens                |
| I: the stored doubled quote taken even before the reader's position | `'''` + 100 `a`: empty string tokens after `''`                                        | random tokens (all three kinds)   |
| K: a stored closing quote off by one (`close = v + 1`)              | H's witness with `'c` in place of `''c`                                                | random tokens (all three kinds)   |
| J: H, with the memo from the first step instead of the 65th         | H's witness                                                                            | random tokens, long random tokens |

The matcher test (`string[0]`) can't catch these: a hit needs two scans in one tokenize.

## Growth

`scripts/growth.ts matlab` (via `check-language`): 0 of 550 inputs grow faster than 8x. Rematch
cascades probed by hand (openers of different kinds repeated), ours at 64k / 256k / 1M
characters and Prism at 64k (ms, one run each, best of three):

| Unit       | Ours 64k / 256k / 1M | Prism 64k |
| ---------- | -------------------- | --------- |
| `'%{`      | 1.1 / 5.9 / 22.0     | 548       |
| `%{'`      | 0.8 / 3.9 / 20.9     | 272       |
| `'a %{`    | 0.5 / 3.9 / 13.9     | 265       |
| `''%{`     | 1.1 / 5.6 / 23.7     | 108       |
| `%{ '`     | 0.7 / 3.3 / 11.8     | 109       |
| `'%{'%'`   | 1.1 / 6.3 / 23.0     | 263       |
| `'%{` + LF | 8.9 / 55.8 / 231.8   | 118       |
| `('%')`    | 12.0 / 72.6 / 249.5  | 298       |
| `a' '%`    | 9.3 / 41.9 / 177.8   | 276       |
| `'%'`      | 5.2 / 23.6 / 135.9   | 0.1       |
| `'''`      | 2.9 / 14.6 / 77.5    | 0.1       |
| `'%\n`     | 7.6 / 42.5 / 176.6   | 6.1       |
| `'x''%{`   | 10.2 / 56.2 / 216.0  | see below |
| `'x''%`    | 11.7 / 57.0 / 243.1  | 272.8     |
| `'x''`     | 8.9 / 55.8 / 216.1   | 5.0       |

All of ours are linear. Prism is quadratic on the unclosed `%{` ones (its lazy body scans to the
end at each `%{`, and again in every rematch after a string swallows a comment) and on the
strings that swallow line comments (`('%')`, `a' '%`, `'x''%`): those are in
`test/parity/matlab.test.ts` (`growth`).

`'x''%{` repeated (a string closed on a doubled quote's first half, then an unclosed `%{`) is
worse than quadratic in Prism, about cubic: 2k / 4k / 8k / 16k characters take 10.1 / 73.7 /
508.6 / 4,055 ms (64k not measured). Each `%{` scans to the end, the line comment it leaves
swallows the rest of the line, and the strings' rematches run both again. Ours is linear (16k:
1.9 ms); it is in the growth test.

`'x''` repeated grows a little faster than linear for us at the larger sizes (16k / 64k / 256k /
1M: 2.6 / 8.9 / 55.8 / 216.1 ms, x3.4, x6.3, x3.9; a review measured x6.2, x5.7, x4.6), as `'x''%`
does, while Prism is about linear on it (64k: 5.0 ms). Its strings are short (`'x'''`, never 64
steps), so no memo is involved: it is the engine's per-token cost and the garbage collector at
these sizes. Under the 8x gate and close to Prism's times; noted, not changed.

`'%'` and `'''` repeated are one string token of the whole line, which Prism's regex finds in one
native pass (0.1 ms); ours is linear but slower (the occurrence table of `'`, and the string
memo recording each position of a scan longer than 64 steps: without the memo, `'%'` at 64k is
1.9 ms). Kept: these are single strings of thousands of characters, and the memo guards the
rematch cases.

## Speed

`check-language` (225 real files, 110k characters):
`warmMs: ours 4.4, prism 4.5, warmRatio 0.97` (cold: ours 21.5, prism 16.4).

## For a reviewer

- The corpus is RosettaCode's MATLAB solutions (217 of 649, every third), Prism's fixtures, and two
  local files (`test/corpus/matlab.txt`): there are no MATLAB repositories in
  `test/corpus/github.json`, and almost no `.m` files on this machine (most `.m` files are
  Objective-C).
