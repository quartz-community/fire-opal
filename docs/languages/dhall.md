# Dhall

`src/languages/dhall.ts`, from prism-dhall.js (Obsidian's effective grammar is the file's own:
no other component changes it, no hook). Token types in Prism's order: `comment`, `string`
(greedy, with `interpolation` > `expression` that is Dhall again, alias `language-dhall`, and
`punctuation`), `label` (greedy), `url` (greedy), `env` (greedy, with `function`, `operator`,
`variable` inside), `hash` (with `function`, `operator`, `number` inside), `keyword`, `builtin`,
`boolean`, `number`, `operator`, `punctuation`, `class-name`.

## Prism quirks reproduced

- **Block comments nest one level only**: `{- a {- b -} c -}` is one comment, but a `{-` inside
  a nested one fails the whole comment at that start (`{- {- {- -} -} -}` starts its comment at
  the second `{-`). An unclosed `{-` is no comment at all (the text goes on to other patterns),
  and `{-}` doesn't close itself (`{--}` does). The comment isn't greedy: it stops at a
  fragment's edge.
- **`--.*`** stops at any line terminator (U+2028 and U+2029 too).
- **Double-quoted strings** span lines; `\` before a line terminator (or at the end) is no
  escape, and the string fails there.
- **`''` strings**: in a run of quotes, `'''` takes three while three are left, a single one is
  `'(?!')`, two close the string unless a `$` follows them; `''${` goes on (`''${x}''` is one
  string), `''$` without `{` fails the string at that start. So `''x''''` is `''x''` + `''`,
  and `''''` (two quotes and an immediate close) is a string.
- **Interpolation** `\$\{[^{}]*\}`: `${a${b}` starts at the second `${`; `${}` is punctuation only
  (the `expression` needs a character); the expression is Dhall again, strings inside included.
- **URLs** need `\b` before `http` (`xhttp://a` has none) and one URL character after `://`; the
  query part takes `/` and `?` too.
- **`env:`** takes a name that doesn't start with a digit, or a quoted name without `=` (`\=` is
  an escape and fine).
- **Hashes** are exactly 64 hex digits followed by a non-word character (`sha256:` + 65 digits
  is none).
- **Numbers**: `1.5x` gives `1` (the fraction is given back to find `\b` before the `.`), `1.5e`
  gives `1`, `1e5x` gives nothing, `0x1g` nothing; `-Infinity` and `+1` take their sign, `+-1`
  its `-` only; `e` and `x` are lower case only (no `i` flag).
- **Keywords**: `as` before `assert` (backtracks at the `\b`), `∀` anywhere.
- **Operators**: `/\` before `//\\`, `===` before `==`; a lone `!`, `&`, `-` or `/` is none (`/`
  is punctuation).

## Planted bugs

Each one alone, restored from a copy of the file afterwards:

| Bug                                                                          | Caught by                                                       |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------- |
| backtracking: `1.5x` not falling back to `1` (no `\b` before a `.` accepted) | `number[0]` matcher, all token runs                             |
| lookbehind edge: a block comment's `{` accepted before `from`                | `comment[0]` matcher                                            |
| escape: `\` before a line terminator taken as an escape in `"…"`             | `string[0]` matcher, all token runs                             |
| line terminator: `--.*` ending at `\n` only (not `\r`, U+2028, U+2029)       | `comment[0]` matcher, all token runs                            |
| case: `[\da-fA-F]` without `A-F`                                             | `hash[0]`, its `number[0]`, `number[0]`, real files, token runs |
| `''` before `$` without `{` closing the string (instead of failing it)       | `string[0]` matcher, all token runs                             |
| `env:` without the `\b` before it                                            | `env[0]` matcher, all token runs                                |
| memo on the whole text: a block comment ending past the fragment accepted    | long random input                                               |

`expression[0]` (the whole interpolation must be `${…}`) needed weighted pieces (`${x}`, `${`,
`}`) to reach its 1,000 hits.

## Growth

Fixed: `∀a` repeated was quadratic here (16x for 4x the text) and not in Prism: the keyword
matcher ran `words()` and searched `∀` separately, so each search for one scanned to the next
match of the other. One pass for both now (in `growth()`).

Linear here, quadratic in Prism (16k characters, Prism → ours): `'''"` 80 → 4.8 ms (64k:
1,244 → 17 ms), `''${` 67 → 5 ms, `'''"{-` 50 → 3 ms, `'''`` ` `` 134 → 5 ms. In `growth()`.

**Quadratic in both (Prism's own rematch cascade)**: a backtick label that overlaps a string, e.g.
`` `" `` repeated (4k: Prism 107 ms, ours 125 ms; 16k: 2.0 s / 3.5 s; 64k: 57 s / 54 s), `` "` ``,
`` `'' `` / `` ''` `` (16k: Prism 0.85 s / 0.72 s, ours 1.2 s), `` `env:" `` / `` env:"` ``
(16k: 0.17 s, ours 0.19-0.21 s), `` `-}" `` (16k: 0.40 s, ours 0.50 s). The greedy label swallows
the string token its closing backtick lies in, the string pattern is matched again from there
and every later string moves by one quote, once per label: Prism's tokens depend on that order
of rematches, and the engine replays it. Fixing it needs a single-pass stage for Dhall.

## Speed

`scripts/check-language.ts` (122 files, 190k characters): warm 10.1 ms against Prism's 5.4 ms
(1.86x), cold 37 ms against 25.8 ms. An earlier run on a busier machine gave 1.8x (12.1 against
6.7 ms).

## Corpus

No Dhall files on this machine and none on RosettaCode: the corpus is the 110 GitHub files
listed in `test/corpus/github.json` (dhall-lang, dhall-kubernetes, github-actions-dhall, …) and
Prism's fixtures. `test/corpus/dhall.txt` lists none.
