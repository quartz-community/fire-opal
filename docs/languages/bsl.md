# BSL (1C:Enterprise, OneScript)

`src/languages/bsl.ts`, from prism-bsl.js (no other component changes it; nothing after-tokenize).
Prism's id is `bsl`, alias `oscript`. Token types in Prism's order: `comment`, `string` (a
greedy `"…"` string, then a `'…'` date), `keyword` (Russian, then English), `number`, `operator`
(symbols, Russian, English), `punctuation`, `directive` (greedy `&…` and `#…` lines, alias
`important`).

## Prism's behaviour reproduced

- **Case folding of Cyrillic.** The Russian keywords and operators have the `i` flag without
  `u`: characters match when their canonical forms (ECMAScript's Canonicalize: the upper case,
  when that is one code unit and doesn't take a non-ASCII character into ASCII) are equal. So
  `ПОКА`, `Пока` and `пока` are keywords, and so are words spelled with the old Cyrillic
  variants U+1C80–U+1C88 (`ᲀозврат`: `ᲀ` folds to `В`); `ſ` is no `s` and the Kelvin sign no
  `k`. `canonical()` computes the form per code unit with `toUpperCase` (no regex); a temporary
  script checked it against V8's regexes for all 65,536 code units, for every keyword letter
  and for the letter-like class below.
- **The letter-like class** `[\wЀ-҄҇-ԯᴫᵸⷠ-ⷿꙀ-ꚟ︮︯]`
  (the Russian words' lookbehind and lookahead, the number's lookbehind) is also matched with the
  `i` flag: a character belongs when its canonical form is a member's, so U+1C80–U+1C88 belong
  although they aren't in the ranges. U+0485 and U+0486 (combining marks) don't: `Пока҅` is
  a keyword.
- **Alternation order with an outer lookahead.** `(?:…|иначе|…|иначеесли|…)(?![W])`: a word that
  fails the lookahead gives way to a later one, so `ИначеЕсли` is one keyword, and `Или` an
  operator after `И` fails; English `\b(?:…|else|elseif|…)\b` likewise.
- **English words** fold ASCII only; `\b` is ASCII `\w`, so `пif` has the keyword `if` (a
  Cyrillic letter is no `\w` there) while `пока` inside `xпока` isn't one (the class is wider).
- **Strings** `"(?:[^"]|"")*"(?!")`: doubled quotes are taken in pairs, the first single `"`
  closes; a string never ends on a giving-back (`"a""` is no string at its first quote, but `""`
  at its third). Multi-line (the body takes line breaks).
- **Dates** `'(?:[^'\r\n\\]|\\.)*'`: CR and LF end them, U+2028 and U+2029 don't (they're in
  the body's class), but a backslash before any line terminator (U+2028 too) or the end fails.
- **Numbers**: lookbehind `(^(?=\d)|[^W])` (at the fragment's start only before a digit, so
  `.5` at a fragment's start is `.` + `5`), `\d+(?:\.\d*)?|\.\d+`, then an optional
  `E[+-]?\d+` (`e` too).
- **Directives** `^([ \t]*)[&#].*` with the `m` flag, greedy: `^` after `\n`, `\r`, U+2028 or
  U+2029; the line's start must be at the search's start or later (a greedy pattern's lookbehind
  group must be in the fragment).
- **Punctuation** `\(\.|\.\)|…`: `(.` and `.)` are one token each.

## Planted bugs (all caught)

| Bug                                                                           | Caught by                                                          |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Russian words: a word that fails the lookahead ends the search (backtracking) | `keyword[0]`, `operator[1]`, random, whitespace, long, real files  |
| Russian words: lookbehind character may be before `from`                      | `keyword[0]`, `operator[1]`                                        |
| date: `\` + U+2028 accepted as an escape (only CR and LF refused)             | `string[1]`, random, whitespace, long                              |
| case folding: no folding from U+1C80 up (`ᲀ` not `В`)                         | `keyword[0]`, `number[0]`, `operator[1]`, random, whitespace, long |
| directive: line start only after `\n` / `\r` (not U+2028/U+2029)              | `directive[0]`, `directive[1]`, random, whitespace, long           |
| number: `^` without `(?=\d)` (`.5` at a fragment's start whole)               | `number[0]`, random, whitespace, long, real files                  |

## Growth

`scripts/growth.ts bsl 8 400`: 0 of 594 inputs grow faster than 8x.

Probed by hand (unit repeated to ~4k and ~16k characters, best of two, ms):

| Unit           | Ours        | Prism       |
| -------------- | ----------- | ----------- |
| `'\`           | 6.5 → 7.4   | 6.3 → 125   |
| `\'` U+2028    | 9.2 → 7.6   | 8.9 → 137   |
| `"\n#`         | 230 → 4,499 | 212 → 4,843 |
| `\n#"`         | 247 → 4,259 | 194 → 3,708 |
| `"\n&`         | 207 → 4,344 | 208 → 4,529 |
| `\n&"`         | 241 → 3,761 | 277 → 3,609 |
| `\n# "a`       | 118 → 1,880 | 77 → 1,441  |
| `"` U+2028 `#` | 316 → 5,928 | 343 → 6,515 |

- The dates (`'\`, `\'` + U+2028) are quadratic in Prism (every quote's date scanned to the end
  of the text); ours memoizes the body's scan on the whole text and is linear (`growth` cases).
- **Known quadratic, as in Prism: a string that spans a line break before a directive.** In
  `"\n#"\n#"…` each directive line (`#"`) overlaps the next string, swallows it, and the
  rematch re-cuts every later string one position on (a cascade to the end of the text); the
  next directive does it again. That is Prism's own rematch cascade (its algorithm, not a
  regex), reproduced token for token, at about Prism's speed. 16k characters take ~4.5 s in
  both. Real code doesn't do this (a directive line inside a multi-line string is rare, and each
  one costs one cascade over what follows).
- Growth cases (`test/parity/bsl.test.ts`) guard the date's memoized scan, a string's body with
  doubled quotes, and the lookups of quotes, `//`, `&` and `#`.

## Corpus

No RosettaCode language and no BSL or OneScript files on this machine (`test/corpus/bsl.txt` is
not there: the only `.os` files found are `pf.os` fingerprint lists of nftables/iptables). The
real files are GitHub's (100, about three quarters of them 1C code; the rest are `.bsl` shaders
and a BSL license, which test parity too) and Prism's fixtures.

## Speed

`scripts/check-language.ts bsl` (107 files, 1.34M characters): warm ours 95.4 ms, Prism
76.1 ms (ratio 1.25); cold ours 228 ms, Prism 133 ms.

```
{"language":"bsl","files":107,"chars":1343118,"coldMs":{"ours":228.4,"prism":132.9},"warmMs":{"ours":95.4,"prism":76.1},"warmRatio":1.25}
```
