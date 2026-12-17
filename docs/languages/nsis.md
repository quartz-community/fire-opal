# NSIS (nsis)

`src/languages/nsis.ts`, from `prism-nsis.js` (no other component changes it, no hook; the
dumped effective grammar is the file's). Token types in Obsidian's order: `comment` (greedy,
lookbehind), `string` (greedy), `keyword` (lookbehind, `m`), `property`, `constant`, `variable`,
`number`, `operator`, `punctuation`, `important` (lookbehind, `i` and `m`). No pattern has an
`inside` grammar and no alias. The two greedy patterns (`comment` before `string`) are where
rematches happen.

## Word lists

`keyword` (228 words), `property` (84) and `important` (33 directives) are data in
`src/languages/nsis-words.ts`, expanded from the oracle's regexes (each `(?:…)` and `?`
expanded, every word checked to match its regex in full; the expansion has no duplicates).
Every alternative is word characters only and the list is followed by `\b`, so a match is the
whole run of `\w` at its start: the order the regex tries alternatives in doesn't matter
(`!if` against `!ifdef`, `silent` against `silentlog`, `Call` against `CallInstDLL`: the shorter
one fails its `\b` and the regex goes on to the longer). The matchers look the run up: a set for
`keyword` and `important` (lower-cased for `important`), first character and length for
`property`. A test in `test/parity/nsis.test.ts` runs every word (as written, upper case, lower
case, one character short, with `x`, `_`, `1` or `.` added, after an indent, a line break or a
word) against Prism's regex.

## Prism quirks reproduced

- **`comment` starts at any `#` or `;`**, also inside what looks like a string (`"a;b"` is `"a`
  and a comment): it comes before `string`. Its lookbehind `(^|[^\\])` is the start of the text
  (no `m` flag) or one character that isn't a backslash: `\;` and `\#` start no comment, and a
  comment can't start where a fragment starts (greedy search: the lookbehind character must be at
  `from` or later), except at the very start of the text. A `/*` without its `*/` is no comment.
- **`string` takes `\\.` and `[^\\\r\n]`**: a backslash escapes any character but a line
  terminator, while an unescaped U+2028 or U+2029 is fine inside a string (only `\r` and `\n` end
  it). A backslash before a line break, or a line break, leaves the string unclosed: no match at
  that quote, and the search goes on at the next quote of either kind. The loop's path is unique (a
  backslash is only ever taken with what follows it), so nothing can backtrack to a different end.
- **`keyword` needs a line start (`m` flag) and then only tabs and spaces**: U+00A0, `\v` or
  U+3000 before the word mean no keyword; a line start after `\r`, U+2028 or U+2029 counts, and so
  does the start of a fragment (the text between earlier tokens: `"x"Push` has a keyword).
  Keywords are case-sensitive (`push`, `PUSH` aren't). `[\t ]*` never gives anything back (the
  keyword must start with a letter).
- **`important` (`!define`, `!include`, …) is last**, ignores ASCII case only (`i` without `u`;
  a run of `\w` is ASCII anyway), and has the same line-start rule.
- **`number`**: `0x` is lower case only (`0X1` is `0` then a word); `0x1g` is `0` (the hex form
  needs `\b` after its digits and gives up; the decimal form takes the `0`). `1.` keeps its dot,
  `1e-` is `1` (the exponent group gives back), `.5` needs no word character before the dot
  (`a.5` is `.` and `5`).
- **`constant`** is `${…}` or `$(…)` with at least one of `[!\w.:^-]` and the matching closer
  (`$(a}` and `${a)` aren't constants; `$(a}`'s `$` isn't a variable either, as `(` isn't `\w`).
- **`operator`**: `===` is one operator; `<>` two.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                     | Caught by                                                                                 |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| exponent `e-` taken without digits (backtracking of `(?:[Ee]-?\d+)?`)                   | `number[0]`, random input (all three kinds), real files                                   |
| `comment`'s lookbehind character allowed before `from` (lookbehind edge)                | `comment[0]`, random input (all three kinds)                                              |
| `string`'s `\\.` takes a line terminator (escape rule)                                  | `string[0]`, random input (all three kinds), real files                                   |
| `keyword` case-insensitive (case folding)                                               | `keyword[0]`, random input (all three kinds), real files                                  |
| `keyword` line starts only after `\n` (line-terminator rule: `\r`, U+2028, U+2029)      | `keyword[0]`, random input (all three kinds)                                              |
| long-fragment line-start search ignores lone `\r` (indexed path, texts of 256 and more) | `keyword[0]`, `important[0]`, random input (all kinds), after long pieces                 |
| long-fragment line-start search ignores U+2029                                          | `keyword[0]`, `important[0]`, random input (all kinds)                                    |
| one string memo for both quote kinds                                                    | random input (all three kinds)                                                            |
| string memo checkpoints only at `k % 32 == 0`                                           | not caught: equivalent output (a path that skips every checkpoint is just not remembered) |
| `important` looks back over blanks before `from` (lookbehind edge)                      | `important[0]`                                                                            |
| `important` line starts only after `\n`                                                 | `important[0]`, random input (all three kinds)                                            |
| line-comment end cache used for another text                                            | `comment[0]`, random input (all three kinds), real files                                  |
| line-comment end cache reused one past its end                                          | not caught: equivalent (a comment never starts on a line terminator)                      |

