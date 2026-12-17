# LOLCODE

`src/languages/lolcode.ts`, from `prism-lolcode.js` as Obsidian loads it. No other component
changes it, it has no hook and no other language inside it. The effective grammar
(`scripts/dump-grammar.ts lolcode 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment` (block, line), `string` (greedy; inside: `variable`, three `symbol`s), `number`,
`symbol` (lookbehind; inside: `keyword`), `label` (lookbehind, alias `string`), `function`
(lookbehind), `keyword` (lookbehind; and `'Z`), `boolean`, `variable`, `operator` (all
lookbehind), `punctuation`. No flags except `i` on the hex `symbol` inside strings. The only
shared file that changed is `registry.ts`, which is generated.

## Prism quirks reproduced

- **Lookbehind `(^|\s)` without `m`**: `^` is only the start of the fragment (the text between
  tokens), and `$` in the `(?=\s|,|$)` lookahead only its end. So `VISIBLE"x"` has `VISIBLE` as a keyword (the string's start is the fragment's end), and so
  has `"x"AN` (the fragment after the string starts at `^`). `\s` is JavaScript's: U+00A0, U+2028, `\v` and the like separate words too.
  But the spaces inside the phrases (`I HAS A`, `BOTH SAEM`, the `A ` of a type, the space after
  `IM IN YR`) are U+0020 only.
- **Phrase alternatives in order**: the keyword list is ported as the regex has it, with the
  optional ` A` expanded greedy-first (`IS NOW A` before `IS NOW`, `ITZ A` before `ITZ`, `LIEK A`
  before `LIEK`); the first alternative followed by `\s`, `,` or the end wins (`KTHXBYE` is
  `KTHX` failing the lookahead, then `KTHXBYE`). `O RLY?` and `WTF?` need their `?`.
- **`symbol`**: `(?:A )?` is tried first, but giving it back can never help (no type name starts
  with `A`): `A A YARN` is no symbol at the first `A`, `A YARN` at the second. Its inner `A`
  keyword is `A(?=\s)`.
- **`label` / `function`**: the token is the name only (`[a-zA-Z]\w*`, ASCII letter first);
  the prefix (`IM IN YR `, `HOW IZ I `, `I IZ `, `IZ `) is the lookbehind. `HOW IZ I 1` has no
  function at `HOW` but `I` as a function after `IZ `.
- **`comment`**: `OBTW` needs a `\b` before it and a `\s` after; the lazy body stops at the first
  `TLDR` with a `\s` before it (at least one character after the `OBTW`'s `\s`: `OBTW TLDR` is
  not a comment, `OBTW  TLDR` is) and a `\b` after. Without such a `TLDR` there is no block
  comment at all (none for a later `OBTW` either). `BTW` needs a `\b` before and at least one
  character before the line's end (U+2028/U+2029 end it): `BTWx` is a comment, `xBTW` is not.
- **`string`** (`"(?::.|[^":])*"`, greedy): `:` escapes the next character (a quote too) but not
  a line terminator: `"a:` + line break never closes. A quote taken by `:.` is never at an
  iteration's end, so backtracking can't close the string earlier: where the loop stops decides.
  Inside: `:{…}`, `:(hex)` (`i` without `u`: ASCII hex letters only), `:[…]` (each needs at
  least one character), and `:)`, `:>`, `:o` (lower case only), `:"`, `::`.
- **`number`**: `(?:\B-)?`: a `-` is a sign only after a non-word character; `x-1` is the number
  `1`. `1.` keeps its dot, `.5` needs a non-word character before the dot, digits after a word
  character (`a1`, `_1`) are no number.
- **`punctuation`**: `...` (exactly the first three of a run of dots), `…`, `,`, `!`.

## Planted bugs (recipe step 5)

Each one was planted on its own in a saved copy of the module and restored with `cp`:

| Bug                                                                     | Caught by                                                             |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| string: `:` before a line terminator continues (line terminator)        | `string[0]`, random input (all three)                                 |
| string: `:` doesn't escape the next character (escape rule)             | `string[0]`, random input (all three), real files                     |
| lookbehind `\s` may start before `from` (lookbehind edge)               | `symbol[0]`, `keyword[0]`, `boolean[0]`, `variable[0]`, `operator[0]` |
| `:(hex)` lower case only (case folding)                                 | `string[0] > symbol[0]`, random input (all three), real files         |
| `IS NOW` tried before `IS NOW A` (alternation order)                    | `keyword[0]`, random input (all three), real files                    |
| `ITZ` tried before `ITZ A` (alternation order)                          | `keyword[0]`, random input (all three), real files                    |
| block comment with an empty body (`OBTW TLDR`; lazy edge)               | `comment[0]`, random input (all three)                                |
| line comment's `.+` crosses U+2028 (line terminator)                    | `comment[1]`, random input with other whitespace, long random input   |
| number: `1.` stops before the dot unless a digit follows (backtracking) | `number[0]`, random input (all three)                                 |
| number: `\B` before `-` ignores `_` (boundary)                          | `number[0]`, random input (all three)                                 |
| symbol: `A ` not given back when no type follows (backtracking)         | not caught: equivalent (no type name starts with `A`)                 |

## Growth

The growth search (`scripts/growth.ts`, 594 inputs) finds nothing over 8x. Probing by hand
(repeat units at 4k and 16k characters, best of three, ms):

| Unit          | Ours 4k → 16k     | Prism 4k → 16k      | Cause in Prism                                                   |
| ------------- | ----------------- | ------------------- | ---------------------------------------------------------------- |
| `":`          | 4.5 → 18.5 (4.1x) | 7.3 → 114.6 (15.7x) | every quote's string scans to the end (`:"` pairs, never closes) |
| `:"`          | 4.4 → 21.2 (4.8x) | 6.1 → 111.9 (18.4x) | the same                                                         |
| `"BTW "`      | 0.9 → 2.6 (3.0x)  | 1.7 → 25.6 (14.9x)  | each string swallows a line comment (rematch cascade)            |
| `OBTW xTLDR ` | 0.7 → 1.5 (2.0x)  | 0.3 → 4.4 (15.0x)   | the lazy body tries every `TLDR` without a space before it       |

Ours memoizes the string's body scan by position (`lolcode-string`), and a block comment without
a valid close ends the search (no later `OBTW` can have one). These four are `growth()` cases in
`test/parity/lolcode.test.ts`. Other units mixing openers (`"OBTW `, `OBTW "`, `"\nBTW x`,
`" OBTW TLDR"`, `OBTW "\nTLDR`, `"a:\n`, `1 "`, `IT "`, …) are linear in both.

## Speed

`scripts/check-language.ts lolcode`, 113 files, 70,998 characters: warm 5.0 ms against Prism's
4.1 ms (1.22x; cold 32.9 against 18.9 ms). The lookbehind patterns skip to an ASCII first letter
of one of their phrases with a `\s` before it (a table lookup before the `\s` test), and
`number` classifies characters by table and skips whole words.

## Corpus

No LOLCODE files exist on this machine (`test/corpus/lolcode.txt` says so), and
`test/corpus/github.json` lists none: the corpus is RosettaCode's solutions (about 100) and
Prism's 9 fixtures.
