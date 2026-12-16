# Prolog

`src/languages/prolog.ts`, from `prism-prolog.js` as Obsidian loads it: no other component
changes it, no hook, no inside grammars, no other language required. The effective grammar
(`scripts/dump-grammar.ts prolog 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment` (greedy), `string` (greedy), `builtin`, `function`, `number`, `operator`,
`punctuation`, one pattern each. No regex has a flag or a lookbehind group. No shared file
changed apart from `registry.ts` (generated).

`comment` and `string` are made in one left-to-right pass (`greedyPass`, through
`definition.tokenize`), and the engine continues from `builtin` (`tokenizeFrom`): Prism's
rematch cascades between the two are quadratic (see Growth), the engine's too.

## The greedy pass

Prism's two greedy passes come to the leftmost match at each position (a comment and a string
never start at the same character). The comment pass takes the leftmost comments; the string
pass finds a string in a gap, which starts before the next comment and swallows the comments it
overlaps; the rematch then takes the leftmost comments again from the string's end, up to the
next comment still standing (leftmost from there too, since nothing before it matched); a match
that starts inside a token is skipped. Neither regex has a lookbehind or `^`, and a match's end
doesn't depend on the tokens (both search the whole text), so the leftmost match from a position
is the same however Prism got there. Every gap is one text node (a swallowing match's `after`
takes the text nodes after it), so the later, non-greedy types see Prism's fragments. Checked
beyond the suite: every text up to 6 characters over `/ * " ' % LF \ CR a (` (1.1M) and up to 9
pieces over `/ * " ' %LF` (2.4M) give the engine's tokens, and up to 5 characters over
`/ * " ' % LF \ x 1 space` (111k) Obsidian's. The pass searches each matcher again only once the
position has passed its last match's start (from any position up to that start, the leftmost
match is the same), so every unclosed quote or `/*` is walked over once.

## Prism quirks reproduced

