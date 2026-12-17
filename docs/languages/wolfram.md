# Wolfram

`src/languages/wolfram.ts`, from `prism-wolfram.js` (no other component changes it, no hook;
`mathematica`, `nb` and `wl` are the same grammar object). Token types in Obsidian's order:
`comment`, `string` (greedy), `keyword`, `context` (alias `class-name`), `blank` (alias `regex`),
`global-variable` (alias `variable`), `boolean`, `number`, `operator`, `punctuation`. Only
`string` is greedy, and no pattern has an `inside` grammar.

## Prism quirks reproduced

- **Comments nest one level**: the regex is AppleScript's (and the walk is the same as
  `applescript.ts`'s, with its own memo name). The lazy loop stops at the first `*)` it reaches at
  a unit boundary; a `(*` inside is taken whole up to the first `*)` after its own `(*`, so
  `(* a (* b *) c *)` is one comment, `(*)` alone is none, and a nested `(*` without a `*)` after
  it fails the comment (a later `(*` may still start one). Real Wolfram nests without limit;
  Prism doesn't.
- **Strings end only at CR and LF**: `[^"\\\r\n]` lets U+2028/U+2029 in, but a backslash before
  any line terminator (`\\.`) or at the end fails the string. Being greedy, a string swallows
  comments it overlaps (`"(*" … *)`), and the comment patterns are retried after it (rematch).
- **`\[\/-+%=\]=?` is no character class**: its brackets are escaped, so it is `[/`, one or
  more `-` (`-+`), `%=]` and an optional `=`. `[/-%=]` and `[/--%=]=` are operators;
  `[/-+%=]` is not (it is `[` `/` `-` `+` `%` `=` `]`, with `%` plain text).
- **Operator order**: `/.` and `/@` before `//`/`/=`; `=.`, `=!=`, `===`, `==`, `=` (`=!` is
  `=` then `!` plain text, `!` alone is no operator); `^=`, `^:=`, then `^`; `:` alone is
  punctuation, `:=`/`:>` operators; `|->` and `|>` before `|`.
