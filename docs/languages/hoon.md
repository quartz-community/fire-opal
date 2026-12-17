# Hoon

`src/languages/hoon.ts`, from `prism-hoon.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (greedy), `string` (greedy), `constant`, `class-name`,
`function`, `keyword`. No `inside` grammars, no aliases, no lookbehinds.

## Prism quirks reproduced

- **`::.*`**: the first `::` starts the comment (`:::` is a comment from its first colon); `.`
  stops at U+2028 and U+2029 too.
- **Strings span lines**: `[^"\\]` takes line breaks, but `\\.` doesn't, so a backslash before a
  line terminator (U+2028 included) or at the end of the text ends the string unclosed and the
  search goes on to the next quote. The first unescaped quote closes (no unit starts with the
  quote). `"` and `'` are tried at each position in that order; `'''` is the string `''` and a
  stray `'`.
- **`constant`**: `%.` takes only a lower-case `n` or `y` (`%.N`, `%.x` are no constant: `[\w-]+`
  can't start at the `.`); otherwise `%` plus a `[\w-]+` run, so `%-`, `%_a` and `%a-` are
  constants (and `%-` is never a keyword).
- **`class-name` has the `i` flag without `u`**: `[a-z0-9]` folds ASCII only (`@UD`). The
  optional name gives trailing dashes back (`@a--` is `@a`), and a name of dashes only is
  dropped (`@-` is `@`). Every `*` is a class name, so `|*`, `+*`, `^*`, … are never keywords.
- **`function`**: `(?:\+[-+] {2})?` needs exactly two spaces and a lower-case letter after them
  (`++  foo` is one token; `++ foo`, `++\tfoo`, `++  Foo` are not). Without the `i` flag: a name
  starts at any lower-case letter, even inside a word (`fooBar` is `foo` and `ar`, `1a` has
  `a`). Trailing dashes are given back.
- **`keyword`**: every alternative is two characters long, so the alternatives' order never
  matters; a table of pairs replaces the alternation.
- Earlier patterns take characters before `keyword` sees them: `%`-pairs followed by a word
  character are constants, `@` and `*` are class names, `++  name` is a function.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                              | Result                                                                        |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| a name keeps its trailing dashes (backtracking of `[a-z0-9-]*[a-z0-9]`)          | caught: 6 tests (matchers, random input, real files)                          |
| an escape before CR or U+2028 accepted (only `\n` checked: line-terminator rule) | caught: 4 tests (`string[0]`, random, other-whitespace, long)                 |
| `class-name` without ASCII case folding (`@UD`)                                  | caught: 5 tests                                                               |
| an escape skips one character instead of two (escape rule)                       | caught: 5 tests                                                               |
| `++` prefix accepts U+00A0 as its second space                                   | caught: 2 tests (`function[0]`, other-whitespace)                             |
| `constant`'s run without `-`                                                     | caught: 5 tests                                                               |
| `%.N` taken as a constant (case of `[ny]`)                                       | survived at first; caught (4 tests) after adding `%.N`, `%.Y`                 |
| the escape-chain memo never consulted                                            | caught: `"\` 16k -> 64k takes 5.5 s -> 98 s (the `growth` cases never finish) |
| function prefix accepts `+=` besides `+-`/`++` (second character)                | survived at first (review); caught (4 tests) after adding `+=  a`, `+         | a`, … |

Two first attempts turned out equivalent, not bugs: requiring only `s + 3 < length` for the `++`
prefix (the letter check at `s + 4` reads NaN past the end and fails anyway), and letting `%.x`
fall through to the `[\w-]+` branch (it can't start at a `.`).

## Growth

`scripts/growth.ts hoon 8 400` (final run): 0 of 660 inputs grow faster than 8x for 4x the text.

Probed by hand (units repeated to 4k and 16k characters, then 64k and 256k, compared with
Prism): strings and comment openers mixed (`"::`, `'::`, `::"`, `'"::\n`, `"::'`, `"::\n'::\n`,
`'::"::\n`, `"a::'b\n`), quotes of the other kind inside (`"'`, `'''"`, `"""'`), unfinished
escapes (`"\` + LF, `'\` + LF + `"`), and dense runes and names (`@a`, `%a`, `*a-`, `.^`,
`++  a`, `a"b`, to 1M characters). All linear for ours; the rematch cascades (a string swallowing
a comment) stay short, as the strings are found by lookup.

Prism is quadratic where a quote doesn't close and the following quotes lie inside its own
escape chain: each one scans the chain to the end again (64k -> 256k characters):

| Unit  | Prism            | Ours (before the memo) | Ours            |
| ----- | ---------------- | ---------------------- | --------------- |
| `"\`  | 1.56 s -> 28.5 s | 294 ms -> 1.36 s       | 76 ms -> 277 ms |
| `'\"` | 715 ms -> 11.0 s | 98 ms -> 453 ms        | 69 ms -> 144 ms |

The first version (the shared `memoized`, which looks up only after 64 steps) was linear but
paid 64 steps per quote in such a chain. `quoteEnd` now looks the chain up from its first
backslash on (a string without a backslash before its closing quote, nearly all of them, never
touches the memo; times above are the built package, best of two runs on a loaded machine).

Prism is quadratic on a second kind too, found by `scripts/growth.ts`: on one line, a string
swallows the comment that started inside it, and the comment found again after the string runs
to the line's end again, swallowed by the next string (a rematch cascade). Ours is linear (line
ends and quotes by lookup); 64k -> 256k characters:

