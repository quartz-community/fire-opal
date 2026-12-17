# BrightScript

`src/languages/brightscript.ts`, from `prism-brightscript.js` (no other component changes it, no
hook). Token types in Obsidian's order: `comment`, `directive-statement` (alias `property`; inside:
`error-message`, `directive` (alias `keyword`), `expression`, which is BrightScript again),
`property` (greedy), `string` (greedy), `class-name`, `keyword`, `boolean`, `function`, `number`,
`operator`, `punctuation`, `constant`.

The module exports two grammars built by one function (`grammarWith`):

- `brightscriptExact`: every matcher exactly its regex. The parity suite compares this one
  (matchers, random input, real files).
- `brightscript` (registered, `definition.grammar`): the same, but its `directive-statement`
  matcher throws a `RangeError` where Prism overflows its stack (below). `test/parity/brightscript.test.ts`
  compares it with Prism on random input that includes such directives (throws exactly where
  Prism does, same tokens elsewhere; the one exception is a nest of more than 500 statements, see
  below) and on the real files.

## Prism's stack overflow on directives in other case

The outer `directive-statement` pattern has the `i` flag; the inner `directive` pattern
(`^#(?:const|else(?:[\t ]+if)?|end[\t ]+if|error|if)`) and `error-message` (`(^#error).+`) don't.
For `#IF x`, `#Const a`, `#End If`, `#end IF`, `#Error x` (any directive not spelled in lower case)
neither inner pattern matches, so `expression` (`[\s\S]+`) takes the whole statement and tokenizes
it as BrightScript, where `directive-statement` finds the same statement again (a fragment's start
is a `^`), and so on without end. Prism makes a token's inside as soon as it finds the token, so
Prism throws `RangeError: Maximum call stack size exceeded` for any code block where such a
statement is ever found (also on a fragment a rematch makes: `"a'b" #IF` overflows, because the
string swallows the comment and the rest ` #IF` is matched again from a fragment start).

Our engine tokenizes insides from a work list, so the same grammar would not overflow but loop
until memory runs out. The registered grammar therefore throws the `RangeError` itself when its
directive matcher finds a statement Prism overflows on (`overflows` in the module), which the
rehype plugin catches and leaves the block as text, as with other inputs Prism can't tokenize.
`tokenize(text, brightscriptExact)` must not be called on such input.

