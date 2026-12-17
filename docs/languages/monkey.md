# Monkey

`src/languages/monkey.ts`, from `prism-monkey.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment`, `string`, `preprocessor` (alias `property`) — the
three greedy ones — then `function`, `type-char` (alias `class-name`), `number`, `keyword`,
`operator`, `punctuation`. No inside grammars.

## Prism quirks reproduced

- **No `u` flag anywhere**: `\b` and `\w` are ASCII, and the `i` flag folds ASCII letters only
  (`#REM`, `#end`, `ELSEIF`, `mod=` all match; nothing non-ASCII folds onto them).
- **`comment`** (`^#Rem\s[\s\S]*?^#End|'.+`, `i` and `m`): a `#Rem` block needs a `#Rem` at a
  line start and exactly one whitespace character of any kind after it (`#Rem `, `#Rem\v`),
  and ends at the first `#End` at a line start after that character — `#Endif` and `#EndRem`
  end it too (nothing is required after `#End`), and with `#Rem\n#End` the `#End` right after the
  line break counts. Without such an `#End` the block is no comment at all (its line is then a
  `preprocessor`). `^` holds after `\n`, `\r`, U+2028 and U+2029. `'.+` needs at least one
  character before the line ends (a lone `'` is nothing).
- **`string`** (`"[^"\r\n]*"`): only `\r` and `\n` leave a quote unclosed; U+2028 and U+2029 are
  inside strings. No escapes (Monkey doubles nothing either: `""` is an empty string).
- **`preprocessor`** (`(^[ \t]*)#.+`, `m`, greedy, lookbehind): only spaces and tabs before the
  `#` (a U+00A0 or `\v` indent makes it none), and at least one character after it.
- **`function`** (`\b\w+(?=\()`): a whole word right before `(`; `a (` is no function.
- **`type-char`** (`\b[?%#$]`): `\b` before a non-word character means "after a word character",
  so `x#`, `i%`, `s$`, `b?` (and `x$ff`: the `$` is the type-char, `ff` is a plain word).
- **`number`** (`((?:\.\.)?)(?:(?:\b|\B-\.?|\B\.)\d+(?:(?!\.\.)\.\d*)?|\$[\da-f]+)`, `i`,
  lookbehind): a `..` before a number is lookbehind, not part of it (`1..5` is `1`, then `5`
  after `..`, and the `..` is an operator). The fraction is skipped before `..` (`1..`), taken
  otherwise even without digits (`1.`, and `0.5.` is `0.5` then punctuation). `-` belongs to the
  number only after a non-word character (`a-1` is `a`, `-`, `1`; `-1`, `-.5` are numbers);
  `-.` gives its `.` back when no digit follows. `$` and hex digits in any case.
- **`keyword`**: with `\b` on both sides a keyword is a whole word, so the alternation's order
  (`Else` before `ElseIf`, `End` before `EndIf`) never matters.
- **`operator`**: `Mod`, `Shl`, `Shr` take a following `=` (`Mod=`); `And`, `Not`, `Or` don't. `:`
  alone is punctuation, `:=` an operator; `.` alone punctuation, `..` an operator.
- Non-greedy patterns run on their fragment from 0 (the engine does as Prism), so lookbehind
  characters and `\b` never look before a fragment.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                        | Caught by                                                |
| -------------------------------------------------------------------------- | -------------------------------------------------------- |
| `#End` searched one character after `#Rem\s` (backtracking: `#Rem\n#End`)  | `comment[0]`, random input (all three kinds)             |
| The lazy `[\s\S]*?^#End` takes the last `#End` (backtracking)              | `comment[0]`, random input (all three kinds), real files |
| `preprocessor`'s `^` taken to hold at the search's start (lookbehind edge) | `preprocessor[0]`, random input (all three kinds)        |
| U+2028 ends a string (line-terminator rule)                                | `string[0]`, random input (all three kinds)              |
| `#End` only in that case (case folding)                                    | `comment[0]`, random input (all three kinds), real files |
| `(?!\.\.)` dropped from the fraction (lookahead)                           | `number[0]`, random input (all three kinds), real files  |
| `remEnd`'s last answer reused up to 50 characters past it (memo edge)      | long random input, real files                            |
| `-\.?` keeps its `.` without a digit after it                              | not caught: equivalent (both fail, `\d+` needs a digit)  |
| `remEnd`'s last answer reused up to 4 characters past it                   | not caught: equivalent (no `#Rem\s` can start in `#End`) |

Monkey has no escapes (no escape rule to plant).

## Growth

`scripts/growth.ts` finds nothing superlinear in ours; probed by hand too (string and comment
openers mixed, unclosed `#Rem`s with strings and comments, preprocessor lines holding strings).
Prism is quadratic on these (ms, `unit` repeated; ours linear, in `monkey.test.ts` both as token
parity and as `growth()` cases):

| Unit           | Prism 4k / 16k / 64k | Ours 16k / 64k / 256k / 1M | Why (Prism)                                                                                        |
| -------------- | -------------------- | -------------------------- | -------------------------------------------------------------------------------------------------- |
| `"'"`          | 6.2 / 26.8 / 366     | 1.9 / 11.7 / 61.7 / 288    | rematch cascade: each string swallows the comment starting inside it, the comment is matched again |
| `#Rem x\n`     | 0.5 / 8.2 / 79.5     | 7.3 / 9.9 / 22.6 / 125     | every unclosed `#Rem` scans to the end for an `#End`                                               |
| `"\n#Rem \n`   | 0.3 / 4.7 / 39.5     | 5.7 / 7.3 / 27.1 / 149     | the same                                                                                           |
| `#Rem x\n'a\n` | 1.0 / 4.7 / 40.1     | 5.3 / 8.2 / 33.2 / 196     | the same                                                                                           |

Fixed on the way: the unclosed-`#Rem` inputs were linear but slow (`#Rem x\n` at 1M: 949 ms): the
`#End` scan is memoized, but `memoized` takes 64 steps before it looks anything up, at every
`#Rem`. `remEnd` now also keeps its last answer (every start from the last one up to its `#End`
has the same answer; after a -1 every later start has -1): 125 ms.

An earlier `check-language` run flagged `"#Rem\nblock\n#End\n"` (10.6x at the growth search's
small sizes, 9 ms); measured again it is linear (ms at 16k / 64k / 256k / 1M: 4.0 / 10.1 / 19.2 /
59.5): timer noise at a few milliseconds. The final run reports nothing.

## Speed

`check-language` (final run): 149 files, 973,283 characters: warm ours 51.2 ms, Prism 36.6 ms
(1.40x); cold 111.2 ms against 79.1 ms.

## For a reviewer

- The corpus is thin on RosettaCode (1 solution) but has 140 GitHub files (Monkey X and Monkey2,
  12 repositories); no Monkey files exist on this machine outside the corpus
  (`test/corpus/monkey.txt` only explains that).
- `remEnd`'s last-answer cache stores under keys -1 and -2 of its memo map (positions are never
  negative).
