# dot

`src/languages/dot.ts`: prism-dot.js as Obsidian loads it (`dot`, alias `gv`). No other component
modifies it, and it has no hook. The effective grammar (`scripts/dump-grammar.ts dot 3`) is
prismjs 1.30.0's file. Its optional dependency, markup, is loaded before it in Obsidian's order,
so `IDInside`'s `inside: Prism.languages.markup` is markup's grammar: an HTML-like ID's text has
markup inside, and ours uses `markup` from `src/languages/markup.ts` (the suite stops at another
language, so markup is tested in its own suite). `comment`, `graph-name`, `attr-value`,
`attr-name` and `node` are greedy; only `graph-name` and `keyword` have the `i` flag, only
`comment` the `m` flag. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `<ID>` (in `graph-name`, `attr-value`, `attr-name`, `node`) is one of four alternatives whose
  first characters differ: an identifier `[a-zA-Z_\x80-￿][\w\x80-￿]*` (every code
  unit from U+0080 on, spaces such as U+00A0 and U+3000 included), a number
  `-?(?:\.\d+|\d+(?:\.\d*)?)` (`1.` takes its dot, `-` alone and `-.` are nothing, `1.2.3` is
  `1.2` then `.3`), a string `"[^"\\]*(?:\\[\s\S][^"\\]*)*"` (any character is escaped,
  line breaks included; a string may span lines; a backslash at the end leaves no match), and
  an HTML-like ID. Each takes the longest it can: a shorter one is followed by a character that
  no lookahead around an ID accepts, so backtracking never changes the result (`idEnd`).
- HTML-like ID `<(?:[^<>]|(?!<!--)<(?:[^<>"']|"[^"]*"|'[^']*')+>|<!--(?:[^-]|-(?!->))*-->)*>`:
  quotes matter only inside a nested tag (`<<a href="<">>` is one ID; `<a "<b>>` is too, the
  quote being plain text at the outer level); a nested tag needs at least one item (`<<>>` is no
  ID as a whole: the `<>` inside it is, after the first `<`); an unclosed quote in a nested tag ends the whole ID as a failure; an HTML comment ends at
  the first `-->` after its `<!--` (`<<!-->x-->>`: the `>` of `<!-->` is inside the comment). At
  each position at most one item applies and none starts with `>`, so the loop runs as far as
  it can and needs a `>` there. Memoized on the loop's positions (`dot-html`), strings too
  (`dot-string`).
- `graph-name` `(\b(?:digraph|graph|subgraph)[ \t\r\n]+)<ID>` (i flag, alias `class-name`): the
  keyword in any ASCII case, and only ASCII blanks after it (`graph` and U+00A0 then `x` has no
  graph name, and `x` is no node either: U+00A0 is an identifier character; `graphé x` has no graph
  name); no `\b` after the keyword is needed because a blank must follow.
- `attr-name` `([\[;, \t\r\n])<ID>(?=[ \t\r\n]*=)`: only after `[`, `;`, `,` or an ASCII blank
  (not after `{`, nor at the start of the text), with only ASCII blanks before the `=`.
- `keyword` `\b(?:digraph|edge|graph|node|strict|subgraph)\b` (i flag): whole words in any ASCII
  case.
- `compass-point` `(:[ \t\r\n]*)(?:[ewc_]|[ns][ew]?)(?![\w\x80-￿])` (alias `builtin`): `a:ne`,
  `a:_`, `: n`; not `a:nex`, `a:n1`, `a:né` (any character from U+0080 on is an identifier
  character).
- `node` `(^|[^-.\w\x80-￿\\])<ID>`: no `m` flag, so `^` is the start of the text only; an ID
  right after `-`, `.`, `\` or an identifier character isn't one (`a\b`: only `a`; `x.y`: only
  `x`); after a quote it is (`"abc` unclosed: `abc` is a node).
- `comment` `\/\/.*|\/\*[\s\S]*?\*\/|^#.*` (m flag): `#` only at the start of a line (after LF,
  CR, U+2028 or U+2029); a `/*` needs its `*/`, and once one has none, no later one has.
- The inside pattern `(^<)[\s\S]+(?=>$)` (aliases `language-markup`, `language-html`,
  `language-xml`): the text between an HTML-like ID's first and last character; `<>` has none.
- A greedy ID swallows the comments that start inside it (`"//"`, `<a//>`, `"/* */"`), and the
  rematch tries `comment` again on the rest (see Growth).

## Planted bugs

Each bug was planted alone in a copy of `dot.ts`, the suite (`test/parity/dot.test.ts`) run, and
the file restored from the copy (`cp`):

| Bug                                                                                   | Caught by                                                               |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| number ID: `1.` backs off to `1` (`\.\d*` read as `\.\d+`; backtracking)              | `graph-name[0]`, `attr-value[0]`, `attr-name[0]`, `node[0]`, random     |
| node: lookbehind character taken before `from` (lookbehind edge)                      | `node[0]`, random tokens (all three kinds), real files                  |
| string ID: a backslash doesn't escape a line feed (escape rule)                       | random tokens (all three kinds)                                         |
| comment: `#` at a line start only after LF, not CR, U+2028, U+2029 (line terminators) | `comment[0]`, random tokens (all three kinds)                           |
| graph-name: keyword only all lower or all upper case (case folding)                   | `graph-name[0]`, random tokens (all three kinds)                        |
| HTML comment in an ID: `-->` searched from right after `<!` (`<!-->` closes)          | `node[0]`, random tokens (all three kinds)                              |
| compass-point: lookahead tests `\w` only (`a:né` matches)                             | `compass-point[0]`, random tokens (all three kinds)                     |
| compass-point: `ne` followed by a word character backs off to `n`                     | not caught: equivalent (the `e` after `n` fails the lookahead the same) |