- **`comment`** (`\/\*[\s\S]*?\*\/|%.*`): every `%` starts a line comment up to the next line
  terminator (`\n`, `\r`, U+2028, U+2029), an empty one included. A `/*` needs its `*/` (not
  overlapping the opener: `/*/` isn't closed); a `/*` without one has no closed `/*` after it
  either, so the search falls back to the next `%`. Both openers are found by lookup
  (`nextOccurrence`), the close by `nextBlockClose`.
- **`string`** (`(["'])(?:\1\1|\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1(?!\1)`): a doubled quote is
  part of the body, `\` escapes any character (a line break included; `\` + CR LF takes both),
  an unescaped CR or LF ends it unclosed, U+2028 is an ordinary character. The loop stops only
  at a lone quote (closes), a CR or LF, a `\` at the end, or the end; backtracking can't close
  anywhere else (a given-back `QQ` unit has a quote after its first half, `\` + CR given back
  from `\` + CR LF leaves an LF), so the first lone quote closes and an unclosed body is no
  match: `'''x` unclosed is the string `''` at the second quote. Either quote kind is tried at
  each start, leftmost first.
- **`builtin`**: `fx fy xfx xfy xf yfx yf` as whole words only (`xfz`, `yfy` are nothing).
- **`function`** (`\b[a-z]\w*(?:(?=\()|\/\d+)`): only a lowercase run start counts (`Foo(`,
  `_foo(`, `1foo(` are not functions; `f1(` is), and only the run's end decides (`foo(`, or
  `foo/12` with the arity in the token). `foo/` and `foo/x` are no function.
- **`number`** (`\b\d+(?:\.\d*)?`): a digit run start only (`a1` has none), `1.` keeps the dot,
  `1.5e10` is `1.5` then plain `e10`.
- **`operator`**: a run of `:\=><-?*@/;+^|!$.` (so `:-`, `-->`, `=..`, `\+` are one token each;
  `.` ending a clause joins a preceding symbol run), or `is mod not xor` as whole words.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                     | Caught by                                                          |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `\` + CR LF takes only the CR (escape rule)                                             | `string[0]`, random input (all three kinds)                        |
| `\` doesn't escape an LF (escape rule)                                                  | `string[0]`, random input, real files                              |
| an unclosed string closes on its first half of a doubled quote (backtracking, SQL-like) | `string[0]`, random input (all three kinds)                        |
| `%` comment ends at CR/LF only, not U+2028 (line-terminator rule)                       | `comment[0]`, random input (all three kinds)                       |
| `number`'s `\b` assumed at `from` (boundary edge)                                       | `number[0]`                                                        |
| `function` accepts an uppercase start (`[a-z]`, no `i`: case rule)                      | `function[0]`, random input, real files                            |
| `quoteClose` without its memo                                                           | the three escape-chain `growth` cases (16x to 17x for 4x text)     |
| the block close found with `text.indexOf` instead of `nextBlockClose`                   | the `/*%\n` and `/*"%\n` `growth` cases (14x to 15x); added for it |

The greedy pass, each planted alone:

| Bug                                                                   | Caught by                                                  |
| --------------------------------------------------------------------- | ---------------------------------------------------------- |
| no pass (the engine does `comment` and `string`, cascades and all)    | the five cascade `growth` cases (17x to 18x); added for it |
| an empty text gives `[]`, not `[""]`                                  | random input (both kinds)                                  |
| the string match isn't searched again once a comment has passed it    | every token test (an endless loop, out of memory)          |
| a gap split after its first character (fragment edges)                | random input (all three kinds), real files                 |
| a comment found before the position (overlapping the last token) kept | random input (all three kinds), real files                 |
| a string one character before a comment loses to it                   | random input (all three kinds)                             |

The plants above still fail as before with the pass (the memo and block-close plants through
the same growth cases), and so do the review's: `yf` removed, an unclosed double quote stopping
the search for later ones, a CR not ending a string body, `1.` keeping its dot only before a
digit, an unclosed `/*` not falling back to `%`, a doubled quote at the end closing on its
first half, and one memo for both quote kinds (long random input).

Before the last two growth cases were added, the `indexOf` plant survived: the engine remembers
where a greedy pattern found nothing, so an unclosed `/*` costs one scan unless a later `%`
comment makes the pattern search again past each `/*`, which those units do.

## Growth

`check-language`'s growth search: 0 of 546 inputs grow faster than 8x. A review's sweep of 958
units (three-part units of `/* */ " ' % LF a / * \`, and `/*` with two more) at 16k / 64k flags
none above a few milliseconds. Repeat units probed by hand (best of 3, ms; ours from the built
package at 4k / 16k / 64k, Prism at 4k / 16k):

| Unit        | Ours 4k / 16k / 64k   | Prism 4k / 16k |
| ----------- | --------------------- | -------------- |
| `"\`        | 14.60 / 11.11 / 51.62 | 39.12 / 647.00 |
| `'\`        | 2.32 / 10.33 / 50.33  | 31.85 / 630.86 |
| `'\"`       | 1.37 / 6.39 / 39.10   | 16.36 / 225.37 |
| `"\'`       | 1.29 / 5.98 / 34.80   | 27.09 / 315.97 |
| `"/*`       | 1.92 / 4.72 / 10.07   | 7.11 / 79.91   |
| `/*"`       | 0.43 / 2.25 / 14.91   | 2.75 / 42.77   |
| `'/*"`      | 0.38 / 1.66 / 9.82    | 2.99 / 75.13   |
| `"%"'`      | 0.82 / 4.28 / 22.84   | 1.83 / 21.90   |
| `/*"%` + LF | 0.48 / 1.67 / 7.71    | 1.07 / 11.82   |
| `"'` / `'"` | 0.74 / 6.19 / 22.81   | 0.34 / 2.83    |
| `''"`       | 0.50 / 5.81 / 36.85   | 0.29 / 5.00    |
| `a(`        | 0.71 / 2.31 / 31.82   | 0.85 / 7.44    |

(Measured before the greedy pass; re-measured after it, each is the same or faster.)

**Rematch cascades over closed block comments.** Prism is quadratic through its own rematch
cascade on quotes interleaved with closed (or closable) block comments: `/*/*"`, `/*/*'`,
`*/'*/`, `"*/*`, `/*"*` repeated, and about 40 more three-part units (`/*"/*`, `*/'/`,
`"/*/`, `*/*/"`, `/"/*`, `*"*/`, …). Each quote opens a string that swallows the comments up to
the next quote; the comments after it are matched again to the text's end (each new comment
swallows the next old one, so the rematch's reach keeps growing), and then the next quote does
the same. Prism's tokens are a simple leftmost scan (`/*/*"` repeated: comment `/*/*"/*/`,
operator `*`, string `"/*/*"`, …), and the greedy pass makes them directly. The engine
reproduced the cascade step for step and was quadratic too, often slower than Prism (64k: 4.0 to
7.6 s, Prism 2 to 5 s); `growth.ts`' 4k / 16k search missed it (the ratio at those sizes is
noisy: 0.6x to 18x across runs), 16k / 64k shows it every time. Best of 5 / best of 2, ms:

| Unit    | Ours 16k / 64k / 256k | Prism 16k / 64k |
| ------- | --------------------- | --------------- |
| `/*/*"` | 2.6 / 4.7 / 21.3      | 155 / 2048      |
| `/*/*'` | 0.9 / 3.9 / 23.3      | 112 / 2127      |
| `*/'*/` | 1.1 / 4.5 / 27.3      | 155 / 2065      |
| `"*/*`  | 1.2 / 6.0 / 29.5      | 217 / 3832      |
| `/*"*`  | 1.2 / 5.7 / 27.8      | 189 / 3619      |

These five are in `test/parity/prolog.test.ts` (without the pass: 17x to 18x for 4x the text).

Every Prism-quadratic unit found is linear here: the escape chains, strings over comments,
unclosed block comments, and the cascades. At larger sizes (16k / 64k / 256k / 1M, best of 5)
ours stays near-linear, e.g. `"\` 22.9 / 44.6 / 219.1 / 1485.7 ms and `a(` 6.4 / 17.5 / 132.1 /
714.2 ms; the 256k-to-1M step runs 5x to 8x, which is the allocation of a token (or a memo
entry) per one to three characters, not a rescan.

## Speed

`check-language` (268 files, 231,724 characters):
`{"coldMs":{"ours":29.8,"prism":23.5},"warmMs":{"ours":10.7,"prism":8.4},"warmRatio":1.28}`
(with the greedy pass; before it, 42.7 / 26 cold and 11.8 / 10 warm, ratio 1.18: run to run
noise of the same size).

## For a reviewer

- The corpus is RosettaCode's Prolog solutions and Prism's fixtures only: no Prolog sources
  exist on this machine (`.pl` files here are Perl, `.pro` files qmake/ProGuard), and
  `test/corpus/github.json` has no Prolog entries.
- `quoteClose` uses `located()` like Erlang's, although `string` is greedy and always gets the
  whole text (offset 0); it costs nothing and keeps it right if the pattern were ever used on
  fragments.
