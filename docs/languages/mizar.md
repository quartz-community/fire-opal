# Mizar

`src/languages/mizar.ts`, from `prism-mizar.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (`::.+`), `keyword` (`@proof\b` or a listed word between
`\b`s), `parameter` (`\$(?:10|\d)`, alias `variable`), `variable` (`\b\w+(?=:)`), `number`
(`(?:\b|-)\d+\b`), `operator` (`\.\.\.|->|&|\.?=`), `punctuation` (`\(#|#\)|[,:;\[\](){}]`).
No pattern is greedy, has a lookbehind, flags or an `inside` grammar, so there are no rematches:
each pattern runs on the fragments the earlier ones left (`\b`, `(?=:)` and `.+` stop at a
fragment's edge).

## Prism quirks reproduced

- **`::.+` needs a character after `::`**: `::` right before a line terminator (LF, CR, U+2028,
  U+2029) or at the end of the text is no comment; the search goes on from the next colon
  (`:::` is a comment from its first colon). `.` stops at U+2028/U+2029 too.
- **Keywords are case-sensitive whole words** (no `i` flag): `Theorem`, `BEGIN`, `ends`, `sets`
  and `iffy` are no keywords. The optional endings (`clusters?`, `iff?`, `definitions?`,
  `vocabular(?:ies|y)`, …) are spelled out: as every alternative is all word characters between
  two `\b`, a match is exactly a whole word run and the order of alternatives can't change it, so
  a set lookup replaces the alternation. `vocabular` alone is no keyword.
- **`@proof\b`**: `@proofs` and `@proof1` are no keyword (and `proofs`, `proof1` aren't
  either); `@ proof` gives the keyword `proof`.
- **`parameter`**: `$10` is tried before `$1`, so `$105` is `$10` and the number `5` (the
  parameter token cuts the fragment, and `\b` holds at the new fragment's start); `$0` is a
  parameter, `$a` is not.
- **`variable`**: a word run directly before `:` (`A1:`, `TARSKI:def 1` gives `TARSKI`); a space
  between them (`a :`) is no label. Keywords are matched first, so `proof:` stays a keyword.
- **`number`**: `-` is its own alternative with no `\b` before it, so `a-1` has the number `-1`;
  digits must not be followed by a word character (`1a`, `1_` are no numbers) and need a non-word
  character (or the fragment's start) before them (`a1` has no number).
- **`operator`** at each start: `...` then `.=` then `=` (`..=` is `.` text plus `.=`); `->`,
  `&`.
- **`punctuation`**: `(#` before `(`; a `#` only as `#)`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                               | Caught by                                                         |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `-` alternative of `number` refused after a word character (lookbehind-like edge) | `number[0]`, random input (all three kinds), real files (5 tests) |
| `::` followed by CR or U+2028 taken as a comment (line-terminator rule)           | `comment[0]`, random input (all three kinds) (4 tests)            |
| `$10` not tried before `$1` (alternation order / backtracking)                    | `parameter[0]`, random input (all three kinds), real files        |
| keywords compared case-insensitively (case-folding rule)                          | `keyword[0]`, random input (all three kinds), real files          |
| `@proof` without the `\b` after it                                                | `keyword[0]`, random input (all three kinds) (4 tests)            |

The grammar has no escapes; the `$10` alternation and the `\b` edges take their place.

## Growth

`check-language`'s growth search: 0 of 603 inputs grow faster than 8x for 4x the text.

Probed by hand (units repeated to 16k and 64k characters, ms best of 3, built package, ours /
Prism): `::\n` 2.4 / 2.6 → 11.2 / 13.0, `$$1` 1.7 / 1.4 → 8.0 / 9.6, `x:` 1.4 / 1.5 → 11.3 /
11.2, `1-` 1.6 / 1.2 → 6.9 / 7.9, `(#` 1.0 / 0.6 → 2.8 / 4.7, and `::`, `$`, `@`, `@proofx`,
`-`, `-1a`, `1a`, `#`, `...`, `.`, `a :`, `proof `, `a1-`, `::x\n$1`: all linear for both. One
word of 256k characters: 6 ms. As no pattern is greedy there are no rematch cascades; every
matcher is one pass that stops at its first match, so each fragment is scanned once per pattern.
Inputs without any match (`$`, `-1a` repeated) are a few times slower than Prism's native regex
scan in absolute terms (3 ms against 0.6 ms at 64k), but linear.

## Speed

`check-language`: 16 files, 836,492 characters; warm: ours 46.4 ms, Prism 49.2 ms (ratio 0.94);
cold: ours 92.7 ms, Prism 82.8 ms.

## Corpus

Thin: RosettaCode has no Mizar, there are no Mizar files on this machine
(`test/corpus/mizar.txt` lists none), so the real code is the 10 GitHub files
(`MizarSystem`, Mizar Mathematical Library articles) and Prism's 6 fixtures. The MML articles are
large and varied (environ sections, definitions, schemes, proofs, `(# #)` structures), so they
reach every token type.