Every non-equivalent one was caught.

## Growth

`scripts/growth.ts dot` (in `check-language`): the inputs it reports (`"\n# c"`, `"<<>>"`,
`"graph g"`, `"; a = b-1.25"`, `"/*/{"`, …, ours 8-13x between 4k and 16k at 5 to 9 ms) are
timer noise: measured again at 16k, 64k and 256k they grow 4-6x per 4x (`"<<>>"`: 3.8, 15.1,
86.6 ms; `"graph g"`: 5.0, 5.6, 47.3 ms; `"\n# c"`: 12.0, 8.8, 47.9 ms), as does Prism up to 64k. A second run (other random pairs) reported
`"\t<<td a='>'>x</td>>"`, `" <a> =a -- b\n"` and `"a:port:s"` (ours 8.5-13.5x at 6 to 16 ms):
at 16k, 64k, 256k and 1M ours takes 13.8, 48.8, 158.5, 787.9 ms; 5.1, 47.3, 156.6, 595.2 ms;
12.4, 25.9, 84.3, 382.1 ms (linear). Prism is quadratic on the first (26.9 ms at 16k, 292.6 ms
at 64k), which is a `growth` case too.
The final run reported `"\r名前"` (ours 8.1x at 7 ms): 5.8, 6.3, 23.8, 117.1, 517.4 ms at 4k,
16k, 64k, 256k, 1M (linear; Prism 3.4, 9.4, 24.1 ms up to 64k).

Rematch cascades probed by hand (each unit repeated on one line; best of three, ms, built
package):

| Unit          | Prism 16k | Prism 64k | ours 16k | ours 64k | ours 256k | ours 1M |
| ------------- | --------- | --------- | -------- | -------- | --------- | ------- |
| `"//" `       | 146.1     | 2782.6    | 4.8      | 20.4     | 115.4     | 563.4   |
| `"/*" */`     | 45.0      | 713.8     | 5.9      | 22.2     |           |         |
| `"/* */" `    | 127.5     | 2042.8    | 7.5      | 36.9     |           |         |
| ` <a//>`      | 124.5     | 1921.6    | 10.5     | 62.1     | 150.4     | 577.5   |
| `[<a//>=`     | 38.6      | 516.0     | 4.8      | 28.8     |           |         |
| ` <!--a`      | 156.7     | 2224.1    | 2.2      | 6.0      |           |         |
| `<!--"`       | 62.4      | 1064.2    | 0.9      | 4.1      | 23.9      | 150.2   |
| `"<!--`       | 73.4      | 1186.9    | 1.3      | 4.1      |           |         |
| ` a=<b "`     | 140.9     | 2384.8    | 10.8     | 67.1     | 124.6     | 453.6   |
| `<!--//-->" ` | 87.3      | 1423.8    | 6.2      | 32.0     |           |         |
| `a#"//" `     | 97.8      | 1352.0    | 10.3     | 33.5     |           |         |
| `=<//>`       | 22.4      | 244.1     | 7.4      | 40.9     | 149.5     | 668.1   |
| `graph "//"`  | 6.1       | 89.7      | 3.3      | 11.2     |           |         |

Prism is quadratic on all of them: a string or HTML-like ID swallows the comment that starts
inside it (to the end of the line), and the rematch runs `comment` over the rest of the line
again; an HTML comment opener without `-->` makes each HTML-like ID scan to the end. Ours is
linear (comment ends and `-->`/quote occurrences are looked up, ID scans memoized): these are
the `growth` cases in `test/parity/dot.test.ts`. Unclosed strings and HTML-like IDs (`"a`, `<a`,
`"a\\`, `<<a "`, `<x "<x `, `[a "=`, `<a"<b">`) are linear in both (ours at 1M characters:
200-720 ms). No input was found where ours is superlinear, so nothing needed fixing beyond the
memoized scans written from the start.

## Speed

`scripts/check-language.ts dot` (221 files, 1,750,434 characters), final run:
`{"coldMs":{"ours":322.7,"prism":234.5},"warmMs":{"ours":206.3,"prism":134.5},"warmRatio":1.53}`
(earlier runs 1.29 and 1.37: within 2x warm; the ratio moves with the machine's load).

## For a reviewer

- RosettaCode has no DOT; the corpus is 150 files from GitHub (`github.json`), 64 local files
  (graphviz's own example graphs, wayland's and harfbuzz's docs, nvim-treesitter's indent test)
  and Prism's fixtures.
- `compass-point` isn't greedy and comes before `node`, so in `a:n` the `n` is a compass point,
  but in `a: "n"` or `a:port` the port is a `node`; this is Prism's order, reproduced as is.
