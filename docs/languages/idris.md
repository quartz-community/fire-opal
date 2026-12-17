# idris

`src/languages/idris.ts`: prism-idris.js as Obsidian loads it. It is
`Prism.languages.extend('haskell', …)`: `comment` and `keyword` replaced in place, `builtin` set
to `undefined` (the key stays, Prism skips it; our grammar leaves it out), and an
`import-statement` inserted before `keyword` (Haskell's own `import-statement` is dropped by
`insertBefore`). No other component modifies it, and it has no hook. Prism knows it as `idris`
and `idr`. Effective order (`scripts/dump-grammar.ts idris 3`): comment, char, string,
import-statement, keyword, number, operator (3), hvariable, constant, punctuation. Greedy:
`string` and `operator[0]` (infix names in backticks).

`char`, `string`, `number`, `operator`, `hvariable`, `constant` and `punctuation` are Haskell's
regexes unchanged, so the grammar reuses Haskell's pattern objects (see
[haskell.md](haskell.md) for their quirks); the suite tests them again here, and checks that
Prism's `hvariable` and `constant` insides are alike to Haskell's (`inside, Prism has haskell's
…`). The `import-statement` inside (`punctuation: /\./`) is Idris's own. No shared file changed
apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`(?:(?:--|\|\|\|).*$|\{-[\s\S]*?-\})`, `m`): unlike Haskell's, no lookbehind and
  no condition on what follows: `x--y`, `+--`, `---`, `-->` and `||||` all start a comment that
  runs to the end of the line (`.` stops at `\n`, `\r`, U+2028, U+2029). `|||` (Idris's doc
  comments) is one too, and so is the `|||` in `x|||y`. A `{-` is closed by the first `-}` after
  it (`{-}` is no comment, `{--}` is; no nesting). An unclosed `{-` is nothing, and since no `-}`
  follows it, no later `{-` is closed either: the leftmost `--`/`|||` is then the match (also the
  `--` inside `{--`).
- `import-statement` (`(^\s*import\s+)[A-Z][\w']*(?:\.[A-Z][\w']*)*`, `m`, lookbehind): the token
  is the module name only (the lookbehind group holds `import` and the spaces after it; `import`
  itself is a `keyword`). `\s*` before `import` crosses line breaks and takes U+00A0, `\v` and
  the like, so `import` after any whitespace since a line start (or a fragment's start, i.e.
  right after a token) counts; `x import A` doesn't. No `qualified`, `as` or `hiding` (Idris's
  `import public A` is no import statement: `p` is no upper-case letter). A `.` not followed by an
  upper-case letter ends the name (`import Foo.bar` is the name `Foo`).
- `keyword`: whole words (`\b` both sides), case-sensitive; `Type` is the only capitalized one,
  and Haskell's `deriving`, `newtype`, `primitive`, `type` are not keywords here. Haskell's
  `builtin` list is gone: `map`, `show` are `hvariable`s.

## Planted bugs (all caught)

| Bug                                                                                       | Caught by                              |
| ----------------------------------------------------------------------------------------- | -------------------------------------- |
| line comment ends at `\n` only (not `\r`, U+2028, U+2029)                                 | `comment[0]`, random input, long input |
| `import`'s line start may lie before `from` (lookbehind starting before the search start) | `import-statement[0]`                  |
| whitespace after `import` is space, tab or `\n` only (not `\s`)                           | `import-statement[0]`, random input    |
| block comment close searched from `{-`+1 (`{-}` taken as a comment)                       | `comment[0]`, random input, real files |
| module name may start with a lower-case `a` (case rule)                                   | `import-statement[0]`, random input    |
| unclosed `{-` before a `--` gives no match (no fallback to the line comment)              | `comment[0]`, random input             |

## Growth

`scripts/growth.ts idris` (747 inputs) flagged two, at 6 ms: `"  import A"` (ours 8.7x, Prism
3.2x) and `"\timport B"` (ours 8.9x, Prism 17.4x). Measured at larger sizes both are linear and
on par with Prism (timer noise at 6 ms): `"  import A"` 64k 9.5 ms / 256k 52 ms / 1M 199 ms
(Prism 8.0 / 52 ms at 64k / 256k); `"\timport B"` 64k 9.0 / 256k 45 / 1M 219 ms (Prism 13.9 /
56 ms). Each fragment after a module name starts a "line" (`^` at a fragment's start), and the
backward walk to a line start stops at the previous non-space character, so each `import` walks
only its own whitespace.

Rematch cascades probed by hand (units repeated to 4k, 16k, 64k, then 256k and 1M for ours):
Prism is quadratic wherever an unclosed `{-` repeats, since its lazy body scans to the end at
each one; ours finds `-}` by lookup:

| Unit         | Prism 4k / 16k / 64k    | Ours 64k / 256k / 1M |
| ------------ | ----------------------- | -------------------- |
| `{-"`        | 5.2 / 44.9 / 573 ms     | 5.3 / 57 / 281 ms    |
| `"{-`        | 6.3 / 38.0 / 460 ms     | 17.5 ms at 64k       |
| `"\|\|\|⏎{-` | 1.2 / 10.5 / 131-159 ms | 8.6 / 56 / 293 ms    |
| `{-`` `a` `` | 0.9 / 16.7 / 243 ms     | 9.6 ms at 64k        |
| `"\{-`       | 1.5 / 20.2 / 219 ms     | 7.8 ms at 64k        |

Linear in both: `"--⏎`, `--"⏎`, ``"`a``, `` `a" ``, `"|||`, `"\`, `|||"`, `{-"-}"`,
`import A"`, `"import A⏎`, `x import A`, `{--`. The growth tests (`test/parity/idris.test.ts`)
cover the block comment openers, the import lines and the escaped unclosed strings.

## Speed

`check-language` (final run): 180 files, 1,021,982 characters; warm ours 90.0 ms, Prism 72.3 ms
(1.24x); cold ours 215 ms, Prism 124 ms. (An earlier run: warm 127.5 vs 95.9 ms, 1.33x.) The
growth search's two flags from the first run (see Growth) were gone in the final run (0 of 747).

## For a reviewer

- No Idris files exist on this machine (searched `/nix/store`, `/usr/share`, `~` and `/` for
  `*.idr`, `*.lidr`): the corpus is RosettaCode's 34 solutions, the 137 GitHub files already in
  `test/corpus/github.json`, and Prism's fixtures (180 files in all).
- The grammar reuses Haskell's pattern objects (and so Haskell's `haskell-string` and
  `haskell-chain` memos): the regexes are the same, and the memos depend only on the text.
