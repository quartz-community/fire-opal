# Power Query M (`powerquery`, aliases `pq`, `mscript`)

`src/languages/powerquery.ts`, from prism-powerquery.js (Obsidian's effective grammar is the
component's own: nothing modifies it). Eleven token types, 27 patterns; `comment`,
`quoted-identifier` and `string` are greedy, `function` and `number` have lookbehinds.

## Prism quirks reproduced

- **Strings and quoted identifiers** (`"(?:[^"\r\n]|"")*"(?!")`): the loop takes doubled quotes,
  so the string closes at the first quote that isn't doubled; at a line break (`\r`, `\n` only:
  U+2028 and U+2029 are string content) or the end nothing given back helps, so no match from
  that quote. `""""` is one string, `"x""` followed by a line break none. One scan for both
  patterns, memoized on the text (a scan from a position doesn't depend on where it started).
- `#!"…"` starts at the `#!` when it lies at `from` or later; `#"…"` is a quoted identifier
  before `string` sees it.
- **Comments**: `(^|[^\\])`: a comment opener right after a backslash is no comment (`\//`), and
  the lookbehind character must lie in the fragment. An unclosed `/*` is no comment (and no
  `//` either).
- **Numbers**: `[+-]?(?:\b\d+\.)?\b\d+` backtracks out of the fraction when what follows fails:
  `1.5e` and `1.5x` give the number `1` (the `\b` after `1`, before the dot, holds). `+.5` is
  matched by `[+-]\.\d+` with its sign; `.5` after a dot (`..5`) is no number (`(^|[^.])`), and
  after a word character neither (`\B`). The `(^|[^.])` group is the lookbehind: Prism removes it
  only when it matched (the other alternatives leave it undefined). Hex `0X1F` and exponent `E`
  fold case (`i`, ASCII only).
- **Functions**: `(^|[^#\w.])[a-z_][\w.]*(?=\s*\()`: the name is the whole run of `[\w.]`
  (giving it back never helps: the lookahead would see a word character or a dot), so the matcher
  goes from each `(` back over the spaces (any `\s`, U+00A0 and U+2028 too) and the run. A name
  after `#` or starting with a digit or a dot is none (`#f(`, `.f(`, `1x(`).
- **Constants**: `\bDay\.(?:…)\b` and the like are searched from each occurrence of the prefix;
  `\b(?:Any|…|Time)\.Type\b` from each `.Type` (the name is the word run before it, which must
  start at `from` or later).
- `keyword`'s two alternatives (`\bword\b` and `#word\b`) are tried in one pass.

## Planted bugs (all caught by the suite)

| Bug                                                                      | Caught by                     |
| ------------------------------------------------------------------------ | ----------------------------- |
| number: no fallback to the digits before the dot when the fraction fails | `number[0]`, random, corpus   |
| comment: lookbehind character allowed one before `from`                  | `comment[0]`, random          |
| string: U+2028 ends a string (line terminator rule)                      | `string[0]`, other whitespace |
| number: exponent only lower-case `e` (case folding)                      | `number[0]`, random, corpus   |
| string: `#!` before `from` taken                                         | `string[0]`                   |
| function: name after `#` accepted                                        | `function[0]`, random         |
| function: `\s*` before `(` only spaces                                   | `function[0]`, random         |
| function: `_` not a name start                                           | `function[0]`, random         |
| number: a dot before `.5` accepted as the lookbehind                     | `number[0]`, random           |
| number: exponent without its closing `\b`                                | `number[0]`, random           |
| constants: no `\b` before the prefix                                     | `constant[0..14]`             |
| `.Type` constants: name starting before `from`                           | `constant[15]`                |

Skipping the rest of a word run in `number` once its start failed was planted as a bug too and
passes: it is equivalent (inside a word run neither `\b` nor `\B`+dot can start a match).

## Growth

- Fixed: `keyword` first ran the word search and the `#` search separately and took the earlier
  one, so text with only `#date…` keywords (or only word keywords) searched to the end for every
  match: `#date(2020, 1, 1)` repeated grew 12.9x for 4x the text (Prism 1.7x). Now one pass;
  in `test/parity/powerquery.test.ts`.
- **Known (Prism's own rematch cascade)**: `/*/*"` repeated. `/*/` holds a `*/`, so block comments
  and strings overlap all the way: each string swallows comments and the comments are retried
  (Prism runs the comment regex 854,934 times at 16k characters, and so do we). Quadratic in
  both:

  | Unit (repeated)   | 16k: ours / Prism | 64k: ours / Prism |
  | ----------------- | ----------------- | ----------------- |
  | `/*/*"`           | 336 ms / 144 ms   | 5.7 s / 3.9 s     |
  | `/*/*"/ / / / / ` | 29 ms / 22 ms     | 604 ms / 337 ms   |
  | `#"/*/*"`         | 400 ms / 195 ms   | (not measured)    |

  The per-call cost is mostly the engine's (`matchGrammar`); the comment matcher keeps the next
  `/*` and `//` by lookup and advances each only when passed (one `/` walk instead made
  `/*/*"/ / / / / ` 13x where Prism is 4x at 16k).

- The growth search (596 inputs) finds nothing else.

## Speed

From `scripts/check-language.ts` (114 files, 519,056 characters):
`coldMs ours 92.6 / Prism 41.2, warmMs ours 34.7 / Prism 19.3, warmRatio 1.8`.

## Corpus

No local Power Query files on this machine (`.pq`, `.pqm` searched in `/nix/store`,
`/usr/share`, `~`), and RosettaCode has no Power Query: the corpus is the 104 GitHub files in
`test/corpus/github.json` plus Prism's fixtures (`test/corpus/powerquery.txt` lists none).

## For a reviewer

- `typed()` builds `text.slice(s, k)` for each `.Type` to look it up in a set; cheap at real-code
  frequencies.
- `string` and `quoted-identifier` share one memo (`powerquery-quoted`): the scan from a quote is
  the same for both.
