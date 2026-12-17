# Agda

`src/languages/agda.ts`, from `prism-agda.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `string` (the only greedy one), `punctuation`,
`class-name`, `function`, `operator`, `keyword`. No inside grammars, no aliases.

## Prism quirks reproduced

- **Character classes are JavaScript's, not Unicode's** (no `u` flag): `\b` and `\w` are ASCII,
  so `λx`, `ℕ`, `Set₁` and `Setω` behave as `\b` sees them (`Set` is a keyword in `Set₁` and
  `Setω`: the subscript isn't a word character). `\s` is ECMAScript's (U+00A0, U+2028, U+3000 …).
- **`comment`** (`\{-[\s\S]*?(?:-\}|$)|--.*`, no `m`): an unclosed `{-` runs to the end of the
  text (of the fragment: the pattern isn't greedy), and `{-}` isn't closed by its own `-`. `---`
  and `x--` start comments (no lookbehind). Agda's nested comments (`{- {- -} -}`) end at the
  first `-}`.
- **`string`**: a backslash takes `\r\n` together or any one character (also a line break); an
  unescaped `\r` or `\n` leaves the quote unclosed (it opens nothing, and the next quote is tried),
  U+2028 and U+2029 don't.
- **`class-name`** (`((?:data|record) +)\S+`): no `\b`, so `data` or `record` may end another
  word (`metadata x` gives a class name `x`). The spaces are U+0020 only: a tab or U+00A0 after
  them fails (` +` giving one back leaves `\S+` at a space). `\S+` takes everything up to the
  next whitespace or the fragment's end: `punctuation` runs first, so `data X⦃` gives `X` (the
  `⦃` is already a token), while `data X:` gives `X:`.
- **`function`** (`(^[ \t]*)(?!\s)[^:\r\n]+(?=:)`, `m`): `^` holds after `\n`, `\r`, U+2028 and
  U+2029, but the name runs across U+2028 and U+2029 (only `:`, `\r`, `\n` stop it). The name is
  everything before the first `:` of the line (`x y z :` is one function token, the trailing
  space included). On fragments, every fragment start is a `^`.
- **`operator`** (`(^\s*|\s)(?:[=|:∀→λ\\?_]|->)(?=\s)`, no `m`): at a fragment's start any
  leading whitespace is taken; elsewhere exactly one whitespace character before the operator.
  Whitespace (any kind) must follow, so an operator at the end of a fragment is none.
- **`keyword`**: the alternation's order (`in` before `inductive`, `infix` before `infixl`)
  only matters through `\b`; `eta-equality` matches after any non-word character
  (`x-eta-equality`).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                          | Caught by                                                 |
| ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| A backslash before `\r\n` takes only the `\r` (escape rule)                  | `string[0]`, random input (all three kinds)               |
| `function`'s name runs across `:` to the last one on the line (backtracking) | `function[0]`, random input (all three kinds), real files |
| `operator`'s whitespace may lie before `from` (lookbehind edge)              | `operator[0]`                                             |
| U+2028 ends `function`'s name (line-terminator rule)                         | `function[0]`, random input (all three kinds)             |
| `class-name`'s spaces take tabs                                              | `class-name[0]`, random input (all three kinds)           |
| `{-}` closed by its own `-`                                                  | `comment[0]`, random input (all three kinds)              |
| `class-name`'s `\S+` ends only at ASCII whitespace (Unicode `\s`)            | `class-name[0]`, random input (all three kinds)           |
| `operator`'s `(?=\s)` holds at the end of the text                           | `operator[0]`, random input (all three kinds), real files |

The lookbehind plant shows only in the matcher test: in a tokenize, a non-greedy pattern runs on
its fragment from 0, so `from` never lies after a usable lookbehind character. Agda has no `i`
flag anywhere (no case folding to plant).

## Growth

Fixed: `record ` repeated was quadratic (ms at 4k / 16k / 64k / 256k: 1.3 / 6.8 / 102.6 /
1619.1; Prism 0.6 / 0.6 / 2.4 to 64k): `class-name` searched for `data` with `indexOf` on every
fragment, and `data` never occurs. It now finds `data ` and `record ` by lookup
(`nextOccurrence`): 3.2 / 2.6 / 5.4 / 14.1.

Rematch cascades probed by hand (CPU ms, best of 3, built package; ours at 4k / 16k / 64k /
256k, Prism to 64k). Prism is quadratic on these (a greedy string swallows the comment that
starts inside it, and the comment is matched again on the rest); ours is linear. They are the
growth cases in `test/parity/agda.test.ts`, with `record `:

| Unit     | Ours 4k / 16k / 64k / 256k | Prism 4k / 16k / 64k |
| -------- | -------------------------- | -------------------- |
| `"--"`   | 8.7 / 3.0 / 8.4 / 43.6     | 4.2 / 25.3 / 209.0   |
| `"{-"`   | 0.5 / 1.9 / 7.5 / 46.5     | 4.0 / 43.9 / 616.7   |
| `"\`     | 3.9 / 3.9 / 14.6 / 85.2    | 8.1 / 125.1 / 1694.8 |
| `"a\"--` | 0.5 / 2.2 / 7.9 / 37.0     | 1.3 / 9.7 / 130.8    |

