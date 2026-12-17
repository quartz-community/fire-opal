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
  Prism does, same tokens elsewhere) and on the real files.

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
directive matcher finds such a statement (the check: the inner `directive` doesn't match the
statement's start), which the rehype plugin catches and leaves the block as text, as with other
inputs Prism can't tokenize. `tokenize(text, brightscriptExact)` must not be called on such input.

The fuzz pieces are split for this: `PIECES` (the language-level comparison, the growth search)
never make such a directive (every `#` is followed by a lower-case directive or by something that
is none, and no piece ends in `#`); `MATCHER_PIECES` add upper- and mixed-case directives, bare
`#`, `#end ` and the like for the matchers' own comparison and the overflow test.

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

The lookbehind plant is caught only by the matcher comparison: in tokenizing, a non-greedy
pattern always searches a fragment from 0.

## Growth

`check-language`'s growth search: 1 of 653 inputs over 8x, `{"a" : 2}f(As Integer` (8.5x for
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

| Unit     | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k | Ours 64k / 256k / 1M |
| -------- | ------------------- | -------------------- | -------------------- |
| `x"'"`   | 10.2 / 6.8 / 27.3   | 7.8 / 63.4 / 926.6   | 27.5 / 108.3 / 429.5 |
| `x"rem"` | 0.9 / 3.8 / 18.4    | 3.6 / 43.3 / 654.8   | 15.1 / 71.3 / 303.0  |
| `,"'" `  | 1.1 / 4.5 / 28.2    | 12.2 / 191.5 / 2,952 | 28.7 / 106.1 / 463.3 |
| `,"'":`  | 15.7 / 5.3 / 27.6   | 17.6 / 24.9 / 343.4  | 33.4 / 126.9 / 745.3 |

These four, `"'"` and `"a""` are `growth` cases in `test/parity/brightscript.test.ts`.

Probed by hand and linear for both (4k/16k/64k): `"'`, `'"`, `"'"`, `"a""`, `"""`, `,"a`, `,x `,
`rem "`, `#if "'\n`, `As `, `\n"`, `"a""'`, `{a:`, `"rem"`, `,"""`, `""'`, `a,"""`, `"#if\n`,
`"\n#if "`, `,"'`, `{"a`, `"'\n`, `,"a""`, `:"'`, `{a `, `\n{"a""b" `, `rem rem"`, `,x"':`, and
at 64k/256k/1M for ours `{"'":`, `,"a""'":`, `"'""`, `#if x"'"`.

**Nested directives** (quadratic in both, as C's `#a `): a directive whose expression starts with
another directive (`#if #if #if …` on one line, or `#else ` repeated) nests one level per
directive, and each level tokenizes the rest of the line again. Prism overflows its stack at
16k characters; ours keeps going (the rehype plugin leaves a block nested deeper than 1,000
levels as text):

| Unit     | Ours 1k / 4k / 16k | Prism 1k / 4k / 16k |
| -------- | ------------------ | ------------------- |
| `#if `   | 6.1 / 32.3 / 302.5 | 3.3 / 11.6 / throws |
| `#else ` | 1.2 / 17.3 / 248.2 | 0.5 / 5.3 / throws  |

Pieces that end right after their directive (`#else  if`, `#end\tif`, `#if #if a`) end with a line
break so the growth search doesn't build such nests.

## Speed

From `check-language` (151 files, 1,018,126 characters):
`warmMs {"ours":90.3,"prism":65}`, ratio 1.39; cold 227 ms against 124.4 ms (final run; an
earlier, quieter one: warm 61.4 against 42.3, ratio 1.45; cold 131 against 85.2).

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
