# TypoScript

`src/languages/typoscript.ts`: prism-typoscript.js (`tsconfig` is an alias). Obsidian's effective
grammar (`npx tsx scripts/dump-grammar.ts typoscript 3`) has 8 token types; no other component
changes it, and it is built on no other language. The keyword list is `KEYWORDS`,
prism-typoscript.js's `keywords` word for word; a test rebuilds Prism's regex from it and compares
the source.

## How the patterns are reproduced

| Pattern                | Regex (shortened)                                      | Here                                                                        |
| ---------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------- |
| `comment[0]`           | `(^\|[^\\])\/\*[\s\S]*?(?:\*\/\|$)`                    | `/*` and `*/` by lookup; unclosed runs to the end                           |
| `comment[1]` (greedy)  | `(^\|[^\\:= \t]\|(?:^\|[^= \t])[ \t]+)\/\/.*`          | `lineCommentStart`: the lookbehind read backwards; next valid `//` memoized |
| `comment[2]` (greedy)  | `(^\|[^"'])#.*`                                        | next `#` not after a quote, memoized                                        |
| `function[0]`          | `<INCLUDE_TYPOSCRIPT:\s*source\s*=\s*(?:"…"\|'…')\s*>` | `<INCLUDE_TYPOSCRIPT:` by lookup, then each part in order                   |
| `function[1]`          | `@import\s*(?:"[^"\r\n]*"\|'[^'\r\n]*')`               | `@import` by lookup                                                         |
| `… > string`           | `"[^"\r\n]*"\|'[^'\r\n]*'`                             | `lineStringEnd`: the closing quote, no `\n` or `\r` before it               |
| `string`               | `^([^=]*=[< ]?)(?:(?!\]\n).)*`                         | `assignment`: only at a fragment's start                                    |
| `string > function`    | `\{\$.*\}`                                             | `{$` to the line's last `}`                                                 |
| `string > number`      | `^\d+$`                                                | the whole fragment, digits only                                             |
| `number`               | `\b\d+\s*[.{=]`                                        | digits, `\s*`, one of `.{=`; no `\b` inside a digit run                     |
| `tag`                  | `\.?[-\w\\]+\.?`                                       | a dot only when a name follows                                              |
| `keyword`, `operator`… | `\b(?:ACT\|…)\b`, `[<>]=?\|[!=]=?=?\|…`                | `words`, `operatorLength`                                                   |

## Prism's behaviour reproduced

- **`string` is the rest of the line after a fragment's first `=`**: `^` without `m` is the
  fragment's start, and `[^=]*` crosses lines, so in one fragment only the first `=` starts a
  string (`a = 1⏎b = 2`: `b`, `=` and `2` are a tag, an operator and a tag). Every comment and
  include token starts a new fragment, and so a new first `=`. One `<` or space after the `=`
  is left out of the string (`=<`, `= `); the string can be empty (`a =⏎`), and it stops before
  a `]` that is followed by `\n` (only `\n`: `]\r` and `]` + U+2028 don't stop it, the line
  terminator does).
- **Inside a string**, `^\d+$` is a whole fragment: `{$a}12` gives the constant and the number
  `12`; `a 12` gives no number. `\{\$.*\}` runs to the line's last `}` (`{$a} {$b}` is one
  token).
- **Line comments**: `//` after `\`, `:` or `=` is no comment (`http://x`, `a=//x`), nor after
  spaces or tabs that follow an `=` (`a = //x`); after spaces or tabs at the start of the text
  it is (`^[ \t]+`). Only space and tab count (`=` U+00A0 `//` is a comment). As the pattern is
  greedy, its lookbehind character must be at the search start or later: with the search start
  inside the spaces before `//`, there is no match there.
- **Hash comments**: `#` right after a quote is none (`"#fff"`); anything else, `#` in the
  middle of a word included, starts one.
- **Block comments** need no `*/` (`$` without `m` is the end of the text): an unclosed `/*`
  runs to the end; `\/*` is none.
- **Quoted strings in includes** don't cross `\n` or `\r`, but do cross U+2028 and U+2029
  (`[^"\r\n]`).
- **`number`**: `\s*` takes any whitespace including line breaks (`10⏎=`); `a1.` has no `\b`
  before the `1`, and no position inside a digit run has one either.
- **`tag`**: `.` followed by no name character gives the dot back (`..a` is `.` punctuation and
  the tag `.a`); a trailing dot is part of the tag (`lib.`).

## Planted bugs

Each was planted alone in a copy of the module, the suite run, the module restored with `cp`.

| Bug                                                                                  | Caught by                                                        |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| backtracking: `\{\$.*\}` ends at the first `}` instead of the last                   | `string > function` matcher, random input, other whitespace      |
| lookbehind edge: `^[ \t]+//` (spaces from the start of the text) not accepted        | `comment[1]` matcher, random input                               |
| lookbehind edge: a lookbehind starting one character before the search start allowed | `comment[1]` matcher, random input                               |
| escape rule: `\/*` starts a block comment                                            | `comment[0]` matcher, random input                               |
| line terminator: `\r` doesn't end an include's quoted string                         | `function[0] > string`, `function[1]` matchers, other whitespace |
| line terminator: `]` before any line terminator ends `string` (not only `\n`)        | `string` matcher, random input                                   |
| whitespace: `number`'s `\s*` takes only spaces                                       | `number` matcher, random input                                   |
| memo collision: the `#` scan shares the `//` scan's memo                             | not caught: equivalent (see below)                               |

The two memoized scans record positions just after a rejected `//` or `#` (`q + 1`); a position
after a `/` is never one after a `#`, so the two memos can't share a key and the collision can't
change a result.

## Growth

`scripts/growth.ts` (569 inputs): none grows faster than 8x for 4x the text. By hand, repeated
mixes of the greedy comments' openers, block comments, unclosed quotes and includes (the
`CASCADES` in the test file, at 4k/16k and 64k/256k characters against Prism):

- `/*//` repeated: **Prism is quadratic** (64k characters: 118 ms; 256k: 1,842 ms, 15.6x), ours
  linear (4.9 ms, 21.6 ms). Each line comment swallows the block comment it overlaps and the
  rest is matched again (a rematch cascade); our line ends and block closes are lookups. In
  `test/parity/typoscript.test.ts` as a growth case.
- `/**/=//x` and `/**/"#` (comment openers whose lookbehind fails, after many fragments): linear
  in both, with or without the memoized scans (Prism's greedy search stops for good once a
  search finds nothing). Kept as growth cases to guard the scans.
- Everything else probed (`\/*`, `"#//`, `'#`, `=//`, `{$a`, `@import '`, unclosed includes,
  `a = b⏎/**/`): linear in both.

`'#` and `"#//` repeated are linear but ~10x slower than Prism in absolute terms at 256k
characters (18 ms against 1.5 ms): the memoized scans record every rejected `#`/`//`, where
Prism's regex makes one native pass. Ordinary code has few rejected openers.

## Speed

From `scripts/check-language.ts typoscript` (106 files, 154,925 characters):
`coldMs` ours 31.1, Prism 18.4; `warmMs` ours 5.4, Prism 3.9 (`warmRatio` 1.37).

## Corpus

100 GitHub files (`test/corpus/github.json`), Prism's fixtures, and one local file (nvim
treesitter-context's `test.typoscript`); RosettaCode has no TypoScript. Only one distinct
TypoScript file exists on this machine.
