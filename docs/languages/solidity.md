# Solidity

`src/languages/solidity.ts`, from `prism-solidity.js` as Obsidian loads it: clike extended, no
other component changes it, no hook, no inside grammars (Solidity's `class-name` replaces
clike's, so clike's inner punctuation is gone). Alias `sol`. Token types in Obsidian's order
(`scripts/dump-grammar.ts solidity 3`): clike's two comments (greedy) and string (greedy),
`class-name`, `builtin`, `keyword`, clike's `boolean` and `function`, `version` (alias
`number`), clike's `number`, `operator`, clike's `punctuation`.

The comments, string, boolean, function, number and punctuation regexes are clike's exactly,
so they are clike's matchers (`clikeMatchers`); no shared file changed apart from `registry.ts`
(generated).

## Prism quirks reproduced

- **`class-name`** (`(\b(?:contract|enum|interface|library|new|struct|using)\s+)(?!\d)[\w$]+`,
  lookbehind, not greedy): the name after the keyword and every `\s` (U+00A0, U+2028, … too).
  No keyword is a prefix of another, so one keyword at most matches at a word start; the keyword
  needs a `\b` only before it (`xcontract A` has none, `$new A` has one: `$` isn't `\w`), and
  after it the `\s+` (`contracts A` is nothing). The name is `[\w$]` but not a digit at its
  start (`contract 1x` is nothing; `contract $a` and `Token$1` are names). The keyword itself
  is left to `keyword`, which sees it in the fragment before the name.
- **`builtin`**: a whole word out of `address bool byte string`, `int`/`uint` with an optional
  multiple of 8 up to 256, `bytes` with an optional 1 to 32. Whatever alternative the regex
  takes, the closing `\b` can only be at the end of the word run, so the word decides
  (`bytes0`, `bytes33`, `uint08`, `int7`, `uint264` are nothing; `byte` before `bytes` fails at
  the `\b` and `bytes` is tried next).
- **`keyword`**: whole words; `_` is one (`_ ;` in a modifier). `returns?` gives `return` and
  `returns`.
- **`version`** (`([<>]=?|\^)\d+\.\d+\.\d+\b`, lookbehind): `<`, `>`, `<=`, `>=` or `^` before
  three dot-separated digit runs, and no word character after the last (`^1.2.3a` is nothing,
  `^1.2.3.4` is `1.2.3`, `^0.8.0é` is a version: `é` isn't `\w`). The `=` is always taken when
  present (given back, a `=` would stand where a digit must), and only after `<` or `>`:
  `^=1.2.3` is no version (it starts with the operator `^=`). `>>1.2.3` is a version
  after the second `>`.
- **`operator`**: the alternatives in order: `=>`, `->`, `:=`, `=:`, `**`, `++`, `--`, `||`,
  `&&`, `<<=?`, `>>=?`, then a single `- + * / % ^ & | < > ! =` with an optional `=`, then `~`
  `?`. So `**=` is `**` then `=`, `===` is `==` then `=`, `-->` is `--` then `>`, `=>=` is `=>`
  then `=`, and `:` alone is punctuation.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                    | Caught by                                           |
| ---------------------------------------------------------------------- | --------------------------------------------------- |
| `<<=` and `>>=` taken as `<<`, `>>` (alternative order / backtracking) | `operator[0]`, random input (all kinds), `sol`      |
| `^=` accepted as a version's lookbehind like `<=` (lookbehind edge)    | `version[0]` (after adding `^=1.2.3`), random input |
| clike's line comment after `:` (`[^\\:]` lookbehind, escape rule)      | `comment[1]`, random input (all kinds)              |
| `class-name`'s `\s+` ASCII only (line-terminator / whitespace rule)    | `class-name[0]`, random input (all kinds)           |
| `$` dropped from the name class `[\w$]`                                | `class-name[0]`, random input (all kinds)           |
| version's closing `\b` checked as "no digit" instead of "no word char" | `version[0]`, random input (all kinds)              |
| `bytes33` accepted                                                     | `builtin[0]`, random input (all kinds)              |
| `returns` dropped from the keywords (only `return`)                    | `keyword[0]`, random input (all kinds)              |

The `^=` plant first survived the per-matcher test (only token tests caught it); the pieces
`^=1.2.3`, `>=1.2.3` and `^=` were added for it.

## Growth

`check-language`'s growth search: 0 of 672 inputs grow faster than 8x. Repeat units probed by
hand (min of 2, ms, CPU time, same process; Prism is the oracle's prismjs):

Prism quadratic, ours linear (clike's matchers: memoized string bodies, `nextBlockClose`), in
`test/parity/solidity.test.ts` as `growth` cases:

| Unit         | Ours 4k / 16k | Prism 4k / 16k |
| ------------ | ------------- | -------------- |
| `"\`         | 5.9 / 4.1     | 16.5 / 171.2   |
| `'\`         | 1.2 / 5.0     | 11.1 / 158.8   |
| `'\"`        | 3.3 / 2.9     | 14.9 / 68.4    |
| `"/*`        | 5.1 / 6.6     | 8.2 / 39.1     |
| `'/*`        | 0.5 / 1.6     | 2.8 / 38.4     |
| `"//"` LF    | 8.2 / 4.4     | 6.2 / 23.6     |
| `'//'` LF    | 1.2 / 2.3     | 5.2 / 25.0     |
| `//"` LF `"` | 1.2 / 2.3     | 2.6 / 26.9     |
| `'/*"*/'`    | 0.3 / 1.1     | 0.8 / 10.6     |
| `/*"*/"`     | 0.5 / 2.3     | 1.1 / 16.9     |

At 64k / 256k `"\` is 15.9 / 87.0 ms here, Prism 2,554 / 43,325 ms.

**Prism's own rematch cascades** (clike's families, as in Go and C: a block comment that ends
inside the next string or comment, swallowed, and the rest matched again): quadratic in both,
ours 1.1x to 1.3x Prism's time. The engine runs Prism's algorithm step for step; the tokens are
checked in `solidity.test.ts` (no timing test):

| Unit       | Ours 4k / 16k / 64k  | Prism 4k / 16k / 64k |
| ---------- | -------------------- | -------------------- |
| `"/*/"`    | 35.6 / 482.8         | 56.3 / 420.3         |
| `'/*/'`    | 46.8 / 453.3         | 40.6 / 404.7         |
| `*/*"`     | 21.8 / 233.0 / 4,232 | 20.6 / 189.0 / 3,815 |
| `*/'*/`    | 9.6 / 166.7          | 8.7 / 139.3          |
| `"*/*`     | 15.2 / 248.1         | 13.2 / 210.0         |
| `/*"*`     | 14.7 / 315.3         | 13.6 / 248.4         |
| `/*/*"`    | 8.8 / 178.9          | 8.9 / 163.8          |
| `'//*/` LF | 20.2 / 316.2 / 5,864 | 15.0 / 246.5 / 4,637 |

Solidity's own patterns are linear: `contract `, `new` TAB, `<=1.2.3`, `^1.2.`,
`uint256 x = 1;` LF repeated stay linear to 256k (13.8 to 67 ms there, Prism 12 to 77 ms).

## Speed

`check-language` (159 files, 1,056,541 characters):
`{"coldMs":{"ours":77.9,"prism":38.5},"warmMs":{"ours":43,"prism":26.6},"warmRatio":1.62}` (an earlier run: 45.8 / 27.7 warm, 1.65)

## For a reviewer

- The corpus is the 146 GitHub files in `test/corpus/github.json`, Prism's fixtures and 5
  local files (nvim-treesitter test files, 3 of them versions of the same file). RosettaCode has
  no Solidity. Real code is adequate but not varied beyond those repositories.
- `builtin` checks a word with `BUILTINS.has(text.slice(…))` (only words of up to 7 characters
  that start with `a b i s u`); `keyword` is `words()`.
- Warm speed is 1.62x to 1.65x Prism's, within the 2x target; most of the time is the per-character
  scans of the non-greedy word patterns, as in other clike languages.
