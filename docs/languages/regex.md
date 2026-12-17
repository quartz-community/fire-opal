# regex

`src/languages/regex.ts`: prism-regex.js as Obsidian loads it. Prism's id `regex` is a fence
language for regular expressions on their own (JavaScript's regex literals are another matter:
Obsidian loads `regex` after `javascript`, so they get no inner tokens). No component modifies
it, it requires nothing, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts regex 3`) is prismjs 1.30.0's file. No pattern is greedy, so there are
no rematches.

The inside grammars reuse one object where prism-regex.js uses one variable: `special-escape`
and `escape` (top level, in `char-class` and in `range`) and `group-name` (in `backreference[1]`
and `group[0]`). `char-class`'s `char-set` is the variant without `.`.

## Prism quirks reproduced

- `char-class` needs an even run of backslashes before its `[`, after the start of the text or a
  character that isn't a backslash (`\[a]` is no class, `\\[a]` is). The `^` is the fragment's:
  the after-text of one class starts a new fragment, so `[a][b]` gives two classes. Its body
  takes any character, line breaks too, and `\` escapes any character (`[\]]` is one class);
  `[]` and `[]]` (the first `]` closes) follow from that. A backslash at the end fails it.
- Inside a class: `char-class-punctuation` is `^\[|\]$` per fragment, so after a negation
  (`[^[a]`) the next fragment starts with `[` again and gets punctuation too.
- `range` is `X-Y` with any character but `\` and `-` (line breaks included) or an escape on
  either side: `[a-\n]` gives the range `a-\n`. A `]` never starts one (`[]-a]` is the class
  `[]` and the text `-a]`). An escape's
  alternatives are tried in order (`\x41`, `A`, `\u{…}`, `\0` and up to two octal digits,
  `\123`, `\cA`, then any character); `[\x4-z]` gives the range `4-z` (the escape `\x` isn't
  followed by `-`).
- `char-set` folds ASCII case (`i` without `u`): `\W`, `\S`, `\D`, `\P{…}`; `\p{}` and an
  unclosed `\p{` are not char sets (the latter's `\p` is an escape).
- `backreference[0]`: `\1`–`\9` unless it reads as a three-digit octal escape (`\123` is an
  escape, `\128` the backreference `\1` followed by `28`). `\k<…>` is case-sensitive; its name may hold
  line breaks.
- `group[0]` tries `<name>` before `<?[=!]`, so `(?<=a>` is a named group `=a`. Flags are
  `[idmnsuxU]` (case-sensitive: `(?I)` is `(` and `?`); `(?i-:` is `(?i` (the `-` needs a flag
  after it). `group-name` needs the name to run to the `>` or `'` that ends the token.
- `quantifier`: `{,5}`, `{}` and `{2,a}` give nothing (`{` and `}` stay plain text).

## Planted bugs

Each bug was planted alone in a copy of `regex.ts`, the suite (`test/parity/regex.test.ts`) run,
and the file restored from the copy (`cp`). All were caught with the first set of pieces:

| Bug                                                                                        | Caught by                                                                            |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `group[0]`: `(?:-[idmnsuxU]+)?` takes a `-` with no flag after it (backtracking)           | `group[0]`, random tokens (all three kinds)                                          |
| `char-class`: the lookbehind character may be just before `from` (lookbehind edge)         | `char-class[0]`                                                                      |
| `escape`: its `.` alternative accepts line terminators (escape rule, line terminators)     | `escape[0]` (top level, in `char-class`, in `range`), `range[0]`, random, real files |
| `char-set`: `\W`, `\S`, `\D`, `\P` not folded (`i` flag)                                   | `char-set[0]` (both), random tokens, real files                                      |
| `char-class`: one backslash before `[` counted instead of the whole run (parity of `\\\\`) | `char-class[0]`, random tokens, real files                                           |
| `backreference[0]`: the octal lookahead checks one digit instead of two                    | `backreference[0]`, random tokens                                                    |
| `group-name`: the lookahead `[>']$` accepts the name ending one before the last character  | `group-name[0]` (in `backreference[1]` and `group[0]`)                               |

A later review planted one more that the first pieces missed: `char-set` folding with
JavaScript's full Unicode case mapping (`toUpperCase().toLowerCase()`) instead of ASCII-only
(Prism's `i` flag has no `u`, so `\ſ` (U+017F) is an escape, not `\s`). No piece had a non-ASCII
character that folds onto an ASCII letter; the pieces now have `\ſ`, `\K` (U+212A, Kelvin),
`\İ` (U+0130), `ſ`, `K` and `[\ſ]`, and the plant fails `char-set[0]` (both) and random tokens
(all three runs). The `| 0x20` fold is the only case-insensitive code in `regex.ts`.

An equivalent change: trying only an escape's first alternative in `range` (no backtracking into
the later ones). Every alternative's characters after the backslash are hex digits, octal digits
or a letter, never `-`, so at most one of an escape's ends is followed by `-`, and it is the
first that matches.

## Growth

The growth search (`scripts/growth.ts regex`, in `check-language`) flags a different handful of
token-dense units on each run, all at 8 to 20 ms for the larger text (first run: `(?[^a-z0-9_](?<`,
`{2,5}?[^a-z0-9_]`; final run, on a loaded machine: 12 units such as `(?<>`, `(?i)`, `(?>`, `\D`,
`(\w+)\s\1`, `(?<=a>`, `(?<!x>[\x41-\x5A]`; a later run: `(` alone; a review: `[^a][\c-z]`;
the run after it: `[\cA-\cZ]`, `\u{12\u{}(?:https?|ftp)://…` and 10 more). Probed by hand at
16k to 1M characters (CPU ms, best of three) they are linear, and Prism's times are the same at
16k and 64k:

| Unit repeated                         | Ours 16k / 64k / 256k / 1M | Prism 16k / 64k |
| ------------------------------------- | -------------------------- | --------------- |
| `(`                                   | 15.3 / 44 / 162 / 828      | 7.7 / 25        |
| `(?<>`                                | 19.5 / 35 / 261 / 1023     | 4.6 / 42        |
| `(?i)`                                | 5.4 / 35 / 256 / 911       | 5.6 / 40        |
| `(?>`                                 | 4.7 / 22 / 159 / 673       | 2.0 / 40        |
| `\D`                                  | 2.2 / 18.5 / 101 / 455     | 4.7 / 18.8      |
| `(\w+)\s\1`                           | 14.5 / 38 / 195 / 1118     | 9.9 / 36        |
| `(?<!x>[\x41-\x5A]`                   | 4.4 / 26 / 215 / 745       | 42 / 86         |
| `\k<name>\k<\n>[a--b]`                | 13.2 / 23 / 143 / 586      | 2.5 / 38        |
| `(?:https?\|ftp)://[^\s/$.?#].[^\s]*` | 6.8 / 41 / 123 / 579       | 4.4 / 30        |
| `[^a][\c-z]`                          | 12.1 / 61 / 257 / 1146     | 58 / 170        |
| `[\cA-\cZ]`                           | 17.1 / 56 / 244 / 1242     | 12.6 / 82       |

Every unit there is one or more tokens, so these measure the engine's cost per token (list
nodes, the garbage collector at 256k and up), not a scan: 4x the text in 4x to 8x the time between
sizes, never 16x.

Prism is quadratic on char classes without their `]`: its regex scans the body from every `[`
to the end. Ours is linear: a body that fails runs to the end of the text and passes the position
after every later `[` (a `[` is one unit, or the second half of `\[`), so after one failure no
later `[` can close and the search stops; a body that closes is the match, and the next search
starts after it, so the bodies scanned never overlap (no memo needed). Probed (CPU ms, best of
three):

| Unit repeated | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------------- | ------------------- | -------------------- |
| `[a`          | 0.3 / 0.2 / 0.8     | 10.3 / 170 / 3075    |
| `[`           | 0.1 / 0.2 / 1.4     | 22.4 / 367 / 5141    |
| `[\]`         | 2.2 / 1.7 / 17.4    | 5.5 / 90 / 1136      |
| `[a-`         | 0.1 / 0.2 / 0.8     | 6.3 / 101 / 1947     |
| `[\x4-`       | 1.1 / 1.2 / 4.1     | 4.1 / 60 / 815       |

All five are in `test/parity/regex.test.ts` (`growth`). The first version memoized the body
scan on the whole text (`located`, `memoized`): linear too, but each `[` still took 64 steps
before its memo lookup (1M characters of `[`: 1.9 s, against 16 ms now).

Also probed, linear in both (no unit's scan can reach past the next unit's opener): `\[`,
`(?<a`, `\k<a`, `\p{a`, `(?ii`, `{1`, `[]`, `[a]`, `[a-z]`, `(?<a>x)\k<a>`, `\p{L}`, `\x41-`,
`(?i-m:`, `a|b`, `\\[a]`. There are no greedy patterns, so no rematch cascades.

## Speed

`scripts/check-language.ts regex` (308 files, 797k characters), final run:
`{"coldMs":{"ours":55.5,"prism":36.2},"warmMs":{"ours":25.4,"prism":18},"warmRatio":1.41}` (other
runs: 1.06 on a quiet machine, 1.26 on a loaded one). Within 2x of Prism warm. One token per
character (`(` repeated) is where we are furthest behind: 1.7x Prism's time at 64k.

## Corpus

No RosettaCode language for regex. Real code: the 150 GitHub files listed in
`test/corpus/github.json`, Prism's fixtures, and 150 local files in `test/corpus/regex.txt`:
Go's `regexp/testdata` (`re2-search.txt`, `basic.dat`, `nullsubexpr.dat`, `repetition.dat`: RE2
and AT&T test patterns), GNU source-highlight's `.lang` files (rules written as regexes, one or
two per line) and a quarter of gtksourceview 3's `.lang` files (XML with regexes). No `.regex` or
`.regexp` files exist on this machine; the local files are regex-dense text, not pure regexes.

## For a reviewer

- `charClass`'s no-memo argument (Growth) is the one non-obvious piece: worth a second look.
- `charSetEnd` folds with `| 0x20`, which only maps ASCII letters onto `w s d p` (each target has
  exactly two codes differing in that bit, both letters).
