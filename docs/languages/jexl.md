# jexl

`src/languages/jexl.ts`, from prism-jexl.js (Obsidian's effective grammar is the file's own: no
other component changes it, no hook, no inside grammars). Token types in Prism's order: `string`,
`transform` (alias `function`), `function`, `number`, `operator`, `boolean`, `keyword`,
`punctuation`. **No pattern is greedy**, so there are no rematches and no rematch cascades: every
pattern runs on the text between the tokens found before it.

## Prism quirks reproduced

- **Strings** (`(["'])(?:\\[\s\S]|(?!\1)[^\\])*\1`) span lines, and `\` escapes anything, a line
  break included. A backslash as the last character, or no closing quote, fails the string at
  that quote; the search goes on from the next quote (of either kind), so `"a\'b'` gives the
  string `'b'`.
- **Name characters**: `[a-zA-Zа-яА-Я_À-ÖØ-öø-ÿ$]` with no flags:
  ASCII letters, `_`, `$`, Latin-1 letters (not `×` U+00D7 or `÷` U+00F7), and Cyrillic U+0410 to
  U+044F only (`ё` U+0451 and `Ѐ` U+0400 are no name characters). Later characters add `\d`.
- **`transform`** is `(\|\s*)NAME` (lookbehind): any `\s` between the pipe and the name (U+00A0,
  line breaks, U+2028), and `||x` gives the second pipe's `x`. The pipe stays an operator.
- **`function`** has no `\b`: in `1f(` the name starts at `f` (digits before it are skipped), and
  the token includes the spaces before `(` (`f (` is one token `f `). Backtracking never helps
  (giving characters back leaves a name character or a space before the `(`), so the whole run
  of name characters from its first name start decides.
- **Numbers** (`\b\d+(?:\.\d+)?\b|\B\.\d+\b`): `1.5a` is `1` (the fraction gives back, the `.`
  is a boundary), `1a` is no number, `a.5` has none (`\B` before the dot needs a non-word
  character before it). As `number` isn't greedy, `1.5.3` is `1.5` and then `.3` (the second
  piece starts at the dot, with nothing before it).
- **Operators**: single `=` and `&` are none (only `==`, `&&`); `===` is `==` then nothing.

## Planted bugs

Each was planted alone (from a copy of the file) and the parity suite run; all were caught:

| Planted                                                                        | Caught by                                                                              |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| backtracking: no fallback to the integer when the fraction is followed by `\w` | `number[0]` matcher check, token comparisons                                           |
| lookbehind: `\|\s*` taking only space, tab and `\n` (not U+00A0 etc.)          | `transform[0]`, tokens with other whitespace                                           |
| escape: a backslash skipping one character instead of two                      | `string[0]`, token comparisons                                                         |
| class: Cyrillic up to U+0451 (`ё`)                                             | `transform[0]`, `function[0]`                                                          |
| `\B` before `.` checking digits only (not `\w`)                                | `number[0]`, token comparisons                                                         |
| string scan memoized per fragment instead of on the whole text                 | growth test "closed strings before unclosed ones" (quadratic, the run does not finish) |

One plant survives and is equivalent: dropping the check that a memoized string end lies inside
the fragment (`e <= offset + text.length`). `string` is the grammar's first pattern and jexl is in
no other grammar, so its fragments are always suffixes of the whole text and an end past the
fragment cannot occur. The check stays for correctness if that ever changes.

## Growth

`scripts/growth.ts jexl`: 0 of 529 (and 0 of 924 in an earlier run) inputs grow faster than 8x.
Hand probes (unclosed strings, strings mixed with comment-like and transform openers, long
space runs after `|` and names, `1.1.1.`), at 4k / 16k / 64k characters, best of three:

| Unit (repeated)   | Ours 4k / 16k / 64k | Prism 4k / 16k  |
| ----------------- | ------------------- | --------------- |
| `'\\\` (unclosed) | 2.3 / 4.0 / 14.6 ms | 11.4 / 145.7 ms |
| `'a'\"`           | 4.7 / 5.8 / 23.3 ms | 12.5 / 205.6 ms |
| every other probe | linear              | linear          |

Both quadratic inputs are Prism's regex scanning each unclosed string to the end of the text
from every quote (no rematch cascade: nothing is greedy). Ours memoizes the string body's scan
(one memo per quote kind) on the whole text via `located(text)`, as each closed string cuts a new
fragment; both are in `test/parity/jexl.test.ts` as growth cases.

A final `check-language` run (load average 26 on this machine) marked 12 inputs REVIEW at 8.4x to
10.3x, among them `}`, `)` and ` {` alone, which are trivially linear. Measured again by CPU time
at 64k / 256k / 1M characters: `}` 9.4 / 79.0 / 358.3 ms (8.4x, then 4.5x), `|é1f()` 7.7 / 77.9 /
396.6 ms (10.1x, then 5.1x), ` foo.bar(1, 'x')//` 11.0 / 74.3 / 425.7 ms (6.7x, then 5.7x); the
others alike. jq shows the same step on `}` (11.7 / 101.0 / 399.3 ms) where every character is a
token; SQL, where `}` is no token, doesn't (3.6x). So it is the engine's cost per token (memory
and garbage collection once there are a few hundred thousand tokens), not jexl's matchers, which
are linear from there on. An earlier run on a quieter machine passed the gate (0 of 529).

## Speed

`check-language`: 80 files, 173,565 characters; warm ours 6.7 ms, Prism 5.3 ms (ratio 1.27);
cold ours 28.6 ms, Prism 15.9 ms.

## Corpus

No JEXL files exist on this machine (`test/corpus/jexl.txt` lists none and says so) and
RosettaCode has no JEXL. The corpus is GitHub's 73 files (`test/corpus/github.json`, several of
them copies of one `blame-mods.jexl` across modpack versions, and many from one repository of
Java JEXL-like scripts) plus Prism's fixtures. Real JEXL (Mozilla/TomFrost's JavaScript JEXL,
which this grammar is for) is thin in it; the fuzz pieces include its typical expressions
(transforms, filters, `in`, ternaries).