- **`context`** (`\b\w+`+\w*`) starts only at a word's start: `1`2` is a context, `` `a `` (no
  word before the backtick) is none. **`blank`** (`\b\w+_\b`) is a whole word of two or more
  characters that ends in `_`: `x_` and `x__` are blanks, `_` and `x_Integer` are not.
- **`number`**: the start is a digit or a `.` with no word character before it
  (`\b(?=\d)|\B(?=\.)`). `[\da-f]*` (with `i`) runs over `e`, so the exponent is usually reached
  only by backtracking: every choice is tried in the regex's order (`0b`/`0o` taken, then not;
  the hex run longest first; the fraction with its digits longest first, then with none, then
  skipped; the exponent taken whole or given back; `j` taken or not) until the final `\b` holds.
  `1.5g` is `1.` (the `\b` between `.` and `5`), `1ab` is a number, `1.e` is `1.` then `e`,
  `0b.5` is one number. `i` without `u` folds ASCII only (`0X1F`, `2E+5`, `1J`).

## How the matchers are fast

- Comments: the walk from a position doesn't depend on where the comment started, so it is
  memoized on the whole text (via `located`, `wolfram-comment`), from its first step, jumping
  between `*)` and `(*` with `nextOccurrence`.
- Strings (greedy): found with `nextOccurrence`, the body memoized on the whole text
  (`wolfram-string`).
- `context` and `global-variable` jump to the backtick/`$`; `keyword`/`boolean` use `words`;
  `number` and `blank` look at word starts only.

## Planted bugs

| Bug                                                               | Caught by                    |
| ----------------------------------------------------------------- | ---------------------------- |
| fraction digits not given back (backtracking)                     | `number[0]`, all token tests |
| `context` accepting a word that starts before `from` (lookbehind) | `context[0]`                 |
| backslash before U+2028 accepted in a string (escape rule)        | `string[0]`, all token tests |
| hex digits `a-f` without `A-F` (case folding)                     | `number[0]`, all token tests |
| U+2028 ending a string (line terminators)                         | `string[0]`, all token tests |
| nested comment's `*)` searched from inside its `(*` (`(*)` edge)  | `comment[0]`, token tests    |
| `_` alone as a blank                                              | `blank[0]`, token tests      |
| `=!` as one operator                                              | `operator[0]`, token tests   |
| `0b`/`0o` skipped before taken                                    | survives: equivalent (below) |

The `0b`/`0o` order is equivalent: without the prefix, `0` is the first digit and `[\da-f]*`
runs over `b` (or stops at `o`, which then fails), so the candidates with the prefix are a prefix
of the candidates without it, in the same order, and the first success is the same.

## Growth

`scripts/growth.ts`: 0 of 606 inputs grew faster than 8x on the first run. A second run (under
`check-language`, load average 36) flagged 12 inputs at 8-12x, all at 5-7 ms for the larger text
(`-`, `1.5e3`, `||-`, `2E+5@`, `Abs>>`, `" "`.`, `Module[{a = 1}, a + $x]:`, …). Re-measured at
16k/64k/256k characters (best of 5, ms, ours / Prism): `-`1.7/2.9, 10.4/9.3, 80.5/65.3;`1.5e3`2.3/0.4, 9.3/2.5, 29.1/12.6;`Module[{a = 1}, a + $x]:`3.0/1.5, 5.9/4.6, 49.6/40.0;`J*=<|"a" -> 1|>`2.9/1.5, 6.9/5.7, 39.5/35.2. Ours grows like Prism's on these (both 7-8x from
64k to 256k on the token-dense ones: allocating hundreds of thousands of tokens, not a rescan),
and`"(*"==` (flagged at 9.5x, Prism 22x) is 11.4 / 30.6 / 72.4 ms against Prism's 395 / 2,982 ms
at 16k / 64k. Noise from the machine's load, no superlinear matcher. Rematch cascades probed by hand
(best of 3, ms, ours / Prism):

| Unit repeated | 4k         | 16k         | 64k (ours) |
| ------------- | ---------- | ----------- | ---------- |
| `"(*`         | 3.9 / 9.1  | 2.4 / 134.1 | 15.3       |
| `(*"`         | 0.9 / 12.1 | 3.9 / 216.6 | 18.1       |
| `(*)`         | 4.0 / 8.7  | 5.1 / 116.4 | 28.6       |
| `(*(*`        | 0.9 / 17.2 | 4.1 / 239.8 | 16.5       |
| `(* `         | 1.8 / 15.8 | 4.3 / 176.3 | 19.4       |
| `(*"(*`       | 0.8 / 13.1 | 3.6 / 286.0 | 16.5       |
| `"a\n(*`      | 1.5 / 6.2  | 2.0 / 84.9  | 13.9       |
| `(*(**)"`     | 4.1 / 6.1  | 4.7 / 46.9  | 34.3       |

Prism is quadratic on all of them (each unclosed `(*` scans to the end); ours is linear. They are
in `test/parity/wolfram.test.ts` (`growth`). Linear inputs (`"\\`, `"\n`, `1.e`, `0x`, `` a` ``,
`$`, long digit-led words) stay linear in both; on those synthetic texts ours is 2-5x Prism's
time in absolute terms (a few ms at 16k), which the real-file speed line below doesn't show.

## Speed

`check-language`: 288 files, 117,209 characters, warm: ours 7.6 ms, Prism 7.3 ms (ratio 1.04);
cold: ours 40.4 ms, Prism 21.1 ms. A later run under heavy load: warm 13.4 / 10.7 ms (ratio
1.26), cold 99 / 91.5 ms.

## Corpus

No Wolfram files on this machine (`test/corpus/wolfram.txt` says what was searched), and none
listed in `test/corpus/github.json`: the corpus is RosettaCode's Mathematica solutions (1,686,
of which `corpus()` takes 300) and Prism's fixtures.