| Unit      | Prism            | Ours           |
| --------- | ---------------- | -------------- |
| `'::':#`  | 410 ms -> 6.42 s | 30 ms -> 73 ms |
| `":: "?@` | 354 ms -> 5.97 s | 36 ms -> 75 ms |

The growth search's other reports change from run to run (the machine was loaded) and are timer
noise at 5 to 17 ms: `@`, `@'`, `.*`, `.=`, `*`, `**` and a long piece ending in `+-` (9.4x to
42x there). Measured again at 64k -> 256k: `@` 6.7x, `@'` 7.8x, `.*` 3.7x, `.=` 8.3x, `*` 8.9x,
`**` 7.7x, the long piece 2.9x; at 256k -> 1M: `@` 3.1x, `@'` 4.0x, `.=` 5.4x, `*` 5.0x (Prism
2.6x to 4.4x there, with the same absolute times as ours: 450 to 560 ms at 1M). These inputs are
one token every one or two characters; the garbage collector decides the ratio.

These five cases are in `test/parity/hoon.test.ts` (`growth`).

Unclosed escapes before a line break (`"\` + LF + `'`, `'\` + LF + `"`, CR, U+2028) are linear
for both, but ours took ~30 ms at 256k characters against Prism's ~1.2 ms (its regex fails at
once): every quote went through `quoteEnd`'s memo. A quote whose first escape fails now returns
before the memo: ~12 ms. The rest is the lookup tables and the tokenize pass over a text with no
token at all; a constant factor, not growth.

## Speed

`scripts/check-language.ts hoon` (158 files, 1.02M characters, same process, alternating):
final run: warm 18.5 ms ours, 16.3 ms Prism (1.13x); cold 45 ms, 32 ms (an earlier run on a
loaded machine: 1.17x warm). The first version (quote bodies
scanned character by character through `memoized`) was 2.17x warm; finding the closing quote
and the next backslash by lookup brought it to 1.1-1.2x. Hoon is dense in runes; `keyword` is a pair table,
`function` and `class-name` are plain scans (Prism's regexes there are as cheap: an `indexOf`
jump for `@`/`*` would scan a fragment to its end on every call where one of them is missing).

## For a reviewer

- No hoon files on this machine: `test/corpus/hoon.txt` is empty. The corpus is RosettaCode's 35
  solutions and 119 files from `urbit/urbit` in `test/corpus/github.json` (plus Prism's
  fixtures): 158 files, enough variety (arvo apps, libraries, generators).
