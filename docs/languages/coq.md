# Coq

`src/languages/coq.ts`: prism-coq.js as Obsidian loads it (no other component modifies it, no
hook; `dump-grammar.ts coq 3` gives the file's patterns unchanged). Names: `coq`. `string` and
`attribute[0]` are greedy; `comment` is not. An attribute's inside has its own copies of the
comment and string patterns (the same regexes; ours use the same matchers).

## Prism quirks reproduced

- **Comments nest four levels deep**: the regex substitutes `<self>` twice and then `[]` (a class
  that matches nothing). A fifth-level `(*` fails the comment at that start altogether, and the
  search moves on to the next `(*` (`(*(*(*(*(* five *)*)*)*)*)` is a comment from the second
  opener). The alternatives take disjoint characters (`[^(*]`, `(` not before `*`, `*` not
  before `)`, a nested comment) and each nested comment has one way to match, so the regex can't
  backtrack into a shorter match: a depth counter gives the same result. `(*)` doesn't close
  (the `)` is body), `(**)` does. Strings inside comments mean nothing (`(* " *)` is a comment).
- **Comment isn't greedy**: a string or attribute that starts before a comment swallows it
  (`"(*" x *)` is a string, then `x`, `*`, `)`); a `(*` inside a string token is never looked at.
- **Strings double their quote** (`"a""b"`): the loop takes `""` pairs, so the first quote not
  followed by another closes (`"(?!")` holds there). Unclosed (the end of the text after pairs),
  no earlier stop can close, so the start fails and the next quote is tried: `"""` gives `""`
  from the second quote, and `"a""` gives `""` from the third character. Any character,
  line breaks included, is a string body.
- **Attributes** `#[ … ]`: strings and comments inside may hold `]` and `[` (`#["]"]`,
  `#[(*]*)]`); a top-level `[`, a string or comment that doesn't close (an unclosed `(*`, a
  fifth-level `(*`), or no `]` fails the attribute at that `#[`. Inside, `^#\[` and `\]$` have no
  `m` flag: only at the fragment's start and end (the first `]` ends an attribute: `#[a ]x]` is
  the attribute `#[a ]`, then `x`, `]`).
- **Numbers** (`i` flag, ASCII folding only): `0x`/`0X`, hex digits in either case, `p`/`P` and
  `e`/`E` exponents. Every run is of word characters, so the regex's only choices are the
  optional fraction and exponent, tried in order (both, fraction, exponent, neither), each
  needing `\b` at its end: `1.5x` gives `1`, `1.5e3x` gives `1`, `0x1.fx` gives `0x1`, `1e+`
  gives nothing (no `\b` after `1` before `e`). A sign without a digit fails the exponent.
  `1._` and `0x1._` are numbers (the fraction is `[\d_]+` / `[a-f0-9_]+`). When the hex branch
  fails (`0xg`), the decimal branch is tried at the same start (`0` then `x`: no `\b`).
- **Keywords** include `_` and `IF`; `Admit`/`Admitted` and the like are tried in the regex's
  order, each needing `\b` after it.
- **Operators**: `::=` before `:=` (a lone `:` or `::` is no operator, but `:` is punctuation);
  `..`/`...` (one `.` is punctuation); `<<:`, `<->`, `>->` are three characters, `<<` is `<` twice.

## Planted bugs (recipe step 5)

Each was planted alone, the suite run, the file restored from a copy:

