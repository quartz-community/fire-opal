# Inform 7

`src/languages/inform7.ts`, from `prism-inform7.js` (no other component changes it, no hook).
Token types in Obsidian's order: `string` (inside: `substitution`), `comment` (the only greedy
one), `title` (alias `important`), `number`, `verb` (`operator`), `keyword`, `property`
(`symbol`), `position` (`keyword`), `type` (`variable`), `punctuation`, `text` (`comment`).

## Prism quirks reproduced

- **The language is inside itself, and `text` is its own last type**: the component sets
  `string.inside.substitution.inside.rest = Prism.languages.inform7` and then adds `text` to that
  `rest`, which is the language object itself. So `text` (`\S(?:\s*\S)*`) is also a top-level
  type: whatever is left of a fragment after every other type, from its first non-space
  character to its last, is one `text` token (alias `comment`), prose and all. A substitution
  (`[…]` inside a string) has `delimiter` (`[`, `]`, alias `punctuation`) and then the whole
  language. Our grammar does the same (`substitutionInside.rest = inform7`).
- **`string`** (`"[^"]*"`, not greedy): no escapes, runs across lines; an unpaired `"` opens
  nothing.
- **`comment` and `substitution`** (`\[[^\[\]]+\]`): the innermost bracket pair with something
  in it (`[c [d] e]` gives `[d]`, `[]` is none). The comment is greedy: a bracket pair that starts
  inside a string doesn't make a comment (the match starts inside a token), one that starts
  before a string swallows it (`[ "x" ]`), and then strings are matched again (rematch).
  Inside a substitution the comment never matches: the brackets are `delimiter` tokens already.
- **`title`** (`^[ \t]*(?:book|…|part(?! of)|…)\b.+`, `i`, `m`): `^` after `\n`, `\r`, U+2028
  and U+2029 and at every fragment's start (so `"[book x]"` has a title inside the
  substitution); only spaces and tabs before the word; `part(?! of)` folds case (`Part OF x` is
  no title); `.+` needs at least one character on the line after the word (`Book` alone is none).
- **`number`**: the lookbehind `(^|[^-])` and `\b` before, `\b(?!-)` after. The match ends where
  its word ends; before a `-` the regex gives back `^\d+` (`2^3-` gives `2`), else `.\d+`
  (`1.5-` gives `1`), else fails (`3x-`, `7-`). `1.5^2-` gives `1.5`. Number words (`one` …
  `twelve`) only as whole words.
- **Word lists** (`verb`, `keyword`, `property`, `position`, `type`): `-` on either side blocks a
  word (`non-other`, `wom-en`); the alternation's order with optional parts taken first
  (`rulebooks`, `rulebook`, `rules`, `rule`; `inside from` before `inside`); the lookaheads
  `carry(?! out)`, `adjacent(?! to)` (case-folded) and `definition(?= *:)` (U+0020 only);
  multi-word entries (`fixed in place`, `pushable between rooms`) need exactly one U+0020
  between words. Case folding is ASCII only (`i` without `u`): `İ` (U+0130) and the Kelvin sign
  (U+212A), which `iu` folds onto `i` and `k`, keep `thİng`, `lİt`, `İs` and `booK x` plain
  text (pieces).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                              | Caught by                                   |
| -------------------------------------------------------------------------------- | ------------------------------------------- |
| `number` before a `-` gives back `.\d+` before `^\d+` (backtracking order)       | `number[0]`, random input (all three kinds) |
| The word lists' lookbehind character may lie before `from` (lookbehind edge)     | `number[0]`, `verb[0]` … `type[0]`          |
| `part(?! of)` compared case-sensitively (case folding)                           | `title[0]`, random input (all three kinds)  |
| `title`'s `.+` stops only at `\n` and `\r`, not U+2028/U+2029 (line terminators) | `title[0]`, random input (all three kinds)  |
| `definition(?= *:)` takes any whitespace before the `:`                          | `keyword[0]`, random input (two kinds)      |
| `lower()` folds with `toLowerCase()` (İ to i, Kelvin sign to k), found in review | 6 tests (pieces `lİt`, `thİng`, `booK x`)   |
| `title`'s first-letter filter misses `v` (the empty-line fast path)              | 5 tests                                     |

The lookbehind plant shows only in the matcher tests: in a tokenize, a non-greedy pattern runs
on its fragment from 0.

## Growth

No superlinear input found. The growth search reported `"        Book x"` at 9.1x (6 ms), a
timing artefact: by hand, ours takes 0.1 / 0.4 / 0.3 / 0.8 / 2.9 ms at 4k / 16k / 64k / 256k /
1M characters (one title over the whole line).

Rematch cascades probed by hand (4k / 16k / 64k, ms, ours vs Prism), all linear on both sides,
for example: `"[a"]` 7.0 / 2.6 / 11.6 vs 1.5 / 3.6 / 31.4 (256k: 57, 1M: 269); `[ "x" ` 0.6 /
4.5 / 22.4 vs 0.6 / 3.5 / 17.7; `"` 4.2 / 4.2 / 28.4 vs 2.0 / 2.1 / 35.6; `[a` 3.3 / 3.8 / 14.1
vs 0.1 / 0.6 / 2.2 (1M: 177). Also `[ "`, `"[`, `["a]"`, `"][""`, `Book "[x`, `is [`, `"[]`,
`[a"b]"`, `"\n[`, `1-`, `is-a `. The comment finds brackets and the string finds quotes by
lookup (`nextOccurrence`); `test/parity/inform7.test.ts` keeps three of these as growth guards.

Inputs without any match are linear but slower than Prism, most of all whitespace only: each
of the six word-start scans, the title's line walk and `text` visit every character in JS, where
V8's regex engine skips ahead natively. Ours vs Prism, ms at 16k / 64k / 256k / 1M:
`\n` repeated 2.2 / 10.6 / 38.3 / 110.8 vs 0.1 / 0.5 / 1.8 / 7.2 (about 15-20x), spaces 2.1 /
8.7 / 32.3 / 95.5 vs 0.2 / 0.8 / 2.0 / 8.7 (about 11-16x); `1-`, `is-a `, `[a` and `x` repeated
about 6-12x. Before review the title looked up the line end per empty line (binary search) and
tried all six words: 82 ms for 256k newlines; it now skips lines whose first letter cannot start
a title and ends an empty line without a lookup. Real files are within 2x (below).

The growth search's `}`, `1.` and `[comment with "quotes"]Check taking: …` (10.9x to 13.7x)
are timing artefacts: by hand 3.4 / 6.6 / 17.4 / 100 / 422, 3.7 / 2.3 / 9.8 / 75 / 288 and
2.6 / 3.1 / 7.4 / 30 / 146 ms at 4k / 16k / 64k / 256k / 1M, Prism 1.6 / 4.6 / 16 / 100 / 401,
2.1 / 1.1 / 13 / 77 / 196 and 0.9 / 1.0 / 3.6 / 14 / 109.

## Speed

`check-language` on the 216 files (4.57M characters): warm 364.9 ms ours vs 221.3 ms Prism (ratio 1.65), cold 723.5 vs 411.1 ms. Earlier runs had 1.68 and 1.53.

## For a reviewer

- Real code: 65 RosettaCode solutions, 142 GitHub files (`.ni`, `.i7x`) and Prism's fixtures
  (216 files). No Inform 7 files exist on this machine, so `test/corpus/inform7.txt` lists none.
- The word lists are expanded by hand into the regexes' order (`ex(stem, …ends)`); a missing or
  misordered expansion would show in the matcher tests, since the pieces include every word.
