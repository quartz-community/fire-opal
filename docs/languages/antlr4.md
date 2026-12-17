# antlr4

`src/languages/antlr4.ts`: prism-antlr4.js as Obsidian loads it (`antlr4`, alias `g4`). No other
component modifies it, it requires none, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts antlr4 3`) is prismjs 1.30.0's file. `string`, `character-class` and
`action` are greedy; only `command` has a flag (`i`); no pattern has `m` or `u`. No inside grammar
is another language (an action's `content` is plain text: Prism doesn't know the target
language). No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)` (not greedy, no `m`): an unclosed `/*` runs to the
  end of the fragment (`$` is the end of the text without `m`). Not being greedy, a comment
  opener inside a string or character class stays a comment opener only where Prism's
  fragments make it one (a string is tokenized after the comment, so `'//'` is a comment from
  `//` on and `'` stays text).
- `string` `'(?:\\.|[^\\'\r\n])*'` and `character-class` `\[(?:\\.|[^\\\]\r\n])*\]`: only CR
  and LF end them, so U+2028 and U+2029 are allowed inside, but not after a backslash (`.`
  excludes them): `'\` + U+2028 + `'` is no string. No backtracking applies (the loop's items
  never start on the closer). Both scans are memoized (`antlr4-string`, `antlr4-class`).
- `character-class` inside:
  - `range` `([^[]|(?:^|[^\\])(?:\\\\)*\\\[)-(?!\])` (alias `punctuation`): a `-` not before
    `]`, after any character but `[` (a line break or backslash included: `[\\-]`), or after a
    `[` escaped by an odd run of backslashes (`[\[-a]`, `[\\\[-a]`, not `[\\[-a]`). The run
    must start at the fragment's start (`^`) or after a non-backslash inside the fragment: after
    a first range, the rest of the class is a new fragment, so `[a-\[-b]` has two ranges.
  - `escape`: `\u` needs four hex digits or `{hex+}` (`\u12` is no escape, and since `u` is
    excluded from the last alternative the backslash isn't one either); `\p{…}`/`\P{…}` take
    `[=\w-]+` (`\pL` is nothing); any other character but CR and LF (U+2028 too).
- `action` `\{(?:[^{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*\}`: balanced braces at most
  four deep, outer pair included (`{{{{}}}}` is one action, `{{{{{}}}}}` is not: the inner
  `{{{{}}}}` is). A brace too deep or a missing close fails the whole start; no backtracking can
  rescue it. Strings and comments inside an action don't count (`{ '}' }` ends at the quoted
  `}`). Its `content` `(\{)[\s\S]+(?=\})` runs from the first `{` to the last `}` (`{}` has
  none). Results from a `{` are memoized by position (`antlr4-action`).
- `command` `(->\s*(?!\s))(?:\s*(?:,\s*)?\b[a-z]\w*(?:\s*\([^()\r\n]*\))?)+(?=\s*;)` (i flag,
  ASCII-only folding): the token starts after `->` and all its whitespace (U+00A0 too); items
  may start with a comma (`-> ,skip;`), follow a `)` directly (`-> a(b)c;`) or a space
  (`-> a b;`); parentheses hold no parentheses or CR/LF (U+2028 is fine); the `;` lookahead
  can only hold after the last item, so every path is unique. Its `function`
  `\b\w+(?=\s*(?:[,(]|$))` has no `m`: `$` is the end of the remaining fragment, so after a
  `function` match the last word of the command is one too (`-> skip` in `-> skip;`).
- `annotation` `@\w+(?:::\w+)*` (`@a:::b` is `@a`), `label` `#[ \t]*\w+` (only space and tab
  between, not U+00A0 or a line break).
- `definition` `\b[a-z]\w*(?=\s*:)` then `\b[A-Z]\w*(?=\s*:)` (case-sensitive, any whitespace
  before the `:`, also `::`); `constant` `\b[A-Z][A-Z_]*\b` only on whole words of capitals and
  underscores (`A1`, `Ab` are not).

## Planted bugs

Each bug was planted alone in a copy of `antlr4.ts`, the suite (`test/parity/antlr4.test.ts`)
run, and the file restored from the copy (`cp`, checked with `cmp`):

| Bug                                                                                       | Caught by                                                    |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| action content ends at the first `}` instead of the last (`[\s\S]+` backtracking)         | `content[0]`, random tokens (all kinds), real files          |
| range: no `^` alternative for a backslash run at the fragment's start (lookbehind edge)   | `range[0]`, random tokens (all kinds)                        |
| string/class: a backslash escapes U+2028/U+2029 (`.` read as `[^\r\n]`; line terminators) | `string[0]`, `character-class[0]`, random tokens (all kinds) |
| command: item names lower case only (`i` flag dropped; case folding)                      | `command[0]` (after adding `-> More;` pieces), random tokens |

The fourth was first caught by the token comparisons only; pieces with capitalized commands
(`-> More;`, `-> PopMode, Skip;`, `->\tX(y) Z;`) now catch it in `command[0]` too. Every bug was
caught.

## Growth

Rematch cascades probed by hand (each unit repeated on one line; best of three, ms, built
package):

