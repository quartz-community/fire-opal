# julia

`src/languages/julia.ts`: prism-julia.js as Obsidian loads it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts julia 3`) is prismjs
1.30.0's file. Prism knows it only as `julia`. It requires no other language and has no inside
grammars: strings and commands are flat tokens (Julia's `$name` and `$(…)` interpolation is not
highlighted by Prism, so not by us). `regex`, `string` and `char` are greedy; `comment` and
`char` have a lookbehind group; only `number` has a flag (`i`, without `u`). No shared file
changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` `(^|[^\\])(?:#=(?:[^#=]|=(?!#)|#(?!=)|#=(?:[^#=]|=(?!#)|#(?!=))*=#)*=#|#.*)` (not
  greedy, lookbehind): the first `#` not after a backslash (the lookbehind character must be in
  the fragment). A `#=` is a block comment only if it closes; otherwise it is a line comment
  (`#.*`, ended by U+2028 and U+2029 too), so an unclosed `#=` never fails the pattern.
  - Exactly one level of nesting: no loop unit takes the `=` of a `=#` or the `#` of a `#=`, so
    the outer body stops at the first `=#` (closes) or `#=` (starts a nested comment, which in
    turn stops at its first `=#`, or fails at a `#=` or the end). A failing nested comment fails
    the whole block comment (giving units back puts no `=#` next), so `#= #= a =#` and
    `#= #= #= a =# =# =#` are line comments. `#==#` closes; `#=#` doesn't.
  - Both body scans (outer and nested) are memoized, each with its own memo
    (`julia-comment-block`, `julia-comment-inner`), on the text the fragment is part of
    (`located`, as kotlin.ts's `inFragment`): an end past the fragment is no match there.
- `regex` `r"(?:\\.|[^"\\\r\n])*"[imsx]{0,4}` (greedy): no `\b` before the `r` (`xr"a"` gives
  `r"a"`). The body is the same as the double-quoted string's (shared scan `julia-dq`): CR and
  LF fail it, U+2028 is in it; a backslash takes any character but a line terminator (U+2028
  too), and before one (or at the end) fails the body. Up to four flags of `imsx`, then stop
  (`r"x"imsxi` leaves the last `i`).
- `string` (greedy), three alternatives at each start:
  - `"""[\s\S]+?"""`: the first `"""` at least one character after the opener (`""""""` is not
    one; it gives `""` three times, by the second alternative); across lines.
  - `(?:\b\w+)?"(?:\\.|[^"\\\r\n])*"`: a word right before the quote (from its start: `\w+`
    takes all of it, and giving letters back puts no `"` next) belongs to the string
    (`b"bytes"`, `raw"…"`, `x_1"s"`); a word that starts before the search's start has no `\b`
    after it, so the string then starts at the quote. At a word's start the first alternative
    can't apply; when the prefixed string fails, the quote itself is tried (first `"""`, then the
    plain string, which fails again). `r"…"` reaches `string` only where `regex` didn't take it.
  - `` `(?:[^\\`\r\n]|\\.)*` ``: the same escape and line rules (own memo `julia-backtick`).
- `char` `(^|[^\w'])'(?:\\[^\r\n][^'\r\n]*|[^\\\r\n])'` (greedy, lookbehind): a `'` at the start
  or after a character that is neither `\w` nor `'` (so `a'`, `x'`, `]'` are not chars: the `'`
  is the transpose operator). After a backslash: any one character but CR and LF (U+2028 and a
  `'` too: `'\''`), then everything up to the next `'` on the line (`'\x'y` is `'\x'`,
  `'∀'`, and `'\"r"'` across a regex's text; memoized, `julia-char`). Otherwise exactly one
  UTF-16 unit that is no backslash, CR or LF (`'''` is a char; `'😀'` is not, a surrogate pair is
  two units).
- `keyword`, `boolean`: case-sensitive, `\b` on both sides; `else` is tried before `elseif`, `in`
  after `importall` (`words`). `print`/`println` are keywords, `printf` nothing.
- `number` (`i` flag, ASCII-only folding):
  - starts at a digit with no word character before it (`\b(?=\d)`), or at a `.` with none
    before it and a digit after (`\B(?=\.)`): `a.5` is nothing at the dot, then `5`.
  - `0[box]` in either case is tried first; with nothing after it the regex gives it back, so
    `0x` is `0`, `0b` is the hex run `0b`, `0xg` is `0`.
  - The hex run `[\da-f]+(?:_[\da-f]+)*` takes `e` and `f` (`1e10` is one run, `1f0` too); an
    `_` needs a hex digit after it (`1_` is `1`, `1__0` is `1`). The fraction takes decimal
    digits only (`0x1.8p3`: `1`, `.8`, `p3`); a bare `.` is taken (`1.`, `1..2` gives `1.` then
    `.2`).
  - Exponent `[efp][+-]?\d+(?:_\d+)*` only with digits (`1.5f` is `1.5`, `1.5e+` too); `j`/`J`
    optional at the end (`3j`, `1e5j`). `2im` is `2` then the constant `im`.
- `operator`: alternatives in order: `&&`, `||`, then `[-+*^%÷⊻&$\\]=?`, `/`, `//`, `/=`, `!`,
  `!=`, `!==`, `|`, `|=`, `|>`, `<`, `<<`, `<<=`, `<=`, `<:`, `<|`, `>`, `>=`, `>>`, `>>>`, `>>=`,
  `>>>=`, `=`, `==`, `===`, and `~≠≤≥'√∛`. `->` is `-` and `>`, `=>` is `=` and `>`.
- `punctuation` `::?|[{}[\]();,.?]` (`:::` is `::` then `:`). `@` is plain text.
- `constant` `\b(?:(?:Inf|NaN)(?:16|32|64)?|im|pi)\b|[πℯ]`: whole words only (`Inf8`, `Inf16x`,
  `pie` are nothing); `π` and `ℯ` anywhere (`aπ` gives `π`).

## Planted bugs

Each bug was planted alone in a copy of `julia.ts`, the suite (`test/parity/julia.test.ts`) run,
and the file restored from the copy (`cp`):

| Bug                                                                               | Caught by                                                |
| --------------------------------------------------------------------------------- | -------------------------------------------------------- |
| number: an exponent with a sign and no digits taken (`1.5e+`; backtracking)       | `number[0]`, random tokens (all three kinds), real files |
| char: `'` accepted as the lookbehind character (`''x'`; lookbehind edge)          | `char[0]`, random tokens (all three kinds)               |
| strings/regex: a backslash escapes U+2028 (only CR and LF refused; escape rule)   | `regex[0]`, `string[0]`, random tokens (all three kinds) |
| char: U+2028 ends `[^'\r\n]*` after an escape (line-terminator rule)              | `char[0]` (after adding `'\a<U+2028>b'` pieces), random  |
| number: `0X`, `0B`, `0O` not taken as prefixes (case folding of `i`)              | `number[0]`, random tokens (all three kinds)             |
| comment: nested comments nest to any depth (only one level in Prism)              | `comment[0]`, random tokens (all three kinds)            |
| string: the word prefix taken without its `\b` (a word cut by the search's start) | `string[0]`, random tokens (all three kinds)             |
| regex: up to five flags (`{0,4}`)                                                 | `regex[0]`, random tokens (all three kinds)              |

Every one was caught. The U+2028 char bug was first caught only by the random token comparisons;
pieces with an escape followed by U+2028 inside a char now make `char[0]` catch it too.

## Growth

`scripts/growth.ts julia 8 400` (via `check-language`): 0 of 668 inputs grew faster than 8x in
the first run. A second run, on a busy machine, flagged 12 inputs at 8.2x to 11.6x, all at about
6 ms for the larger text (`?`, `:`, `^=`, `3j`, `1.5e+@`, `'0x.8`, `" '"`, `er""m\#=`, …): noise
at that size. Measured again at 64k, 256k and 1M characters (best of four) they are linear: `?`
12.4 / 41.7 / 229 ms, `3j` 3.3 / 32.7 / 143, `er""m\#=` 11.5 / 57.4 / 254, `1.5e+@` 3.8 / 27.5 /
121, and the longest flagged unit 4.5 / 35.9 / 151; R's `(` grows the same way there (6.0 / 50.3 /
190: the engine's token list and garbage collection). The final `check-language` run flagged
one input of 671, `é#= a⏎b =#'\''` at 8.6x (5 ms); at 64k, 256k and 1M characters it takes
6.7 / 28.7 / 83.9 ms (linear).

Rematch cascades probed by hand (each unit repeated on one line; best of three, ms, built
package):

| Unit      | Prism 4k | Prism 16k | ours 4k | ours 16k | ours 64k |
| --------- | -------- | --------- | ------- | -------- | -------- |
| `"#"`     | 4.1      | 39.8      | 2.6     | 3.2      | 14.1     |
| `"#="`    | 2.0      | 34.4      | 0.6     | 2.3      | 12.0     |
| `x"#"`    | 2.8      | 26.3      | 1.7     | 1.8      | 9.2      |
| `` `#` `` | 2.2      | 31.9      | 0.6     | 2.7      | 13.2     |
| `r"#"`    | 1.1      | 17.2      | 0.4     | 1.7      | 8.0      |
| `"'#"`    | 2.1      | 32.4      | 0.8     | 2.0      | 9.6      |
| `'\"#`    | 8.7      | 141.9     | 2.7\*   | 12.7\*   | 60.9\*   |
| `"a\`     | 4.5      | 72.3      | 1.8     | 4.1      | 18.5     |
| `#=⏎`     | 1.1      | 4.7       | 2.9     | 4.0      | 13.1     |

(\* 16k, 64k, 256k.) Prism is quadratic on all but the last: a greedy string, command, regex or
char swallows the comment that starts inside it (to the end of the line), and the rematch runs
`comment` over the rest of the line again; in `"a\` every quote is escaped but the first, and each
quote's body scan runs to the end of the text, where it fails. Ours is linear on all of them (line ends and quotes looked up, body scans
memoized): these are the `growth` cases in `test/parity/julia.test.ts`, with unclosed strings,
commands, regexes and escaped chars, measured at up to 1M characters.

### Quadratic in both: Prism's own rematch cascade

A random search over units of 2 to 5 openers (`r"`, `"`, `'`, `` ` ``, `\`, `\"`, `'\`, `#`,
`#=`, `"""`, …) found units on which ours is quadratic, and Prism is too, as badly or worse
(2k and 8k characters, ms):

| Unit          | Prism 2k | Prism 8k | ours 2k | ours 8k |
| ------------- | -------- | -------- | ------- | ------- |
| `` ' '` ``    | 26.7     | 815.0    | 17.7    | 243.8   |
| ``'`'\"``     | 86.9     | 4923.4   | 29.0    | 500.4   |
| `r"\"a`       | 7.1      | 113.9    | 9.0     | 149.4   |
| `` ␣␣r"` ``   | 3.0      | 41.2     | 3.3     | 52.5    |
| `\r"\"`       | 7.7      | 121.7    | 9.2     | 147.7   |
| `` `r"\" ``   | 9.4      | 134.0    | 15.8    | 259.5   |
| `'\"r"\"r"`   | 18.2     | 200.0    | 16.1    | 263.0   |
| `"r"'\`       | 15.0     | 287.8    | 17.8    | 338.4   |
| `r"'\"` (16k) | 438.8    |          | 547.8   |         |

These are rematch cascades in Prism's algorithm: overlapping greedy tokens of different types
(a regex whose `"` is the opener of a string, a char reaching over a string's closing quote, …)
each swallow the next, and every swallow reruns the earlier patterns. The number of matcher calls
is Prism's own: for `r"'\"` and `` `r"\" `` repeated 400, 800 and 1,600 times, `comment` is
called 39,801 / 159,601 / 639,201 times (39,603 / 159,203 / 638,403) by both Prism and ours, and
each of our calls costs a constant (the fragments are a few characters; the regex and string
matchers find their quotes by lookup). Ours stays within about 2x of Prism on them (the engine's
node handling and garbage collection dominate the profile, not the matchers); making them linear
would need a single-pass stage that reproduces the cascade's result. They are not in the growth
tests (ours is not linear there).

## Speed

`scripts/check-language.ts julia` (318 files, 328,302 characters), final run:
`{"coldMs":{"ours":54.2,"prism":40.3},"warmMs":{"ours":21.4,"prism":16.4},"warmRatio":1.31}`
(within 2x warm; 1.32 and 1.56 in earlier runs on a busier machine).

A first version was at 2.2x: `operator` and `punctuation` compared one-character strings in a
`switch` and `constant` tested every position. They now look first characters up in tables by
code unit, and `constant` checks a word's length before comparing it.

## For a reviewer

- The local corpus is thin: no Julia installation on this machine, only 12 Julia files with
  distinct contents outside RosettaCode (nixpkgs' julia-modules scripts, nvim-treesitter's and
  rainbow-delimiters' test samples, a Rust libm plot script). RosettaCode gives 300 of its 2,064
  solutions, Prism's fixtures the rest; `test/corpus/github.json` lists no Julia repositories yet.
- The quadratic-in-both cascades above are the main thing to know; they are Prism's, with
  identical matcher-call counts.