`"\` repeated: every quote opens a string whose escapes run over all later quotes to the end;
the body scan is memoized (`agda-string`), so each quote's failed scan costs a lookup.

Other units probed, linear in both (ours at 64k / 256k / 1M where the 64k-to-256k step looked
large): `{-"`, `"-}"`, `--"\n"` (8.1 / 80.0 / 315.5), `"\\"`, `"a\"` (8.3 / 47.9 / 175.9), `"\n`,
`"\r`, `"{-"--`, `"--"{-`, `"--"\n` (18.2 / 83.0 / 346.0), `record "`, `data "x" `, `f "x:" :`,
`" --"` (15.5 / 70.5 / 329.1), `{--}"`, `"{-}"` (6.8 / 42.3 / 194.1), `" = "`,
`"--" = \n` (13.3 / 74.7 / 352.7), `}` (21.9 / 106.2 / 431.2), `""` (13.1 / 68.9 / 311.0).

`check-language`'s growth search: the first run (load average 32) flagged 12 inputs at 8.1x to
16.5x, all at 5 to 8 ms for the larger text. `record ` was the quadratic one (fixed above); the
rest measured linear by hand (`}`, `""`, `-}` above; `.-- c\nmutual` 6.9 / 9.7 / 5.1 / 30.7 at
4k / 16k / 64k / 256k). After the fix: 0 of 565 inputs grow faster than 8x.

## Speed

`check-language` (150 files, 820,640 characters). First run: warm ours 92.3 ms / Prism 43.6 ms
(ratio 2.12). After table lookups for `punctuation` and `operator` (searched by the operator's
character, not by whitespace) and no `nextLineEnd` at a `\n` or `\r` in `function`:
`compare-speed` 1.55 to 1.92 on a loaded machine; `check-language` runs: cold 90.7 / 56.1 ms,
warm 43.1 / 25.3 ms (ratio 1.70); final run cold 122.9 / 75.8 ms, warm 51.4 / 29.6 ms (ratio 1.74). `keyword` (the shared `words` matcher) is the largest matcher
in a profile (~11%), then `operator` and `function` (~8% each).

## For a reviewer

- The corpus is thin on local files: this machine has only NixOS's `HelloWorld.agda` (in several
  store paths; one listed). RosettaCode gives 28 Agda solutions, GitHub 116 files
  (`test/corpus/github.json`), plus Prism's 5 fixtures: 150 files, 820k characters.
- Agda code is dense in tokens (punctuation, operators, one `function` per signature), so the
  engine's own list work (`matchGrammar`, string slicing) is about a third of our time; the
  matchers are table lookups and single passes.
- `function`'s search skips line starts inside a run that ended without a `:` (U+2028 line
  starts inside it end at the same place and fail alike), so a line full of U+2028 is linear.
