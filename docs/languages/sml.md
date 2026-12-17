# Standard ML

`src/languages/sml.ts`, from `prism-sml.js` (alias `smlnj`). No other component changes it, no
hook. Token types in Obsidian's order: `comment`, `string` (greedy), `class-name` (a type after
`:`, greedy with lookbehind, the whole `sml` grammar inside; a name after `datatype` and the like),
`function` (the name after `fun`), `keyword`, `variable`, `number`, `word` (alias `constant`),
`boolean`, `operator`, `punctuation`. Nothing is shared with another language.

## Prism quirks reproduced

- **Comments nest one level only.** `(* a (* b *) c *)` is one comment; a second level
  (`(* (* (* *) *) *)`) makes the nested comment fail at the inner `(*`, and then the whole comment
  fails at that start (nothing the regex can give back is followed by `*)`): the search moves on
  to the next `(*`, which starts its own comment (`(* (* (* *) *) *)` is `(`, `*`, a space, the
  comment `(* (* *) *)`, a space, `*`, `)`). An unclosed comment is no
  comment, `(*)` opens one (`)` is body), `(**)` is one.
- **Strings**: `#?"(?:[^"\\]|\\.)*"`. A string may span lines; a backslash takes any character
  but a line terminator (`\n`, `\r`, U+2028, U+2029), so `"a\` + line break is no string. `#"c"`
  includes the `#` only when it is at the search's start or later.
- **Type annotations** (`class-name`, first pattern): after a `:` that doesn't follow a `:`
  (`::` gives none, but `x::y : t` does at the second colon), `\s*`, then a terminal (`'a`, a long
  identifier that is no keyword, a `(…)` or `{…}` group with one level of nesting) followed by
  more long identifiers, then `* t`, `-> t` or `, t` repeated. Keywords stop it (`: int val` is
  `int`), case-insensitively and on whole words only (`: ands` is a type, `: And` isn't). The one
  backtracking subtlety: after a `,` the regex needs `*`, `,` or `->` next, or else `\s+<LONG-ID>`;
  there is never one (the terminal took them all), but when the terminal ends in long identifiers
  the regex gives the last one back and takes it again, ending in the same place. So `: a, b t`
  is one type, `: a, b` stops after `a`, `: a, (b) t` takes all, `: a, (b)` stops after `a`.
- A type's group is any text with balanced parentheses (one level deep): line breaks, strings
  and comments included, which the greedy token then swallows (Prism rematches what it cut).
  The content is tokenized with SML again (`: (a: b)` nests).
- **Names after keywords**: `datatype|exception|functor|signature|structure|type` and `fun` need
  `[^\w']` or the start before them and at least one `\s` after them, and the name starts with a
  letter or `_` (`fun 1` gives nothing). No `\b` after the keyword is needed, but `\s` follows
  it anyway. `'fun f` has no function name (`fun` is a keyword, `'` a variable).
- **Numbers**: `~?\b(?:\d+(?:\.\d+)?(?:e~?\d+)?|0x[\da-f]+)\b` with `i`. Without a `\b` after the
  longest form the regex gives back the exponent and then the fraction: `1.5e3x` and `1.5x` are
  the number `1` (a `.` follows it), `12x` is none. `0x1F` only when the decimal form fails
  (`0e5` is decimal). `~` is part of the number only when it is at the search's start or later.
- **Words** `0w12`, `0wx1F` (and upper case), alias `constant`.
- Folding is ASCII only (`i` without `u`): `vaKl` with a Kelvin sign is no keyword.

## Word lists

`keyword`, `boolean`, `number`, `word` and both name-after-keyword patterns start at a whole word
of one kind. In a long text (one the text index has), the words of these kinds are listed once
per tokenize (a `WeakMap` on the text's `TextIndex`), and each search is a binary search in the
list. This relies on fragments never cutting a word: every token starts and ends at a `\b` or a
non-word character (checked for each fragment; where it would not hold, the fragment is scanned
as before). Before this, the six patterns' scans over every word made SML 2.44x Prism (warm);
after it, 1.72x to 1.92x
(load on this machine varies).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                            | Caught by                                                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| type after `,`: always require `*`/`,`/`->` next (backtracking of the last id) | `class-name[0]`, random input (all kinds), real files              |
| type: the lookbehind character allowed before `from`                           | `class-name[0]`, random input (all kinds), real files              |
| string: a backslash before `\r`, U+2028, U+2029 takes it (line terminators)    | `string[0]`, random input with other whitespace, long random input |
| name after `datatype`…: `[a-z_]` case-sensitive (forgetting `i`)               | `class-name[1]`, random input (all kinds), real files              |
| number: no giving back of the fraction (`1.5x` no number)                      | `number[0]`, random input (all kinds)                              |
| comment: a nested comment may hold another `(*` (two levels)                   | `comment[0]`, random input (all kinds)                             |
| word lists: a word at the search's start skipped                               | random input (all kinds), real files                               |
| word lists: keyword kinds compared case-sensitively (`FUN f`)                  | random input (all kinds), real files                               |

All were caught with the first set of pieces.

## Growth

`scripts/growth.ts` (628 inputs): none grows faster than 8x. Rematch cascades probed by hand
(16k and 64k characters, then 64k and 256k), mixing the greedy openers with each other and with
comment openers: `"(*`, `(*"`, `: (`, `: {`, `: ("`, `"a: (`, `: (*`, `"(*(*`, `: ("(*`,
`(* (* *) a: b`, `: a, (`, `a: (b: (c)) `, `: (a(b)` and more. All are linear in Prism and ours.

One input is quadratic in Prism and linear here (in `test/parity/sml.test.ts`):

| Repeated | Prism 16k → 64k   | Prism 64k → 256k   | Ours 16k → 64k   | Ours 64k → 256k |
| -------- | ----------------- | ------------------ | ---------------- | --------------- |
| `"\`     | 81.7 ms → 1272 ms | 1452 ms → 17981 ms | 6.2 ms → 24.1 ms | 16 ms → 96 ms   |

Every later quote is escaped, so each quote's string scans to the end of the text; the string
body scan is memoized (`sml-string`). The comment bodies are memoized too (`sml-comment`,
`sml-comment-nested`), per fragment.

## Speed

From `check-language` (121 corpus files, 829,927 characters): warm ours 42.7 ms,
Prism 22.2 ms (1.92x); cold ours 89.3 ms, Prism 53.7 ms. Earlier runs: warm 39.6 / 23.1 ms
(1.72x), 43.6 / 23.9 ms (1.83x). Load on this machine varies between runs.

## For a reviewer

- The corpus is thinner than it looks: 49 of the 112 GitHub files listed for `sml` in
  `test/corpus/github.json` are binary PGP signatures (`*.sig` from
  `AuditProject/truecrypt-verified-mirror`), not SML. RosettaCode has no entry for `sml` in
  `test/corpus/rosetta.json`, and there are no SML files on this machine. Real SML: about 63
  GitHub files and Prism's 9 fixtures.
- The word lists (above) rest on an argument about token edges; the fallback scan keeps them
  correct if a fragment ever cuts a word.
