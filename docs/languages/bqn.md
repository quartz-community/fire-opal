# BQN

`src/languages/bqn.ts`, from `prism-bqn.js` as Obsidian loads it. No other component changes it,
it has no hook and no other language inside it. The effective grammar
(`scripts/dump-grammar.ts bqn 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`shebang` (greedy, alias `important`), `comment` (greedy), `string-literal` (greedy, alias
`string`), `character-literal` (greedy, alias `char`), `function`, `dot-notation-on-brackets`
(alias `namespace`), `special-name` (alias `keyword`), `dot-notation-on-name` (alias
`namespace`), `word-number-scientific` (alias `number`), `word-name` (alias `symbol`),
`word-number` (alias `number`), `null-literal` (alias `char`), `primitive-functions`,
`primitive-1-operators`, `primitive-2-operators` (alias `operator`), `punctuation`. No regex
has a flag (no `i`, `m` or `u`), no lookbehinds, no inside grammars. The only shared file that
changed is `registry.ts`, which is generated.

## Prism quirks reproduced

- **No `u` flag**: BQN's special names (`𝕨 𝕩 𝕗 𝕘 𝕤 𝕣 𝕎 𝕏 𝔽 𝔾 𝕊`) are astral characters, and
  Prism's regexes see their UTF-16 halves. All of them are `\uD835` + a low half, so
  `special-name` looks for `\uD835` (or `_` for `_𝕣_` / `_𝕣`) and checks the next code unit. A
  lone half, or `\uD835` before another `\uD835`, is matched by code unit as Prism does (the
  pieces include lone halves and mismatched pairs).
- **`shebang`** (`^#![ \t]*\/.*`, greedy, no `m`): only at the very start of the text (a greedy
  pattern searches the whole text, where `^` holds only at 0). Only spaces and tabs before the
  `/`; `#!x` and `#! /` fall to `comment`.
- **`comment`** (`#.*`, greedy): to the next line terminator (U+2028 and U+2029 included).
- **`string-literal`** (`"(?:[^"]|"")*"`, greedy): `""` is a doubled quote; the body takes line
  breaks. At the end of the text without a lone closing quote the loop gives back its last
  `""` pair and that pair's first quote closes: `"a""b` (unclosed) is the string `"a"`. With no
  pair either, no match, and no later quote can match (every later quote is part of a pair), so
  the search ends.
- **`character-literal`** (`'(?:[\s\S]|[\uD800-\uDBFF][\uDC00-\uDFFF])'`, greedy): any one code
  unit between quotes (`'''` is a character: the middle quote is the code unit), else a
  surrogate pair. `'😀'` takes the second alternative only after `[\s\S]` took the high half
  and found no quote.
- **`function`** (`•[\w¯.∞π]+[\w¯.∞π]*`): the bullet and the run after it (dots included: `•file.At`
  is one token). A bare `•` is no match.
- **`dot-notation-on-brackets`** (`\{(?=.*\}\.)|\}\.`): a `{` is a namespace only if a `}.`
  follows on the same line (`.*` stops at every line terminator); a `}.` always is. Not greedy:
  the lookahead sees only the fragment (a string token between `{` and `}.` hides the `}.`).
