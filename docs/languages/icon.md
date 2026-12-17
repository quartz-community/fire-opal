# icon

`src/languages/icon.ts`: prism-icon.js as Obsidian loads it. No component modifies it, it has no
hook and no inside grammars, and it is built on no other language. The effective grammar
(`scripts/dump-grammar.ts icon 3`) is prismjs 1.30.0's file. Prism knows it only as `icon`.

## Prism quirks reproduced

- `comment` (`#.*`) comes first and isn't greedy; `string` is greedy, so a string swallows a
  comment that starts inside it (`"#"`), and the comment is matched again on what follows.
- `string`: `(["'])(?:(?!\1)[^\\\r\n_]|\\.|_(?!\1)(?:\r\n|[\s\S]))*\1`. Each alternative
  starts with a different character, so the first character the loop can't take decides (giving
  back iterations always leaves a `\`, a `_` or a non-quote before the closing quote):
  - `_` is Icon's continuation: it takes the next character, whatever it is (a line break too),
    or `\r\n` as one, but never the string's own quote. `"a_"` is no string (the `_` can't take
    the `"`, and a bare `_` isn't allowed); `"a_'"` is.
  - `\\.`: a backslash before CR, LF, U+2028, U+2029 or the end fails the string.
  - a bare CR or LF fails it; a bare U+2028 doesn't (`[^\\\r\n_]`).
- `number` (`i` without `u`: ASCII folding only):
  - radix literals `\d+r[a-z\d]+\b`: `16rFF`, `36Rzz`; `16r_` and `16rF_` fail (a `_` after
    the run leaves no `\b`), and the decimal alternative then fails too (`r` follows the digits).
  - decimal: `1.5x` gives `1` (dropping the fraction, `\b` before the `.`), `1.5e` gives `1`,
    `1e5x` and `1ex` give nothing (no `\b` inside a word). `1.5e3` and `1E+5` are whole numbers.
  - `\.\d+\b` has no `\b` before it: `a.5` gives `.5`. `.5x` gives nothing.
- `builtin-keyword` (alias `variable`): `&` and a listed word; every alternative is letters, so
  `\b` holds only where the word after `&` ends: `&e` matches, `&errorx`, `&e_` and `&E` don't,
  `&dateline` and `&errornumber` match whole. Case-sensitive.
- `directive` (alias `builtin`): `$` and a run of word characters (`$1` too).
- `function`: a whole word not starting with a digit, followed by `\s*` and `(` or `{`, or by
  `\s*!\s*[` (U+00A0 and the other `\s` count). `1f(` gives nothing (no `\b` inside a word).
- `operator`: the alternatives in order, each greedy, then an optional `:=` after the group:
  `+:` (not before `=`) is one operator, `+:=` is `+` then `:=` in the same token; `~===:=`,
  `<<=:=` and `|||:=` are single operators, `|:=` is `|` then `:=` (the lone `|` is outside the
  group). `~` alone and `|` alone are operators; `::` is two.

## Planted bugs

Each bug was planted alone in a copy of `icon.ts`, the suite (`test/parity/icon.test.ts`) run,
and the file restored from the copy (`cp`):

| Bug                                                                     | Caught by                                      |
| ----------------------------------------------------------------------- | ---------------------------------------------- |
| number: no fallback to the digits without their fraction (backtracking) | `number[0]`, random tokens (all three kinds)   |
| number: no `\b` required before a digit (`a1` gave `1`)                 | `number[0]`, random tokens, real files         |
| string: `\\.` takes a line terminator after the backslash (escape rule) | `string[0]`, random tokens (all three kinds)   |
| number: radix `R` not folded to `r` (case folding)                      | `number[0]`, random tokens, real files         |
| string: `_` before `\r\n` takes only the `\r` (line-terminator rule)    | `string[0]`, random tokens (all three kinds)   |
| operator: `[+-]:(?!=)` without its lookahead                            | `operator[0]`, random tokens (all three kinds) |

An independent review planted nine more, all caught: a bare U+2028 failing the string, `&e_`
matching (`[A-Za-z0-9]` for `\w`), `function`'s `\s*` skipping only ASCII spaces, `~===` capped
at three characters, `\b` required before `.5`, `_` taking the string's own quote, a function
word starting with a digit, `:=:` giving `:=`, and an exponent without its `-` sign.

## Growth

`scripts/growth.ts icon`: 0 of 645 inputs grow faster than 8x for 4x the text.

Probed by hand (string openers mixed with comment openers, unclosed strings, continuations), and
by an independent review:

- Unclosed runs of escaped quotes (`"\` or `'\` repeated): Prism's worst Icon input. Every quote
  starts a string that the regex scans to the end of the text before it fails, so Prism's own
  scanning is quadratic, without any rematch. Linear here only through the memoized string body
  (one memo per quote): with the memo dropped, ours goes from 26 to 464 ms for 4k to 16k, and the
  `growth()` case fails.
- One-line rematch cascades, where each string swallows the comment running to the line's end and
  the comment is matched again on the rest: quadratic in Prism, linear here (`nextLineEnd` and the
  memoized string scans).

| Unit repeated | 16k: Prism / ours | 64k: Prism / ours |
| ------------- | ----------------- | ----------------- |
| `"\`          | 163 / 8.5 ms      | 2648 / 35 ms      |
| `'\`          | 164 / 8.1 ms      | 2711 / 35 ms      |
| `'_'#`        | 15.7 / 1.8 ms     | 247 / 12 ms       |
| `"\"#`        | 15.2 / 1.7 ms     | 230 / 10 ms       |
| `'\'#`        | 33.6 / 4.5 ms     | 492 / 25 ms       |
| `"_"#`        | 27.9 / 3.3 ms     | 479 / 28 ms       |
| `'a_'#'`      | 20.8 / 2.9 ms     | 338 / 14 ms       |
| `'_"#"`       | 24.0 / 2.2 ms     | 408 / 14 ms       |
| `"a'#"`       | 11.7 / 1.3 ms     | 178 / 9.5 ms      |
| `'_"_'#"`     | 9.0 / 1.8 ms      | 134 / 7.9 ms      |
| `"\"'\'#`     | 9.1 / 1.4 ms      | 136 / 6.9 ms      |

All are `growth()` cases in `test/parity/icon.test.ts`; Prism's tokens are matched on each. Multi-line variants (`'_\n'#`,
`"_\r\n"#`) are linear in both (1M characters: Prism 453 / 383 ms, ours 604 / 427 ms).

## Speed

`check-language`: 258 files, 203,293 characters; warm: ours 8.7 ms, Prism 8.1 ms (ratio 1.08);
cold: ours 46.8 ms, Prism 20.3 ms.

## Corpus

No Icon files on this machine (`test/corpus/icon.txt` lists none); the corpus is RosettaCode's
Icon solutions (300 of 750) and Prism's fixtures. `test/corpus/github.json` has no Icon files.