The check follows the statements nested in the one found, because Prism overflows on those too,
and it does so while it makes the outer statement's inside: before a greedy string or property
can swallow it. Our engine makes insides only for the tokens left after the pattern pass, so a
swallowed statement's nest is never searched. U+2028 and U+2029 are line starts for the
directive's `^` but string characters, so `"a` U+2028 `#if #IF"` (a string), `,"` U+2028
`#if #IF":` (a property) and `"` U+2028 `#if #if #Else"` throw in Prism although the string
swallows the statement. Checking the nest needs no tokenizing: in a lower-case statement (not
`#error`, whose rest `error-message` takes whole) the expression is the rest after the directive,
where only `comment` runs before `directive-statement`; a nested statement is there exactly when
the rest starts with tabs or spaces, a `#` and a directive (a comment starts with `'` or with
`rem` at the rest's start, none of which comes before them), and the check goes on with it.

Nested deep enough, statements overflow Prism's stack in any case: `"` U+2028 + `#if `×n + `"`
throws at n of about 940 (1,250 without the string; it depends on the stack: in vitest's workers
1,300 doesn't overflow). We can't know Obsidian's stack, so the check stops at 500 nested
statements and throws past them: 500 statements nest their tokens 1,000 deep, the rehype plugin's
`MAX_DEPTH`, at which it left the unswallowed nest as text before. So a swallowed nest of 501 to
about 940 statements throws here and not in Prism (the block stays text); every other nest gives
Prism's outcome.

The fuzz pieces are split for this: `PIECES` (the language-level comparison, the growth search)
never make such a directive (every `#` is followed by a lower-case directive or by something that
is none, and no piece ends in `#`); `MATCHER_PIECES` add upper- and mixed-case directives, bare
`#`, `#end `, `#if ` without a line break, and U+2028 next to quotes and directives (`"` U+2028
`#if `, `#IF"`) for the matchers' own comparison and the overflow test.

## Prism quirks reproduced

- **`rem` has a `\b` before it only**: `remark x` and `rem_` are comments (`(?:\brem|').*`), `xrem`
  is not. The comment runs to any line terminator (U+2028 and U+2029 too).
- **Directives**: `^` with the `m` flag (any line terminator, or a fragment's start), only tabs and
  spaces before the `#`, no `\b` after the directive (`#iffy`, `#constant` are directives `#if`,
  `#const`), `#end` needs `[\t ]+if` (`#endif` is no directive), `#else` takes `[\t ]+if` when it
  follows (`#else if`), otherwise stops at `else` (`#elseif` is `#else` and the expression `if`).
  `error-message` needs at least one character after `#error`.
- **Strings** (`"(?:[^"\r\n]|"")*"(?!")`): doubled quotes inside, no line breaks but U+2028 and
  U+2029 are allowed. Backtracking never helps: the loop takes every doubled quote, and closing on
  a doubled quote's first half fails `(?!")`. So `"a""` at the end of a line has no string at its
  first quote; the next start, the doubled quote, is the string `""`.
- **Property**: one of `\r \n { ,`, then tabs and spaces, a name (`(?!\d)\w+`) or a string, then
  tabs and spaces and a `:` (`\s` is not used: U+00A0 before the `:` makes no property). The
  lookbehind character starts the match, so the order of matches is by it, not by the colon
  (`,"x,y:z":` is the property `"x,y:z"`, not `y`).
- **`number`**: `\b\d+(?:\.\d+)?(?:[ed][+-]\d+)?` then `\b`: the regex backs off from fraction
  and exponent to the first choice a `\b` follows (`1.5x` and `1.5e+3x` are the number `1`,
  `1e+5x` is none); the exponent needs a sign. `&h…` hex needs a `\b` after (`&hFFx` is none). One of `%&!#` follows optionally.
- **`i` without `u`**: only ASCII letters fold (`K`, `ſ`, `İ` don't), and `\w` is ASCII.
- **`class-name`**: `As` (any case) with a `\b` before it, at least one tab or space, a word.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                          | Caught by                                                                   |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| a number with a fraction not followed by `\b` doesn't back off to the integer (backtracking) | `number[0]`, random input (all kinds)                                       |
| the directive's lookbehind (`^[\t ]*`) may start before `from` (lookbehind edge)             | `directive-statement[0]`                                                    |
| `\r` doesn't stop a string (only `\n`; the string's character rule)                          | `string[0]`, random input (all kinds)                                       |
| hex digits `a-f` in lower case only (case folding of the `i` flag)                           | `number[0]`, random input (all kinds), real files                           |
| a comment ends only at `\n` (line terminators: `\r`, U+2028, U+2029)                         | `comment[0]`, random input (all kinds), real files, registered-grammar test |
| the property's lookahead skips `\s` instead of `[ \t]` (U+00A0 before the `:`)               | `property[0]`, random input (all kinds), registered-grammar test            |
| the overflow check misses directives starting with `E` (`#Else`, `#End If`, `#Error`)        | the registered-grammar test (the engine then loops: the worker dies)        |
| the overflow check looks at the found statement only, not the ones nested in it              | the registered-grammar test (explicit cases and random input)               |
| the overflow check ignores the `#error` exception (`#error #IF` would throw)                 | the registered-grammar test on random input                                 |
| class-name's loop bound `s + 4 < n` (misses `As x` at a fragment's end)                      | random input (all kinds), `class-name[0]`                                   |

A review planted eleven more (comment `\b` on ASCII letters only, an empty `error-message`, the
directive lookbehind or `#else if` taking U+00A0, no suffix after hex, U+00A0 before a function's
`(`, the property lookahead skipping only spaces, the string stopping at U+2028, one exponent
digit, word operators of two letters): all caught but the class-name bound above, which the pieces
`As x"s"`, `as y'c` and `AS\tz rem` (a one-character name at a fragment's end) now catch.

The lookbehind plant is caught only by the matcher comparison: in tokenizing, a non-greedy
pattern always searches a fragment from 0.

## Growth

`check-language`'s growth search after the review's fixes: 0 of 656 inputs over 8x. Before
them: 1 of 653 inputs over 8x, `{"a" : 2}f(As Integer` (8.5x for
ours, 6 ms). Measured again (ms, best of 3, built package, a loaded machine, load ~15-30):
16k 7.1, 64k 20.8, 256k 85.1, 1M 491; a plain line `a = 1 + f(b)\n` grows alike
(64k 16.6, 256k 80.4, 1M 476), so it is the machine (memory, GC), not the input. Earlier runs of
the search reported other inputs over 8x (21 of 653 at load 34), all linear when measured to 256k. The final run's one REVIEW was `,`
(8.1x, 6 ms): ms at 64k / 256k / 1M, `,` 9.9 / 65.6 / 272.8 and `,:` 17.5 / 103.9 / 464.5, the
same as `;` 9.7 / 66.8 / 317.4 and `;:` 23.6 / 107.9 / 475.9, which have no property candidates:
one token per character, not the property search.

**Quadratic in Prism** (rematch cascades; the growth search doesn't build them). Each string
swallows the comment that starts inside it and runs to the line's end; the rematch finds the comment
again on the rest after the string, and Prism's `.*` runs to the line's end each time. Ours finds
the end with `nextLineEnd` (indexed), and the string scan is memoized. Best of 3, ms:

| Unit              | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k | Ours 64k / 256k / 1M |
| ----------------- | ------------------- | -------------------- | -------------------- |
| `x"'"`            | 10.2 / 6.8 / 27.3   | 7.8 / 63.4 / 926.6   | 27.5 / 108.3 / 429.5 |
| `x"rem"`          | 0.9 / 3.8 / 18.4    | 3.6 / 43.3 / 654.8   | 15.1 / 71.3 / 303.0  |
| `,"'" `           | 1.1 / 4.5 / 28.2    | 12.2 / 191.5 / 2,952 | 28.7 / 106.1 / 463.3 |
| `,"'":`           | 15.7 / 5.3 / 27.6   | 17.6 / 24.9 / 343.4  | 33.4 / 126.9 / 745.3 |
| `,"'"\n`          | 4.2 / 3.4 / 8.3     | 8.2 / 98.5 / 1,564   | 8.3 / 58.3 / 277.1   |
| `,"` U+2028 `'" ` | 1.9 / 3.5 / 9.9     | 5.6 / 72.0 / 1,062   | 9.9 / 50.5 / 212.9   |
| `,"'"x:`          | 2.9 / 2.8 / 10.5    | 8.0 / 62.6 / 954.9   | 10.5 / 56.7 / 256.2  |
| `As "'"`          | 1.1 / 1.7 / 8.9     | 1.7 / 22.2 / 309.6   | 8.9 / 45.0 / 193.6   |

(The last four from a review, measured later on a quieter machine.) The first four, `"'"` and
`"a""` are `growth` cases in `test/parity/brightscript.test.ts`.

Probed by hand and linear for both (4k/16k/64k): `"'`, `'"`, `"'"`, `"a""`, `"""`, `,"a`, `,x `,
`rem "`, `#if "'\n`, `As `, `\n"`, `"a""'`, `{a:`, `"rem"`, `,"""`, `""'`, `a,"""`, `"#if\n`,
`"\n#if "`, `,"'`, `{"a`, `"'\n`, `,"a""`, `:"'`, `{a `, `\n{"a""b" `, `rem rem"`, `,x"':`, and
at 64k/256k/1M for ours `{"'":`, `,"a""'":`, `"'""`, `#if x"'"`.

**Nested directives** (quadratic in both, as C's `#a `): a directive whose expression starts with
another directive (`#if #if #if …` on one line, or `#else ` repeated) nests one level per
directive, and each level tokenizes the rest of the line again. Past 500 levels ours throws (see
the overflow section above) as soon as it finds the outer statement; Prism overflows its stack
at about 1,250 levels. Ms, best of 3:

| Unit     | Ours 125 / 250 / 500 / 501 levels | Prism 125 / 250 / 500 / 501 levels |
| -------- | --------------------------------- | ---------------------------------- |
| `#if `   | 3.6 / 3.6 / 13.9 / 0.0 (throws)   | 0.8 / 0.7 / 1.5 / 3.3              |
| `#else ` | 2.1 / 4.1 / 15.7 / 0.1 (throws)   | 0.5 / 0.7 / 1.9 / 2.0              |

Pieces that end right after their directive (`#else  if`, `#end\tif`, `#if #if a`) end with a line
break so the growth search doesn't build such nests.

## Speed

From `check-language` (151 files, 1,018,126 characters):
`warmMs {"ours":47.8,"prism":32.3}`, ratio 1.48; cold 105.3 ms against 52 ms (after the
review's fixes; earlier runs: warm 90.3 against 65, ratio 1.39, on a loaded machine; warm 61.4
against 42.3, ratio 1.45).

## For a reviewer

- The corpus is GitHub's 140 files (`rokudev/samples`, already in `test/corpus/github.json`) and
  Prism's fixtures; RosettaCode has no BrightScript and this machine has no `.brs` files, so there
  is no `test/corpus/brightscript.txt`. All real files use lower-case directives only.
- The overflow emulation is the one design decision here: the registered grammar's directive
  matcher throws (a `RangeError`, as Prism's), so the matcher comparison runs on
  `brightscriptExact`. Raw `tokenize(text, brightscriptExact)` on a directive in other case does
  not terminate (it is exported for the suite only).
- `keyword`, `boolean` and `constant` compare a whole word, lowered (ASCII only, as `\w` is), with
  a set: with `\b` on both sides at most one alternative can match at a position, so the regex's
  order doesn't matter.