- **`dot-notation-on-name`** (`[A-Za-z_][\w¯∞π]*\.`): the class has no dot, so a name's run has
  to end at the dot; a run that doesn't is skipped whole (Prism retries each start in it).
  `1a.` matches from `a` (a digit can't start it).
- **`word-number-scientific`** (`\d+(?:\.\d+)?[eE]¯?\d+`): the fraction is given back when no `e`
  follows it (`1.5x` no match, `1.e5` no match at `1`, then `e5` is a name), `¯` given back when
  no digit follows. It comes before `word-name`, and names come before `word-number`: `1e5` is
  scientific, but in `a1e5` the name takes everything.
- **`word-number`**:
  `[¯∞π]?(?:\d*\.?\b\d+(?:e[+¯]?\d+|E[+¯]?\d+)?|¯|∞|π)(?:j¯?(?:(?:\d+(?:\.\d+)?|\.\d+)(?:e[+¯]?\d+|E[+¯]?\d+)?|¯|∞|π))?`
  (no `i`): the same backtracking as APL's number (docs/languages/apl.md): the `\b` holds after
  a dot or at a digit run's start after a non-word character; `1.` is `1` and a `.`; `¯`, `∞`,
  `π` alone, `¯¯`, `ππ`, `π∞` are numbers; `1j¯` with nothing valid after `¯` keeps the `¯` as the
  imaginary part. Only lower-case `j` (`1J2` is `1` and the name `J2`; in practice names come
  first, so the matcher test is what checks it).
- **Punctuation**: `.` is punctuation where no earlier pattern took it.

## Planted bugs (recipe step 5)

Each one was planted on its own in a saved copy of the module and then restored with `cp`. All
were caught:

| Bug                                                                                                                      | Caught by                                                 |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| string: no give-back of the last `""` pair at the end of the text (backtracking)                                         | `string-literal[0]`, random input (all three)             |
| string: `""` closes instead of doubling (escape rule)                                                                    | `string-literal[0]`, random input (all three), real files |
| word-number: `J` accepted as well as `j` (case folding)                                                                  | `word-number[0]`                                          |
| brackets: only `\n` ends the lookahead's `.*`, not `\r`, U+2028, U+2029 (line terminator)                                | `dot-notation-on-brackets[0]`, random input (all three)   |
| word-number: the `\b` before a digit run takes every ASCII character from `0` to `z` as a word character (boundary edge) | `word-number[0]`, random input (all three), real files    |
| character: the surrogate pair's low half excludes U+DFFF (class edge)                                                    | `character-literal[0]`, random input (all three)          |

## Growth

`check-language`'s growth search reported only inputs of a few milliseconds (8x to 9x); measured
again at 64k, 256k and 1M characters they grow 4.2x to 5.5x per 4x (linear plus allocation):
`"⍳"` 2.9 / 12.3 / 47.7 ms, `"≡}.x¯"` 4.8 / 41.1 / 183.7 ms, `"'ab'"` 5.8 / 29.8 / 144.1 ms,
`"\"\"\"\"¯¯"` 5.1 / 27.7 / 132.2 ms, `"π"` 6.2 / 37.5 / 170.7 ms, `"\"#\n"` 11.8 / 84.1 /
466.6 ms, `"# c\n"` 6.3 / 29.0 / 153.8 ms. Their 8x at small sizes is timer noise on a loaded machine.

Linear where Prism is quadratic (in `test/parity/bqn.test.ts` as `growth()` cases; 4k → 16k
characters):

| Unit  | Ours         | Prism           | Why Prism is quadratic                                        |
| ----- | ------------ | --------------- | ------------------------------------------------------------- |
| `{`   | 2.2 → 5.1 ms | 10.3 → 146.7 ms | the lookahead `.*\}\.` scans to the line end from every `{`   |
| `{a`  | 0.6 → 2.3 ms | 5.0 → 75.2 ms   | the same                                                      |
| `{}.` | 1.0 → 1.6 ms | 1.5 → 20.4 ms   | the same                                                      |
| `1e`  | 2.3 → 4.0 ms | 6.8 → 97.8 ms   | `dot-notation-on-name` rescans one long name from every start |
| `a1`  | 1.2 → 3.8 ms | 12.4 → 213.7 ms | the same                                                      |
| `a¯`  | 0.9 → 0.6 ms | 845 ms at 4k    | the same                                                      |

**Quadratic in both (Prism's own rematch cascade)**: a `"` and a `'` alternating. The strings
`"'"` are found first; then the character `'"'` at the `'` between two of them swallows the next
string, and the rematch moves every string after it by two characters, a cascade over the rest
of the text. The next character literal starts another one, so the number of cascades grows
with the text and each runs to its end. Every one of them changes the tokens (strings and
characters alternate differently from what a single pass would give), so ours replays them.
Ours stays a cascade loop (no recursion), and is faster than Prism, which grows faster than
quadratic here:

| Unit    | Ours 4k → 16k                                                  | Prism                           |
| ------- | -------------------------------------------------------------- | ------------------------------- |
| `"'`    | 98 → 1,743 ms (17.8x)                                          | 338 ms at 4k, 2,792 ms at 8k    |
| `'"`    | 98 → 1,643 ms (16.7x)                                          | 320 ms at 4k                    |
| `'"'""` | 101 → 1,805 ms (17.8x)                                         | 164 → 7,754 ms (47.4x)          |
| `x'"'`  | 71 → 1,333 ms (18.7x)                                          | 236 → 11,632 ms (49.4x)         |
| `'"'`   | 14.0x for 4x the text, 4,274 ms for the larger (growth search) | 25.7x, 19,807 ms for the larger |

These are not `growth()` cases (ours is quadratic). Making them linear needs a single-pass stage
that computes where the cascades leave strings and characters.

Other mixes probed by hand at 4k and 16k (string, character and comment openers, unclosed ones
followed by others: `"#\n`, `#"\n`, `"""'`, `'''"`, `"a""`, `'𝕩`, `""""'#`, `'"#\n"`, `"'#\n`,
`#'\n"`, `'a"`, `"'a`) are linear in both.

## Speed

From `check-language` (237 real files, 29,141 characters): warm ours 3.3 ms, Prism 3.5 ms (ratio
0.94); cold 22.4 ms against 12.5 ms (an earlier run, on a busier machine: warm 5.9 against 6.1).

## Corpus

No `.bqn` files on this machine (`/nix/store`, `/usr/share`, `~`), and none listed in
`test/corpus/github.json`, so there is no `test/corpus/bqn.txt`: the real files are
RosettaCode's BQN solutions (461, of which `corpus()` takes up to 300) and Prism's fixtures.
