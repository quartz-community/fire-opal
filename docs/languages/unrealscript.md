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

A reviewer's plants (metadata value not stopping at CR, function spaces limited to space/tab,
`&=`/`|=`/`^=` as one operator, metadata property lookahead without spaces, a lone backtick as a
macro, `dependson` or `forcescriptorder` dropped, category without `\b`, metadata pair spaces
ASCII only, class-name as letters only, `Cross` dropped, block-comment close searched from `q+1`)
were all caught. The two dropped keywords were caught only by the real files, as 29 keywords
were not pieces; every keyword is now a piece, and dropping `dependson`, `forcescriptorder` or
`perobjectlocalized` fails `keyword[0]` and the random inputs too.

Survived, and equivalent:

- `state()` taken whether or not a space follows it: without the space, the regex gives `()`
  back and then `\s+` fails on `(`, so both give no match.
- metadata: stopping the `|` loop at a failed pair and then checking for `>`: the character there
  is `|`, so both fail.

## Growth

The growth search (`scripts/growth.ts`) found nothing above 8x with the first pieces. With the
metadata-with-a-quote pieces added (below), it flags the cascades of the next section (every
flagged unit holds `x<a="`, `x<a='` or `a<b="`; Prism is 8x to 29x on the same), plus units
at 5 to 13 ms that are noise: `+[é(`, `Foox<a=b|c=d>` and `falsex<a=b|c=d>` measure 4x to 7x
per 4x of text from 64k to 1M characters (507, 394 and 333 ms at 1M). Rematch cascades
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
for `"\`, `"/*`, `x<a=b>/*`, `var(/*` and `/*a<b=c>`.

### Prism's rematch cascades (quadratic in both)

A reviewer found inputs where ours is quadratic, as Prism is: metadata (or a category) whose value
holds a quote. The growth search had missed them because no piece put a quote in a metadata value
(pieces now do, and the search flags them). Times (CPU ms, tokens equal), 16k then 64k characters:

| Unit repeated     | ours 16k → 64k | Prism 16k → 64k |
| ----------------- | -------------- | --------------- |
| `x<a="b>`         | 424 → 6,188    | 732 → 7,106     |
| `x<a='b>`         | 523 → 7,667    | 800 → 9,124     |
| `x<a="/*'>`       | 459 → 6,327    | 333 → 6,181     |
| `var(x<a='b>)`    | 275 → 3,681    | 604 → 3,527     |
| `var(x<a='b>)"`   | 91 → 1,100     | 358 → 1,147     |
| `a<b="c\|d=e>'/*` | 73 → 1,159     | 71 → 1,271      |

The reviewer's longer runs (dist): `x<a="b>` 128k ours 22.3 s, Prism 36.8 s; `x<a="/*'>` 128k
ours 18.7 s, Prism 32.2 s.

Mechanism (`x<a="b>`): the string pass pairs the quotes, `"b>x<a="` from each odd quote to the
next. The greedy metadata `<a="b>` starts in plain text and ends inside the first string, so it
swallows it, and the string's rest `x<a="` is plain again. The rematch (comment and string before
metadata) finds a string from that quote to the next one, which ends inside the following string
and swallows it, and so on: the rematch's reach keeps growing to the end of the text, and the
strings are now paired the other way. The next metadata that starts outside a string does the same
again, so a sweep of the rest of the text follows every few units. The other units are
the same cascade with two quote kinds (strings of one kind swallowing strings of the other) or a
category in place of the metadata; `/*` there is never closed and plays no part.

The engine runs Prism's algorithm step for step, so it reproduces each cascade's node changes
(the token list really is rewritten Θ(n) times); ours is about as fast as Prism (0.8x to 1.05x at
64k). A fix would need a single-pass stage that reproduces the cascades' result, the same
situation as clike's cascades and the SQL and JSON cases in AGENTS.md. `CASCADES` in
`unrealscript.test.ts` checks that the tokens are Prism's at 1, 2, 5 and 300 repetitions; it has
no timing test.

## Speed

From `scripts/check-language.ts unrealscript` (151 files, 816k characters):
`warmMs {"ours":29.2,"prism":23.6}`, ratio 1.24 (cold 74.5 vs 45.2 ms; an earlier run: 1.39; with the
added pieces: 29.7 vs 25.3 ms, 1.17, and on a busier machine 42.4 vs 30.2 ms, 1.40).

## For a reviewer

- Real code: no RosettaCode language and no local `.uc` files on this machine
  (`test/corpus/unrealscript.txt` lists none); the corpus is 141 GitHub files (two repositories,
  `Joshhhuaaa/EnhancedSC` and `Slipyx/UT99`) and Prism's fixtures.
- `metadata` and `category` search `<` and `(` with `nextOccurrence` (both are greedy); the
  non-greedy `function` and `macro` use `indexOf` on their fragment.