The lone-`\r` plant first survived: random inputs have so many tokens that no fragment reached
256 characters. Pieces with 300 characters of plain words before a line terminator and a keyword
(one per terminator kind) now catch it.

## Growth

Measured by hand on top of `scripts/growth.ts` (built package, one line of the unit repeated to
16k and 64k characters, best of three, on a loaded machine):

| Unit   | Prism 16k → 64k     | Ours 16k → 64k | Cause in Prism                                                                                                       |
| ------ | ------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `"#`   | 13 → 192 ms (14x)   | 20 → 13 ms     | rematch cascade: each string `"#"` swallows the comment running to the line's end; the next comment runs there again |
| `'#`   | 12 → 193 ms (16x)   | 2.2 → 12.5 ms  | the same                                                                                                             |
| `";`   | 14 → 193 ms (14x)   | 3.1 → 12.9 ms  | the same with `;`                                                                                                    |
| `\"`   | 166 → 2596 ms (16x) | 3.6 → 10.5 ms  | each `"` starts a string that scans the escaped rest of the line and fails                                           |
| `\'`   | 169 → 2532 ms (15x) | 3.4 → 9.8 ms   | the same                                                                                                             |
| `"a\`  | 117 → 1900 ms (16x) | 3.2 → 11.0 ms  | the same (`\"` escapes every quote but the first)                                                                    |
| `/*"`  | 18 → 321 ms (18x)   | 4.7 → 5.5 ms   | each unclosed `/*` searches to the end for `*/`                                                                      |
| `\"/*` | 131 → 2355 ms (18x) | 2.2 → 10.3 ms  | both                                                                                                                 |

With the line-end cache below (`"#`, `'#`, `";` again at 64k → 256k): Prism 227 → 2903 ms,
200 → 2851 ms, 212 → 2879 ms; ours 14 → 54 ms, 32 → 58 ms, 13 → 61 ms.

Ours are linear on all of them: `*/` comes from the text index (`nextBlockClose`), a line
comment's end from a one-entry cache (the last line end found, the text and where that scan
started: a comment that starts in the same stretch ends there too), and string scans past 64 steps are remembered per quote kind.
To keep that cheap on ordinary long strings, a scan records and looks up only at checkpoints (the
positions `k` with `k % 32` 0 or 1: a path steps by 1 or 2, so it passes one of each pair), not
at every character as `memoized` does; two scans whose paths meet share a checkpoint within 32
characters. All eight are `growth()` cases in `test/parity/nsis.test.ts`. A line comment's end
was first found by a plain scan, which made the first three quadratic (`"#`: 10 → 70 ms for 4k →
16k); `nextLineEnd` fixed that but cost 10% of the corpus time (its lookups on short texts), so
the cache replaced it.

`scripts/growth.ts` (pieces, pairs and triples at ~4k and ~16k): 0 of 682 inputs grow faster
than 8x in one run; in another (load average near 28) it flagged two at 5 ms, `\/*HKDD-` (11.3x)
and `1.` (11.7x). Neither has a greedy match or a rematch; measured alone at 16k, 64k, 256k, 1M
they are 3.6, 10.4, 42.3, 140 ms and 3.1, 4.3, 39.0, 134 ms, the same as the plain `a.` (3.6,
5.8, 32.2, 154 ms): linear, with garbage collection steps at those sizes.

## Speed

`check-language` (128 files, 887k characters, same process, alternating):
`{"coldMs":{"ours":68.3,"prism":44.6},"warmMs":{"ours":21.7,"prism":12.9},"warmRatio":1.68}` (an
earlier run, at load average 28: warm ratio 1.67).
The machine was heavily loaded (load average 20 to 28) through every measurement; earlier runs
of the same gate before the last two changes gave warm ratios of 2.09 to 2.35.

Most of our time is the engine itself (`matchGrammar`): NSIS code is dense with tokens, so every
pattern runs on many short fragments, where Prism's native regex search is hard to beat. Done
for speed: each greedy matcher keeps the next position of each opener (`nextOccurrence`) and
moves only the one it tried; `keyword` finds line terminators natively in long fragments
(`indexOf` per terminator kind, searched again only once passed) and by a plain scan in short
ones (four `indexOf` calls per short fragment cost more than they save); `important` starts from
each `!` (rare) and looks back over the blanks for a line start; `number` and
`property` skip whole word runs with an ASCII class table; `property` looks words up by first
character and length. Per file, the worst ratios are UTF-16 files the corpus reads as UTF-8 (a
NUL between every character: no keyword ever matches, so fragments stay long and every pattern
scans all of them in JavaScript).

## For a reviewer

- `test/corpus/nsis.txt` lists 22 local files (electron-builder's NSIS templates and includes,
  Nim's `EnvVarUpdate.nsh`, an installer `.nsh` from the Nix store); with RosettaCode's 7
  solutions, 90 GitHub files and Prism's fixtures the corpus is 128 files. Several GitHub files
  are UTF-16 (MUI language files, `TextFunc.nsh`, `WinVer.nsh`) and read as UTF-8 with NULs:
  still parity, but they test less NSIS.
- `commentLineEnd` keeps the last text it scanned in module state (one string reference, kept
  until the next line comment in any text): a small retention, but not tied to `leaveTokenize`.
- The string memo's checkpoint scheme is new (not `memoized` from `core/textindex.ts`); the
  planted-bug table shows the memo name is covered, the checkpoint stride is not (equivalent).
