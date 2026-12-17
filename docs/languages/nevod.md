# Nevod

`src/languages/nevod.ts`, from `prism-nevod.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `string` (the only greedy one), `namespace`, `pattern`,
`search`, `keyword`, `standard-pattern`, `quantifier`, `operator` (eight patterns),
`field-capture` (two), `punctuation`, `name`. No regular expressions; N below is
`[a-zA-Z0-9\-.]` (no `_`, but `-` and `.`).

## Prism quirks reproduced

- **Block comments run to the end of the text** without `*/` (`(?:\*\/|$)` without `m`): to the
  end of the fragment, since `comment` isn't greedy.
- **Strings double their quote and have no escapes**: `"(?:""|[^"])*"(?!")`. A string ends at the
  first single quote; without one, the regex gives the doubled quotes back, but each one's first
  half fails `(?!")`, so the opener matches nothing (`"a""` at the end of the text: the string is
  the trailing `""`). Strings cross line breaks. `!` then `*` may follow (`"x"!*`, not `"x"*!`);
  `string-attrs` is `!$|!\*$|\*$` on the token, so `!*` is one token.
- **`pattern`**: the `@pattern\s+` lookbehind is optional; `#?N+` then an optional field list,
  then `(?=\s*=)`. The field list is tried first and, when it doesn't parse or no `=` follows it,
  the name alone is tried (so `P(X Y) =` gives no pattern token, and `P (X)\n=` does). In the
  field list, after the first name only a `,` is preceded by spaces: `P(X, Y ) =` doesn't parse,
  `P(X, ) =` and `P(X,~) =` do (the `N*` after a `,` can be empty). Inside, `fields` is
  `\(.*\)`: the last `)` on the `(`'s line, so a list spanning lines has no `fields` token.
- **`search`**: N includes `.`, so `#a.*;` first takes `a.` and gives the `.` back to `\.\*`.
  `@search` needs a space after it; otherwise `#` alone is the lookbehind.
- **`keyword`**'s `\b` counts `_` as a word character (`@where_` is no keyword), unlike N.
- **`standard-pattern`**: `Alpha` comes before `AlphaNum` in the alternation (the `\b` decides);
  the optional `(…)` takes N, `,`, `+` and any `\s`, and needs its `)`. Inside, the name is `^N+`,
  then `quantifier`, then attributes.
- **`quantifier`** (`\b\d+(?:\s*\+|\s*-\s*\d+)?(?!\w)`): `1+a` and `1-5a` are `1`: the
  alternative fails its `(?!\w)`, and `\d+` alone is followed by no word character.
- **`field-capture`**: the first pattern's lookbehind is `N+\s*\(`; the pairs `N+\s*:\s*N+` are
  separated by `\s*,\s*` and must be followed by `\s*\)`. The second is `N+\s*:`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                   | Caught by                                                                                  |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `search` doesn't give a final `.` back to `\.\*` (backtracking)                       | `search[0]`, random input (all three kinds), real files                                    |
| `@search` accepted without a space after it (lookbehind edge)                         | `search[0]`, random input (all three kinds)                                                |
| unclosed string closes on the last doubled quote's first half (escape / `(?!")` rule) | `string[0]`, random input (all three kinds)                                                |
| `fields`' `.*` stops only at `\n` (line-terminator rule)                              | `pattern[0] > fields[0]`, random input with other whitespace, long input                   |
| keyword's `\b` uses N instead of `\w` (`_`)                                           | `keyword[0]`, random input (all three kinds)                                               |
| `quantifier`'s `-\d+` alternative failing on `(?!\w)` fails the whole match           | `quantifier[0]` (both), random input (all three kinds)                                     |
| `pattern`'s field list takes spaces after a name following a `,` (backtracking)       | at first nothing; after adding `P(X, Y ) = ` and similar pieces `pattern[0]`, random input |

There is no `i` flag anywhere in the grammar, so no case-folding plant applies; the
`_`-in-`\b` plant stands in for a character-class rule.

## Growth

Rematch cascades probed by hand (ms, best of 3, tsx, 4k / 16k / 64k characters). Prism is
quadratic where a string swallows a comment that starts inside it; ours is linear. These are the
growth cases in `test/parity/nevod.test.ts`:

| Unit    | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------- | ------------------- | -------------------- |
| `"//" ` | 7.7 / 8.3 / 31.6    | 8.4 / 39.8 / 222.6   |
| `"/*" ` | 1.2 / 4.8 / 42.0    | 2.8 / 69.0 / 793.5   |

Other units probed, linear in both: unclosed and doubled quotes (`"`, `'"`, `"'`, `"a""`,
`""'''`, `'''"`, `"""'`), a string opener before a comment opener and back (`"/*`, `/*"`,
`//"\n`, `/*'"`, `"//'`, `'"//`, `"""//`), `"a;'`, unfinished field lists (`a(b:c,`, `P(X,`,
`Word(`, `Word(1 `), `P(X) `, `@search a.`, `#a.*`, `@namespace a `, `1 - `, `a `, ` `.
The string scan is memoized per quote kind (`nevod-string-dq`, `nevod-string-sq`) and finds
quotes by `nextOccurrence`.

`check-language`'s growth search: final run 0 of 571; the first run flagged 2 of 571, both small (7 to 20 ms) and linear
when measured again (ms, best of 3, 4k / 16k / 64k / 256k; Prism to 64k):

| Unit            | Ours                      | Prism             |
| --------------- | ------------------------- | ----------------- |
| `P(X) = `       | 15.9 / 9.5 / 44.6 / 243.0 | 11.1 / 6.7 / 64.8 |
| `aP(X Y) = """` | 8.9 / 2.9 / 23.0 / 94.0   | 2.0 / 7.1 / 9.5   |

(`P = ` 1.5 / 6.6 / 63.5 / 283.2, `P(X Y) = ` 2.1 / 6.3 / 27.4 / 164.6: the step from 64k to
256k is allocating 100k+ tokens.) No growth case added for them (nothing to fix).

## Speed

`check-language` (18 files, 52,162 characters): cold ours 40.9 ms / Prism 22.8 ms, warm 5.4 /
5.3 ms (ratio 1.02). Final run: cold 51.5 / 29.0 ms, warm 5.3 / 5.2 ms (ratio 1.02).

## For a reviewer

- **The corpus is thin.** RosettaCode has no Nevod; the 10 GitHub files listed for `nevod`
  (`manoloide/AllSketchs`, `.np`) are Analog Efex XML presets, not Nevod; this machine has no
  Nevod files, so `test/corpus/nevod.txt` is empty. Real Nevod code is only Prism's 8 fixtures.
  The random input carries most of the weight (whole rules are among the pieces).
- `pattern`, `field-capture` and `name` try only the first position of each name (every later
  start in the same name gives the same result).