| Unit     | Prism 4k | Prism 16k | ours 16k | ours 64k | ours 256k | ours 1M |
| -------- | -------- | --------- | -------- | -------- | --------- | ------- |
| `['`     | 8.8      | 145.8     | 9.3      | 31.4     | 152.9     | 684.5   |
| `'[`     | 10.5     | 142.2     | 5.7      | 29.9     | 142.9     | 752.3   |
| `{[`     | 7.5      | 147.1     | 6.3      | 22.9     | 107.5     | 545.3   |
| `[{`     | 8.5      | 151.5     | 4.3      | 22.5     | 114.1     | 539.1   |
| `[{'`    | 6.2      | 89.3      | 20.8     | 29.5     | 146.4     | 557.4   |
| `[\\`    | 5.9      | 71.3      | 6.1      | 14.3     | 89.2      | 383.5   |
| `[\]`    | 3.9      | 68.2      |          |          |           |         |
| `'//' `  | 2.9      | 10.9      | 9.9      | 8.6      | 55.3      | 215.4   |
| `{[}]`   | 2.6      | 28.9      | 7.3      | 35.8     | 177.3     | 895.5   |
| `{ x }[` | 5.2      | 43.5      | 4.5      | 24.0     | 119.0     | 510.0   |

Prism is quadratic on these (an unclosed `[` or `{` makes each greedy search scan to the end of
the line or text, and a string swallowing a comment opener rematches the comment); ours is
linear (string, class and action scans memoized, openers looked up): these are the `growth` cases
in `test/parity/antlr4.test.ts`. Unclosed strings, actions, commands and the like (`'a`, `{{a}`,
`-> a(`, `/*/{`, `{ x }'`, `'{ x }`, `[ x ]{`) are linear in both (ours at 1M: 96-432 ms).

`scripts/growth.ts antlr4` (in `check-language`) reports four inputs where ours is quadratic
as well; each is Prism's own rematch cascade, and ours follows Prism's algorithm step for step:

| Unit          | Prism 4k | Prism 16k | Prism 64k | ours 4k | ours 16k | ours 64k |
| ------------- | -------- | --------- | --------- | ------- | -------- | -------- |
| `{ ' }`       | 145.1    | 1565.3    | 33239.2   | 75.8    | 1325.9   | 30511.4  |
| `['\]_A[a--]` | 15.1     | 256.9     | 4941.9    | 17.3    | 376.7    | 5707.9   |
| `{ '}' }'\`   |          | 499 (16k) |           |         | 673      |          |
| `\[{ ' }`     |          | 29642     |           |         | 392      |          |
| `{ ' } [`     | 539.7    | 32315.9   |           | 23.3    | 371.4    |          |

(The last three rows: the growth search's and a hand probe's numbers; Prism is cubic-like on
`\[{ ' }` and `{ ' } [`, ours quadratic.) In `{ ' }` repeated, the strings pair each unit's
quote with the next unit's (`' }{ '`). Each action `{ ' }` then overlaps a string, swallows it,
and the rematch pairs the quotes of the whole rest of the text the other way, and the next
action does it again: n actions, each re-tokenizing O(n) strings. Counting matcher calls
confirms it: from 4k to 16k characters `string` is called 160,002 then 2,560,002 times (16x)
while the distance each call scans stays the same (about 4 characters); the work is the
cascade's number of steps, not our scans. The token stream itself changes at every step, so
making this linear would need a separate single-pass stage that computes the cascade's result
(like the JSON `/*/*"a` case in AGENTS.md). Not done; the same holds for the character-class
and string re-pairing in `['\]_A[a--]`. None of these is a `growth` case.

The final growth search (other random combinations) reported the same cascade inside other
units: `[\[-a]\p{ ' }`, `{ ' }-> a(`, `##  \t x{ ' }`, `\u{ ' }parser`,
`{ ' }@parser::header::x` (ours 9.9-19.7x, Prism 16.5-19.8x, between 4k and 16k), all
containing `{ ' }`. It also reported `[-]{ // }\n}{a}` (ours 8.3x at 6 ms): timer noise;
measured again: 7.4, 4.5, 19.2, 107.9, 405.3 ms at 4k, 16k, 64k, 256k, 1M (linear; Prism 4.7,
7.1, 96.4 ms up to 64k).

## Speed

`scripts/check-language.ts antlr4` (160 files, 2,571,701 characters), final run:
`{"coldMs":{"ours":206.8,"prism":151.3},"warmMs":{"ours":112.1,"prism":74},"warmRatio":1.51}`
(an earlier run 1.38: within 2x warm; the ratio moves with the machine's load).

## For a reviewer

- Real code: RosettaCode has no ANTLR and this machine has no `.g4` files, so the corpus is the
  150 GitHub files in `github.json` (`antlr/grammars-v4` and others: SQL dialects, C, JavaScript,
  …) plus Prism's fixtures. `test/corpus/antlr4.txt` only says so.
- The quadratic cascades above (`{ ' }` and relatives) are recorded, not fixed: ours is about as
  fast as Prism on them, and much faster where Prism is worse than quadratic.