| Bug                                                                                  | Caught by                                                                |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| backtracking: number with a fraction doesn't fall back to the bare run (`1.5x`)      | `number[0]`, tokens on random input (all three)                          |
| backtracking: exponent after a fraction accepted without its `\b` (`1.5e3x`)         | `number[0]`, tokens on random input                                      |
| anchor: `^#\[` accepted anywhere in the attribute's inside                           | `attribute[0] > punctuation[0]`                                          |
| anchor: `\]$` accepted anywhere                                                      | `attribute[0] > punctuation[0]`                                          |
| nesting: five comment levels instead of four                                         | `comment[0]`, `attribute[0]`, `attribute[0] > comment[0]`, tokens        |
| case folding: exponent letter in lower case only (`1E5`)                             | `number[0]`, tokens on random input                                      |
| doubling: a `""` pair ending the text not taken as a pair                            | `string[0]`, `attribute[0] > string[0]`, tokens                          |
| attribute: an unclosed `(*` taken as a plain `(`                                     | `attribute[0]`, tokens on random input                                   |
| one memo for comments and strings                                                    | long random input (after adding pieces with 40+ doubled quotes/comments) |
| one memo for attributes and comments                                                 | tokens on random input, long random input                                |
| one memo for attributes and strings                                                  | tokens on random input (after adding `"#[` + `"" ` × 70 + `]`)           |
| keyword/attribute word: a run of word characters that started before `from` accepted | `keyword[0]`, `attribute[1]`                                             |

There is no line-terminator rule to plant: the grammar has no `.`, `\s`, `^`/`$` with `m`, or
line-bounded construct (strings and comments take line breaks).

## Growth

`scripts/growth.ts coq 8 400`: before the fix, 3 of 608 inputs grew faster than 8x, all with an
attribute opener inside a comment (`(* #[ *)1_000` repeated). Prism's attribute regex scans from
every `#[` through the comments after it (comments are an attribute alternative) to the end of
the text, where no `]` comes: quadratic in Prism. Ours memoizes the attribute scan (positions
after `#[` and after each string or comment inside, `coq-attribute`) on the text a fragment is
part of: now 0 of 610 (with the pieces added since). Case in `test/parity/coq.test.ts`. Best of 3, warm:

| Input repeated  | ours 16k → 64k       | Prism 16k → 64k         |
| --------------- | -------------------- | ----------------------- |
| `(* #[ *)1_000` | 2.9x (8.4 → 26.0 ms) | 13.6x (25.6 → 393.7 ms) |

The comment scan (non-greedy, re-run on fragments after rematches) and the string scan are
memoized too, on the whole text via `located`: the comment's state is its position and depth
(`position * 4 + depth - 1`), as the result from a position depends on the depth reached.

Hand probes of rematch cascades (units mixing `"`, `""`, `(*`, `*)`, `#[`, five-level openers,
4k → 16k and 32k → 128k characters, against Prism): `"(*`, `(*"`, `"#[`, `#["`, `#[(*`, `(*#[`,
`""(*`, `"(*(*`, `#[""`, `"#[(*`, `(*"#[`, `#[(*(*(*(*(*`, `(*(*(*(*(*`, `"a`, `(*a`, `#[a`,
`#[(*]*)`, `"*)(*` and more: all linear in ours. None of them is a cascade where Prism is quadratic and we are too.

## Speed

`check-language.ts coq` (152 files, 2.64M characters, same process, alternating):

    {"coldMs":{"ours":145.2,"prism":100.2},"warmMs":{"ours":89.9,"prism":64.6},"warmRatio":1.39}

Most of the time is the engine itself (`matchGrammar`, `tokenizeText`). The keyword list (271
words) is matched by looking up each whole run of word characters in a set (`wordSet`: a word
with `\b` on both sides is the whole run, so only one word can match and the list's order
doesn't matter); `words()` from `core/match.ts` tried up to ~30 candidates per run and took the
largest share of the profile (warm ratio 1.76 before, with the operator and punctuation scans
also not yet filtered by first character).

## For a reviewer

- No Coq files on this machine (`*.v` under `/nix/store`, `/usr/share`, `~` are Verilog and V);
  RosettaCode has no Coq solutions under Prism's id either. The corpus is the 145 GitHub files
  of `test/corpus/github.json` and Prism's fixtures (152 files in all).
- The comment memo encodes the depth into the key; a planted memo shared with strings is caught
  only on long random input with the long-scan pieces.
