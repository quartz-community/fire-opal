# purescript

`src/languages/purescript.ts`: prism-purescript.js as Obsidian loads it,
`Prism.languages.extend('haskell', …)`. No other component modifies it, and it has no hook. Prism
knows it as `purescript` and `purs`. It requires `haskell`; its inside grammars (`import-statement`,
`hvariable`, `constant`) are its own copies (built here, not Haskell's objects). Greedy: `string`
and `operator[0]` (infix names in backticks).

Token types, in Obsidian's order: Haskell's (`comment`, `char`, `string`, `keyword`,
`import-statement`, `builtin`, `number`, `operator`, `hvariable`, `constant`, `punctuation`), with
`keyword`, `import-statement`, `builtin` and `operator` replaced in place by `extend`.

Shared file changed: `src/languages/haskell.ts` exports `haskellMatchers` (comment, char, string,
number, infix, operator, hvariable, constant, and the `moduleNameEnd` helper), a minimal export,
no behaviour change. PureScript reuses those matchers unchanged (their Prism regexes are the same
objects or clones of them; the suite compares each against Prism's purescript regex). Apart from
that, only `registry.ts` (generated).

## Prism quirks reproduced

Everything Haskell's matchers reproduce (see [haskell.md](haskell.md)): comments' symbol
lookbehind, char escapes, string gaps, number backtracking, qualified chains. In addition:

- `keyword`: `\b(?:ado|case|…|where)\b|∀`. `derive` and `ado` and `forall` are keywords;
  Haskell's `deriving` is not (it is an hvariable). `∀` (U+2200) is a keyword anywhere, inside a
  word too (`x∀y`). It is no word character, so it never starts where a keyword does, and a
  keyword right before it ends at a boundary (`do∀` is two keywords): the matcher finds the first
  `∀` (`nextOccurrence`) and searches the words only in the text before it.
- `import-statement` (`m`, lookbehind `^[\t ]*`): Haskell's without `qualified` (neither in the
  pattern nor in the inside keywords): `import qualified Data.Map` is no import (`qualified` is an
  hvariable). `\s+` takes any JavaScript whitespace (U+00A0, line breaks: `import A⏎as B` is one
  import); the indentation before `import` only tabs and spaces.
- `builtin`: PureScript's list (`absurd`, `identity`, `unit`, `void`, `when`, …). Haskell's
  builtins that aren't in it (`putStrLn`, `length`, `foldl`) are hvariables.
- `operator`: `[Haskell's infix (greedy), Haskell's symbol run, Unicode symbols]`. Haskell's
  composition (`(\s)\.(?=\s)`) is gone: a lone `.` is `punctuation`.
  - `operator[2]`: one UTF-16 unit of a class of math, currency, modifier and other symbols from
    U+00A2 to U+FFFD (no `u` flag: astral symbols such as emoji are two surrogates, neither
    matched). Kept as 141 ranges in a 64k-entry table. `∀` never gets here (keyword first). Each
    symbol is its own token (`→→` is two operators).

## Planted bugs

Each bug was planted alone in a copy of `purescript.ts`, the suite run, and the file restored
from the copy (`cp`, compared with `cmp`):

| Bug                                                                                             | Caught by                                                      |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| import: `as` group taken without an upper-case name after it (an optional group's backtracking) | `import-statement[0]`, random tokens (all kinds, `purs` alias) |
| import: any `\s` allowed in the `^[\t ]*` lookbehind (lookbehind edge)                          | `import-statement[0]`, random tokens (all kinds)               |
| Unicode symbols: the last character of each range left out (character-class edges)              | `operator[2]`, random tokens (all kinds)                       |
| keyword: a keyword after a `∀` preferred to the `∀` (leftmost order of the alternation)         | `keyword[0]`, random tokens (all kinds), real files            |
| import: line start only after `\n` (`^` with `m` after `\r`, U+2028, U+2029: line terminators)  | `import-statement[0]`                                          |

Case folding (`number`'s `i`) and the escape rules (`char`, `string`) are Haskell's matchers,
whose planted bugs are in haskell.md; the PureScript suite compares them too.

## Growth

`scripts/growth.ts purescript` (via check-language): 0 of 792 inputs grow faster than 8x for 4x
the text. Hand probes of mixed openers, 4k → 16k characters (ms, one run, this machine under
load):

| Unit        | Ours       | Prism               |
| ----------- | ---------- | ------------------- |
| `∀{-`       | 2.9 → 5.1  | 3.1 → 20.4 (6.6x)   |
| `→{-`       | 0.7 → 2.7  | 1.9 → 19.2 (10.3x)  |
| `{-∀`       | 0.8 → 3.4  | 1.7 → 19.8 (11.8x)  |
| `"{-`       | 4.2 → 4.2  | 2.2 → 19.6 (9.1x)   |
| `"\`        | 1.7 → 5.9  | 5.3 → 82.6 (15.5x)  |
| `A.A.`      | 0.9 → 2.9  | 8.5 → 133.9 (15.8x) |
| `A'b.`      | 3.2 → 11.4 | 3.9 → 57.5 (14.7x)  |
| `--⏎{-`     | 0.8 → 2.4  | 2.0 → 28.1 (13.9x)  |
| `` `a`{- `` | 0.6 → 2.3  | 0.8 → 9.3 (11.8x)   |

Also linear in both: `∀`, `do∀`, `∀x`, `x∀{-`, `A.∀b.`, `M.x∀`, `"∀`, `import A{-`. Nothing
needed fixing beyond what Haskell's matchers already do; the Prism-quadratic ones are in
`test/parity/purescript.test.ts` (`growth`).

## Speed

From `check-language`: 146 files, 493,532 characters; warm: ours 36.1 ms, Prism 23.5 ms
(ratio 1.54); cold: ours 78.5 ms, Prism 44.4 ms.

## Corpus

No RosettaCode category for PureScript. 134 GitHub files (`test/corpus/github.json`), Prism's
fixtures, and one local file (`test/corpus/purescript.txt`: nixpkgs' minimal PureScript test
module; this machine has no other `.purs` files).

## For a reviewer

- The keyword matcher slices the fragment before the first `∀` (`text.slice(0, q)`) to bound the
  word search; the `\b` at the slice's end holds because `∀` is no word character.
