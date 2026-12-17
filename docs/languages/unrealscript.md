# unrealscript

`src/languages/unrealscript.ts`: prism-unrealscript.js as Obsidian loads it (also `uscript`,
`uc`). No other component modifies it and it has no hook; the effective grammar
(`scripts/dump-grammar.ts unrealscript 3`) is prismjs 1.30.0's file. It requires no other
language. Its `string` and `number` regexes are clike's, character for character, so clike's
matchers (`clikeMatchers.string`, `clikeMatchers.number`) are reused; no shared file changed apart
from `registry.ts` (generated).

`string`, `category` and `metadata` are greedy; `comment` comes first and is not.

## Prism quirks reproduced

- `comment` `\/\/.*|\/\*[\s\S]*?\*\/`: an unclosed `/*` is no comment, and the search goes on
  at the next `/` (`/* a // b` has the line comment `// b`). Not greedy, so a later greedy
  string swallows a comment that starts inside it.
- `category` `(\b(?:(?:autoexpand|hide|show)categories|var)\s*\()[^()]+(?=\))` (greedy): only
  the text between the parentheses is the token (alias `property`), and only when it holds no
  parenthesis and isn't empty (`var()` and `var(a(b)` are nothing). The spaces before `(` may be
  line breaks, the body may span lines. No `\b` after the word, but `\s*\(` must follow it, so
  `variable(` is nothing; `\b` before it (`myvar(A)` is nothing). `collapsecategories(…)` is not
  a category. Each `(` has at most one candidate word (the one ending where the spaces before it
  start), so `(`s in order give matches in order; the word must start at `from` or later.
- `metadata` `(\w\s*)<\s*\w+\s*=[^<>|=\r\n]+(?:\|\s*\w+\s*=[^<>|=\r\n]+)*>` (greedy): the
  token starts at `<` and needs a word character (then only spaces) before it, at `from` or later.
  Nothing in it can backtrack usefully: after a value comes `|` (another pair, or no match at all:
  giving the group back leaves `|` where `>` is needed) or `>`. Values stop at CR/LF but take
  U+2028/U+2029; the spaces around names take every `\s`, line breaks included. `x<a=b=c>`,
  `x<a==b>`, `x<a=>`, `x<a=b|>` are nothing. Inside: `property` (a whole word before `\s*=`),
  `operator` `=`, `punctuation` `[<>|]`.
- `macro` `` `\w+ `` (alias `property`): a lone backtick is nothing.
- `class-name` `(\b(?:class|enum|extends|interface|state(?:\(\))?|struct|within)\s+)\w+`: no
  `\b` after the keyword is needed, but `\s+` is, so it doesn't matter. `state() S` names `S`;
  `state()S` is nothing (the optional `()` is given back, and then `(` is no space).
- `keyword`: case-sensitive; `class` is tried before `classgroup`, which wins when `class` fails
  its trailing `\b`.
- `function` `\b[a-z_]\w*(?=\s*\()` (`i`, no `u`: ASCII letters only): a whole word whose first
  character is a letter or `_` (`1a(` is nothing), with any spaces, line breaks too, before `(`.
- `number`: clike's (`1.` is a number, `.5` needs no word character before it, `0xg` falls back
  to `0`).
- `operator`: `>>`, `<<`, `--`, `++`, `**` before the one-character operators with optional `=`
  (`[-+*/~!=<>$@]=?`), `&&?`, `||?`, `^^?`, `[?:%]`, and the words `ClockwiseFrom`, `Cross`,
  `Dot` (case-sensitive, whole words: `Dots`, `aDot` are nothing). `&=` is `&` then `=`.

## Planted bugs

Each planted alone, the parity suite run (`npx vitest run test/parity/unrealscript.test.ts`),
restored from a copy:

| Bug                                                                  | Caught by                                 |
| -------------------------------------------------------------------- | ----------------------------------------- |
| comment: an unclosed `/*` ends the search (no retry at the next `/`) | `comment[0]`, random input                |
| category: lookbehind word allowed to start before `from`             | `category[0]`, random input               |
| category: empty body accepted (`var()`)                              | `category[0]`, random input, real files   |
| metadata: value stops at U+2028 (line-terminator rule)               | `metadata[0]`, random input, other spaces |
| metadata: lookbehind word character allowed before `from`            | `metadata[0]`, long random input          |
| function: name start without uppercase letters (case folding)        | `function[0]`, random input, real files   |
| string (clike's body): `\` + CR LF not taken as one escape           | `string[0]`, random input                 |
| operator: `Dot`/`Cross` without the trailing `\b`                    | `operator[0]`, random input               |
| class-name: `\s+` after the keyword not required                     | `class-name[0]`, random input, real files |

Survived, and equivalent:

- `state()` taken whether or not a space follows it: without the space, the regex gives `()`
  back and then `\s+` fails on `(`, so both give no match.
- metadata: stopping the `|` loop at a failed pair and then checking for `>`: the character there
  is `|`, so both fail.

## Growth

The growth search (`scripts/growth.ts`, 664 inputs) finds nothing above 8x. Rematch cascades
probed by hand (4k/16k characters, then 64k/256k; ours, then Prism):

| Unit repeated | ours 64k → 256k    | Prism 64k → 256k       |
| ------------- | ------------------ | ---------------------- |
| `"\`          | 20 → 90 ms (4.5x)  | 2.6 s → 43 s (16.4x)   |
| `"/*`         | 9 → 35 ms (3.8x)   | 339 ms → 4.7 s (14.0x) |
| `x<a=b>/*`    | 12 → 59 ms (4.7x)  | 111 ms → 1.7 s (15.1x) |
| `var(/*`      | 6 → 51 ms\* (8.1x) | 161 ms → 2.8 s (17.4x) |
| `"'"/*`       | 13 → 47 ms (3.5x)  | 177 ms → 2.6 s (14.7x) |
| `var(a"/*`    | 4 → 25 ms\* (6.6x) | 111 ms → 1.8 s (16.1x) |

\* noise at that size: rerun at 256k → 1M characters, `var(/*` gives 56 → 264 ms (4.7x) and
`var(a"/*` 30 → 141 ms (4.7x).

Prism is quadratic on these within a single regex search, not by rematching: its comment
regex tries every unclosed `/*` and scans to the end of the text for a `*/` each time, and its
string regex tries every `"` of `"\"\"\…` and scans to the end of the line each time. Ours is
linear: block-comment closes are found by lookup and clike's string body scan is memoized.
`unrealscript.test.ts` has growth tests
for `"\`, `"/*`, `x<a=b>/*`, `var(/*` and `/*a<b=c>`. Nothing needed fixing: the first version
was linear on every input tried.

## Speed

From `scripts/check-language.ts unrealscript` (151 files, 816k characters):
`warmMs {"ours":29.2,"prism":23.6}`, ratio 1.24 (cold 74.5 vs 45.2 ms; an earlier run: 1.39).

## For a reviewer

- Real code: no RosettaCode language and no local `.uc` files on this machine
  (`test/corpus/unrealscript.txt` lists none); the corpus is 141 GitHub files (two repositories,
  `Joshhhuaaa/EnhancedSC` and `Slipyx/UT99`) and Prism's fixtures.
- `metadata` and `category` search `<` and `(` with `nextOccurrence` (both are greedy); the
  non-greedy `function` and `macro` use `indexOf` on their fragment.
