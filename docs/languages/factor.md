# factor

`src/languages/factor.ts`: prism-factor.js as Obsidian loads it (id `factor`, no aliases). No
other component modifies it and it has no hook; the effective grammar
(`scripts/dump-grammar.ts factor 3`) is prismjs 1.30.0's file. Its five word lists (combinators,
kernel, sequences, math, other syntax) are in `src/languages/factor-words.ts`, extracted from
prism-factor.js in its order. No shared file changed apart from `registry.ts` (generated).

Greedy: `comment[1]` (`/* */`), `comment[2]` (`![[ ]]`), `custom-string`, all three
`multiline-string`s, `colon-syntax` and `string`. Everything else runs on fragments.

## How the matchers work

Almost every pattern is `(^|\s)core(?=\s|$)` (or `(\s)core`) where `core` holds no whitespace,
so it matches exactly when a whole word (a maximal run of non-whitespace after whitespace at
`from` or later, or at 0 for `^`) is in the core's language. `afterSpace` walks the text once,
and tries a core only at word starts whose first character the core can start with (a 128-entry
table per pattern; `NOT_QUOTE` for `normal-word` and `conventionally-named-word`, which take any
first character but `"`, non-ASCII too). `wholeWord` checks the word (`[s, e)`); the word lists
are `Set`s (with a first-character and a length filter before slicing). The 15 alternatives of
`conventionally-named-word` are all whole words, so each is a membership test on the word.

## Prism quirks reproduced

- `(^|\s)` is `^` without `m`: only the start of the text (fragment), never a line start; `$` is
  the fragment's end, so a word at a fragment's end (cut by a string token) counts as ending.
