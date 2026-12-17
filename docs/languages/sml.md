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

All were caught with the first set of pieces. A review planted more (a `'` accepted before a
variable, the `#` before a string taken from before `from`, `<NOT-LAST>` without its `\s*`, only
space and tab after a keyword, `::` giving a type, a case-sensitive exponent `e` or `0wX`, two
levels of type groups, `: 'a, 'b t` requiring `<NOT-LAST>`, one character of space before a
following long id): all caught. One, the nested comment's memo sharing the outer one's name
(`sml-comment`), was caught only by random input with other whitespace and long random input; the
long comment pieces and "SML: comment memos" now catch it in five tests.

## Growth

`scripts/growth.ts` (628 inputs at first): none grows faster than 8x. Rematch cascades probed by
hand (16k and 64k characters, then 64k and 256k), mixing the greedy openers with each other and
with comment openers: `"(*`, `(*"`, `: (`, `: {`, `: ("`, `"a: (`, `: (*`, `"(*(*`, `: ("(*`,
`(* (* *) a: b`, `: a, (`, `a: (b: (c)) `, `: (a(b)` and more. All are linear in Prism and ours.

Two inputs are quadratic in Prism and linear here (`growth` cases in `test/parity/sml.test.ts`):

| Repeated | Prism 4k → 16k → 64k    | Ours 4k → 16k → 64k    |
| -------- | ----------------------- | ---------------------- |
| `"\`     | 81.7 ms (16k) → 1272 ms | 6.2 ms (16k) → 24.1 ms |
| `: (\"`  | 5.3 → 78.6 → 1214.8 ms  | 1.9 → 12.8 → 37.6 ms   |

(`"\` at 64k → 256k: Prism 1452 → 17981 ms, ours 16 → 96 ms.) Every later quote is escaped, so
each quote's string scans to the end of the text (in `: (\"` the same, between type groups that
each stop at the next `(`); the string body scan is memoized (`sml-string`). The comment bodies are
memoized too (`sml-comment`, `sml-comment-nested`), per text; "SML: comment memos" in the test
file checks that the two memos stay apart (nested and unclosed comments with bodies past the 64
steps after which a scan records).

### Known quadratic: a type group that closes inside a string

`: ("b)` repeated is quadratic in Prism and in ours, with the same tokens (a review found it;
`growth.ts` had missed it, as no piece closed a group right after a quote: `"b)` and `: ("b)` are
pieces now). The strings pair the quotes `"b) : ("`; the type annotation's group `("b)` closes
inside such a string, the greedy `class-name` swallows it, and the rematch of `comment` and
`string` on the rest pairs every later quote the other way, to the end of the text. The next type
does the same again. The number of matcher calls is itself quadratic (16k characters: 594k
string matches against 37k at 4k), each one memoized, so it is Prism's algorithm and not a scan:
the engine follows it step by step. A fix would need a single-pass stage that reproduces the
cascade's result. Times (CPU, best of 3; ours then Prism):

| Repeated  | 4k             | 16k              | 64k                 |
| --------- | -------------- | ---------------- | ------------------- |
| `: ("b)`  | 22.2 / 19.0 ms | 297.1 / 290.0 ms | 4957.8 / 5481.3 ms  |
| `: {"b}`  | 20.3 / 16.1 ms | 292.0 / 285.0 ms | 3764.9 / 4122.7 ms  |
| `"b) : (` | 23.2 / 19.8 ms | 416.3 / 356.6 ms | 8105.1 / 10937.3 ms |

The reviewer measured `: ("b) ` (7050 / 8349 ms at 64k), `: (a "b)`, `: (a, "b)` and
`: (a, "b) c` as the same family. `CASCADES` in `test/parity/sml.test.ts` checks the tokens of all
seven at 1, 2, 5 and 300 repetitions, with no timing test (load varies). With the two new pieces,
`growth.ts` finds this family (its pairs of `: (`, `"b)` and the like) and reports them, so the
growth gate shows REVIEW for these. (633 inputs, 4 flagged, all this family: `: ("b)`,
`=: ("b)`, `FUN g: ("b)` and `: ("b)type ('a, 'b) pair = 'a * 'b`, ours 15.4x to 17.6x for 4x the
text, Prism 15.3x to 19.3x, ours 1.1x to 1.3x Prism's time at 16k).

## Speed

From `check-language` (121 corpus files, 829,927 characters): warm ours 39.8 ms, Prism
22.7 ms (1.76x); cold ours 87.2 ms, Prism 53.3 ms. Before: warm ours 42.7 ms,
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