- `\s` is JavaScript's (U+00A0, U+2028, U+FEFF, … separate words), `\S` its complement.
- `! .*` needs a U+0020 space after `!` (a tab doesn't do), and runs to any line terminator;
  `!$` only at the fragment's end.
- `/* … */`, `![==[ … ]==]` and `[==[ … ]==]`: whitespace right after the opener, and the first
  closer that is followed by whitespace or the end (a closer followed by anything else is
  skipped, the lazy scan goes on). `={0,6}` gives back only to a `[`, so a run of seven or more
  `=` is no opener at all.
- Comment words `\b(?:BUGS?|FIX(?:MES?)?|…|XX+|\?{2,}|!{2,})\b`: `XX+`, `??`, `!!` only as a whole
  run (between two equal characters there is no boundary); `??` needs a word character before
  it (`\b` before `?`), `a???` (at the end) has none.
- Numbers: `i` without `u` folds only ASCII (`0B11`, `0XAF`, `3E-4`, `0x1.0P3`); `1/5.`,
  `23+1/5`, `-23-1/5`; `[+-]?(?:\d*\.\d+|\d+\.\d*|\d+)` is digits with at most one `.` and at
  least one digit (`.` alone is no number, it is a `conventionally-named-word`).
- `NAN:` and `USING:` and `/* */` cross whitespace; `NAN:\s+` takes line breaks too.
- `R/ … /flags`: the body loop has one way through (`\` takes the next character unless it is
  whitespace; an escape before whitespace ends it, and the regexp fails), so it ends at the first
  `/` it doesn't take; then `[idmsr]*` or `[idmsr]+-[idmsr]+`, then whitespace or the end.
- `custom-string` `[A-Z0-9\-]+"\s…"`: the name must start after whitespace (a lower-case letter
  before it, as in `a" x"`, makes it no custom string: then `string` takes `" x"`).
- `STRING:` / `HEREDOC:`: `\s+\S+` takes the whole name (line breaks before it included), then
  exactly `\n` or `\r\n` (a lone `\r`, U+2028 don't do), one line (`.*`), `\n`/`\r\n` again, then
  `\s*;` (`STRING:`) or any word (`HEREDOC:`, the marker isn't compared with the name).
  `semicolon-or-setlocal` inside `STRING:` needs `[\r\n][ \t]*` before the `;`.
- `USING:(?:\s\S+)*(?=\s+;(?:\s|$))`: the loop takes one whitespace character and a whole word at
  a time (two whitespace characters in a row end it), then gives words back until the lookahead
  holds: the match ends at the **last** `;` word reachable that way (`USING: a ; b ;` ends before
  the second `;`), and `USING: ;` is just `USING:`.
- `stack-effect-delimiter`: `(`, `call(`, `eval(`, `execute(` need whitespace after (not the end);
  `--` needs whitespace on both sides; `)` whitespace before.
- `constructor-word`: `<…>` of at least three characters, not `<=…=>`/`<-…->` (a run of `=` or
  `-` right after `<` followed by `>`: `<=>`, `<==>x>`; `<=x>` is one).
- `colon-syntax`: an optional `[A-Z0-9\-]+#?` name, then one or two `:` (three are no match, the
  greedy `:{1,2}` can't give back to whitespace), whitespace, and a word (`;x` is one, `;` alone
  isn't).
- `curly-brace-literal-delimiter` opening: ASCII letters (either case) then `{`, and whitespace
  after (not the end).

## Linearity

- `string` and `custom-string` share the scan of `(?:\\\S|[^"\\])*"` (`quoteClose`, memoized
  as `factor-dq` on the whole text: both are greedy). It jumps from `"`/`\` to the next with
  `nextOccurrence`.
- The closers of `/* */`, `![[ ]]`, `[[ ]]` (each `=` level its own closer) are found with
  `nextOccurrence`, and "the first closer at or after a position that is followed by whitespace"
  is memoized per closer (`factor-close-<closer>`).
- `USING:`'s word loop: the answer for a position (the last chain position at or after it where
  the lookahead holds) is memoized per fragment (`factor-using`): chains from different
  `USING:`s join, so `USING: a` repeated (no `;`) is linear. Prism is quadratic there.
- `! .*` ends at the next line terminator by lookup (`nextLineEnd`): `colon-syntax` (greedy) cuts
  into a line comment (`:  ! :  ! …` on one line), and the rest matches the comment again from
  each cut, to the same line end. Scanning for it each time was quadratic (`:  !` 8k → 32k
  characters: 69 → 575 ms; Prism 43 → 573 ms); looked up, it is linear.
- Greedy matchers find their openers (`"`, `/*`, `![`, `[`, `STRING:`, `HEREDOC:`, `:`) with
  `nextOccurrence`.

## Growth

`scripts/growth.ts factor` (725 inputs): none grows faster than 8x. Probed by hand (4k → 16k
characters, best of three, ms; ours is the built package):

| Unit (repeated)        | Ours        | Prism        | In `factor.test.ts` |
| ---------------------- | ----------- | ------------ | ------------------- |
| `"\`                   | 12.8 → 55   | 5.0 → 80     | yes                 |
| `" /*`                 | 7.2 → 9.1   | 75 → 5,584   | yes                 |
| ` /* "`                | 1.4 → 5.4   | 104 → 5,428  | yes                 |
| ` [[ "`                | 1.8 → 7.4   | 125 → 7,378  | yes                 |
| `" [[ `                | 1.6 → 9.0   | 132 → 9,490  | yes                 |
| `: /*`                 | 1.7 → 6.7   | 155 → 8,380  | yes                 |
| `/* :`                 | 1.5 → 6.5   | 168 → 9,222  | yes                 |
| `USING: /*`            | 2.4 → 5.1   | 31 → 2,229   | yes                 |
| ` USING: a`            | 2.8 → 6.5   | 3.3 → 72     | yes                 |
| ` /* */x`              | 2.5 → 9.8   | 1.2 → 16     | yes                 |
| `:  !` (see below)     | 18 → 77     | 43 → 573     | yes, and 5 variants |
| ` [==[ ]=]`            | 0.7 → 2.9   | 1.1 → 23     | yes                 |
| `: A"`                 | 336 → 8,495 | 891 → 40,120 | no (cascade)        |
| `A" :`                 | 390 → 4,867 | 502 → 16,203 | no (cascade)        |
| ` HEREDOC: a\n" /* \n` | 25 → 330    | 200 → 28,934 | no (cascade)        |

The `:  !` row is at 16k → 64k characters for ours, 8k → 32k for Prism (before the lookup, ours
was 49 → 678 ms at 16k → 64k). The line-comment cases in `factor.test.ts` are `:  !`, `::  !`, `NAN:  !`, `USING:  !`,
`A#:  !` and `a :  !` (Prism 32 → 542, 32 → 466, 29 → 383, 28 → 373, 17 → 249 ms at 8k → 32k).

The last three rows are one family of Prism's own rematch cascades, and it is wider than they
show: **every `colon-syntax` form (`:`, `::`, `NAN:`, `USING:`, `A#:`, a name before `:`) and
`HEREDOC:`, paired with a quote (a `custom-string` `A"` or a plain `"`) or with another greedy
block (`[=[`), cascades.** The pairwise growth search found about 48 such units of 728. Measured
(4k → 16k characters, ms):

| Unit (repeated)         | Ours        | Prism        |
| ----------------------- | ----------- | ------------ |
| ` :  HEREDOC: a\n`      | 80 → 1,209  | 318 → 10,984 |
| ` NAN:  HEREDOC: a\n`   | 103 → 1,187 | 130 → 6,204  |
| ` USING:  HEREDOC: a\n` | 49 → 787    | 105 → 6,893  |
| `"\n HEREDOC: a\n`      | 48 → 733    | 134 → 4,142  |
| ` HEREDOC: a\n"\n`      | 45 → 669    | 81 → 4,226   |
| `A" NAN:`               | 207 → 3,983 | 597 → 12,011 |
| `A" USING:`             | 167 → 2,932 | 521 → 9,662  |
| `: A" [=[ `             | 244 → 4,575 | 402 → 21,815 |

All of them are Prism's own rematch cascades, reproduced (ours is the same algorithm, so the
same tokens): `colon-syntax` (greedy) starts in a plain fragment and swallows part of a
`custom-string` token (`A" : A"`), the rest goes back as text, `custom-string` (greedy, earlier)
matches again across the next unit, and so on, each step walking the token list. The profile is
the engine's node walk (`matchGrammar`, 60-70%), not a matcher's scan; fixing it would take a
single-pass stage for Factor that reproduces the cascade's result. Ours is 2.5x to 90x faster
than Prism on them.

## Planted bugs

Each bug was planted alone in a copy of `factor.ts` (restored with `cp` and checked with `cmp`)
and `test/parity/factor.test.ts` run (`-t '^factor'`):

| Bug                                                                           | Caught by                                                 |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| `USING:` ends at the first `;` the loop reaches, not the last (backtracking)  | `special-using[0]`, random tokens (all kinds), real files |
| `custom-string` lookbehind whitespace one before `from` accepted (lookbehind) | `custom-string[0]`                                        |
| `\` before whitespace taken as an escape in strings (escape rule)             | `custom-string[0]`, `string[0]`, random tokens            |
| base letters `b o d x` lower case only (`i` flag case folding)                | `number[1]`, `number[7]`, random tokens                   |
| `! .*` runs to `\n` only (line terminators)                                   | `comment[0]`, random tokens                               |
| three colons accepted (`:{1,2}` backtracking)                                 | `colon-syntax[0]`, random tokens                          |
| seven `=` accepted in `![=======[` (`={0,6}`)                                 | `comment[2]`, random tokens, real files                   |
| word lists: `e - s <= max` → `< max` (each list's longest word never matches) | `every listed word` (all five lists)                      |

A review planted 28 more; 24 were caught by the suite as it was. The word-list length filter
above survived (random input reaches only a few of the 573 listed words), so `factor.test.ts`
now tokenizes every listed word: each list joined by spaces and by line breaks, and every word
with a character before or after it and with its last character dropped. The other three
survivors are equivalent:

- **`USING:` memo stores `tail` instead of `last`**, and **a memo hit forced to -1**: the memo
  is only read in states where its value is -1. A chain that fails memoizes -1 at every position
  on it, which is right either way. A chain that succeeds ends the matcher call, and the
  `special-using` token it gives replaces the fragment, so the positions memoized on it are never
  looked up again (a later `USING:` starts in a new fragment, with its own memo). Re-tokenizing
  the same text, and texts with repeated long `USING:` blocks (past 64 steps), gave no
  difference with either plant.
- **`quoteClose` takes an escape at the last character** (`b + 1 <= length`): the step after it
  looks for a quote past the end, finds none and returns -1, as the unplanted loop does.

## Speed

`scripts/check-language.ts factor`: 314 files, 136,714 characters; warm 46.3 ms against Prism's
25.1 ms (ratio 1.84), cold 98.9 ms against 60.5 ms. After the review fixes (other jobs running on
the machine): warm 46.5 ms against 23.0 ms (ratio 2.02, the REVIEW), cold 111.2 ms against 69.2
ms. Ours is unchanged (the line-comment lookup is a plain scan on texts under 256 characters);
Prism's warm time moved.

Factor's tokens are dense (nearly every word becomes one), so the time goes into ~30 patterns
each walking every remaining fragment; most corpus files are under 256 characters (no text
index). The first-character tables brought the ratio from 3.3 to under 2.

## Corpus

300 of RosettaCode's 1,200 Factor solutions, Prism's fixtures, and the only two Factor files on
this machine (nixpkgs' `factor-lang` test: `hello.factor`, `cli.factor`). `github.json` lists no
Factor repositories, so real-world library code (large vocabularies with `HEREDOC:`, `STRING:`,
`USING:` blocks, `![[ ]]`) is covered only through RosettaCode and the fuzz pieces.
