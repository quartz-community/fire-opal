# flow

`src/languages/flow.ts`: prism-flow.js as Obsidian loads it (Prism's id `flow`, no aliases). It
extends JavaScript as JavaScript is when it loads: Obsidian loads it before js-extras, jsdoc and
js-templates, so the effective grammar (`scripts/dump-grammar.ts flow 3`) has JavaScript's base
patterns only: no `doc-comment`, `method`, `imports`, `exports`, `known-class-name`, `dom`,
`console`, `spread`, `arrow`, `property-access`, `maybe-class-name`, no tagged templates and no
`maybe-class-name` inside `function`. On top of that, prism-flow.js:

- inserts `type` (one pattern in an array, aliased `class-name`) before `keyword`;
- replaces `function-variable`'s pattern with its own (below);
- deletes `parameter`;
- inserts `flow-punctuation` (`\{\||\|\}`, aliased `punctuation`) before `operator`;
- turns `keyword` into an array and puts two patterns first: `(^|[^$]\b)(?:Class|declare|opaque|type)\b(?!\$)`
  and `(^|[^$]\B)\$(?:Diff|Enum|Exact|Keys|ObjMap|PropertyType|Record|Shape|Subtype|Supertype|await)\b(?!\$)`,
  both with lookbehind, before JavaScript's `catch` after `}` and its keyword list.

It has no hook (the js-templates hook checks `env.language`, which is `flow`).

Reused from JavaScript (`jsMatchers`, no change to javascript.ts): both comment patterns,
hashbang, template-string and its inside matchers, string-property, string, both class-name
patterns, regex and its inside, constant, `catch` after `}`, keyword, function, number,
literal-property, operator. Every grammar object is Flow's own: Prism's `extend` deep-clones
JavaScript, so the interpolation's `rest` is Flow itself (the clone's self-reference), and the
suite compares each inner pattern with Flow's copy.

## Single-pass stage: not used

JavaScript and TypeScript run their first six token types through `src/fast/javascript.ts`
(`hybrid`). Flow's first token types are different: it has no `doc-comment`, so its stage would
be five types (comment, hashbang, template-string, string-property, string), and the stage's
grammar descriptor (`Stage1Grammar`, `STAGE1_TYPES = 6`, `docInside`) assumes a doc comment.
Using it would mean changing the shared fast stage; Flow runs on the engine instead. It is
linear on everything the stage exists for (see Growth) and within 2x of Prism on real files.
JavaScript's suite is untouched (no shared file changed).

## Prism quirks reproduced

- `function-variable` is case-insensitive (`i`): `[_$a-z…]` takes upper case too (no change,
  JavaScript's takes both anyway), and `function\b` matches `FUNCTION`, `Function` (ASCII folding
  only: no `u` flag, so no `ſ` or Kelvin sign). Its value is `function\b`, `\([^()]*\)` with an
  optional `\s*:\s*\w+` return type, or a name, then `\s*=>`. No nested parentheses, no `async`,
  only `=` (not `:`). A start can be inside a name (no `\b`): the leftmost one is the first
  character of the run that can start a name (`1a = function` gives `a`); a run that fails is
  skipped whole.
- `(?:\s*:\s*\w+)?` can't help a failing arrow by giving back: `g = (x): =>` and `g = (x):=>`
  have no function variable (without the group, `:` stands where `=>` must be).
- Keywords' lookbehind `(^|[^$]\b)` and `(^|[^$]\B)`: both need the character before to be
  neither `$` nor a word character (or the start of the fragment), at `from` or later; after the
  word, `\b(?!\$)`: `type$`, `$type`, `$$Keys`, `a$Keys`, `$Keys$`, `$Diffs` are no keywords.
- `type` comes before `keyword`, so `null` and `void` are `class-name`-aliased types, never
  keywords; `Function`, `String`, … are types.
- `flow-punctuation`: `{|` and `|}`; in `{|}` the `{|` wins (it starts first); `|}` inside `||}`.
  It comes after `literal-property`, which can start after `{` but not after `{|`.
- `function-variable` comes before `constant`, `type` and `keyword`, so `Ab = function`,
  `string = x =>`, `type = () =>` are function variables.

## Planted bugs

Each bug was planted alone in `flow.ts`, the suite run, and the file restored from a copy (`cp`,
checked with `cmp`). All six were caught:

| Planted bug                                                            | Caught by                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------- |
| `function` compared case-sensitively (case folding)                    | function-variable[0], random input, other whitespace, files   |
| keywords' lookbehind character allowed before `from` (lookbehind edge) | keyword[0], keyword[1]                                        |
| `\w+` after the return type's `:` allowed empty (backtracking)         | function-variable[0], random, other whitespace, long random   |
| no `(?!\$)` after a keyword                                            | keyword[0], keyword[1], random, other whitespace, long random |
| `                                                                      | }`tried before`{                                              | `at a` | ` (leftmost) | flow-punctuation[0], random, other whitespace, long random |
| lookbehind accepts `$` before the keyword (`[^$]`)                     | keyword[0], keyword[1], random, other whitespace, long random |

## Growth

The growth search (`check-language`) flagged two inputs on one run, `0x1F{| a: T |}` (9.5x) and
`{ a: 1 }*/` (8.7x) at millisecond times; measured again at 16k/64k/256k characters both grow like
Prism (`0x1F{| a: T |}`: ours 6.9 / 19.8 / 129 ms, Prism 5.7 / 13.6 / 93 ms; `{ a: 1 }*/`:
ours 8.4 / 34.7 / 155 ms, Prism 2.9 / 26.8 / 118 ms): noise at small times on a loaded machine. A second run flagged a different input instead, `.bind(bcontinue` (8.5x at 6 ms, REVIEW);
at 16k / 64k / 256k / 1M characters it is linear too: ours 6.9 / 20.9 / 116 / 372 ms, Prism
4.8 / 8.4 / 68 / 262 ms.

Probed by hand (repeated units mixing openers, 4k and 16k characters, ours / Prism in ms):

| Unit                                                                                                  | 4k          | 16k         |                                                    |
| ----------------------------------------------------------------------------------------------------- | ----------- | ----------- | -------------------------------------------------- |
| `$Keys$`                                                                                              | 21.5 / 100  | 5.3 / 1888  | one long name: Prism's function-variable quadratic |
| `"//"; `                                                                                              | 33.1 / 23.1 | 12.4 / 255  | strings swallow line comments                      |
| `"/*`                                                                                                 | 9.6 / 8.2   | 7.3 / 93.9  |                                                    |
| `'//`                                                                                                 | 16.4 / 9.5  | 9.4 / 95.4  |                                                    |
| `` `${ ``                                                                                             | 5.3 / 7.4   | 12.1 / 80.3 |                                                    |
| `` `${{ ``                                                                                            | 21.5 / 16.2 | 8.8 / 77.5  |                                                    |
| `` /[` ``                                                                                             | 26.8 / 40.9 | 28.4 / 398  |                                                    |
| `` `/* ``                                                                                             | 34.0 / 19.4 | 29.9 / 91.6 |                                                    |
| `a = (`, `a=(b:`, `{\|a=x=>`, `f=function`, `x = (a): T`, `` `a${`b ``, `` /a/` ``, `//"`, `` /*"` `` | linear      | linear      | Prism linear too                                   |

(4k times include warm-up.) The first six are in `test/parity/flow.test.ts`'s growth block (ours
linear, Prism quadratic).

**Recorded, quadratic as in Prism**: a backtick next to a quote of either kind,
`` `" ``, `` `' ``, `` "` `` repeated. Templates and strings alternate and each greedy string
swallows the template that starts inside it, which rematches the rest: Prism's own rematch
cascade (the same as in JavaScript and TypeScript, which give the same times through their
single-pass stage, which gives up on these texts).

| Unit     | 2k: ours / Prism | 4k         | 8k         | 16k (ours) |
| -------- | ---------------- | ---------- | ---------- | ---------- |
| `` `" `` | 30 / 165         | 126 / 1020 | 478 / 5827 | 4729       |
| `` `' `` | 30 / 170         | 117 / 859  | 534 / 6288 | 3804       |
| `` "` `` | 35 / 199         | 135 / 1094 | 516 / 5213 | 4800       |

JavaScript and TypeScript on `` `" `` at 16k: 5125 and 5205 ms. Ours grows ~4x per doubling,
Prism ~6x.

## Speed

`check-language` (265 real files, 1.36M characters): warm ours 172.5 ms, Prism 113 ms (1.53x);
cold 330 ms / 159 ms. A second run: warm 261.8 / 156.4 ms (1.67x), cold 398 / 215 ms. Within 2x; Flow runs on the engine (no single-pass stage).

## Corpus

No RosettaCode language for Flow. 66 files from GitHub (`test/corpus/github.json`), Prism's 4
Flow fixtures, and `test/corpus/flow.txt`: 195 local files (`*.js.flow` declaration files from
`/nix/store`: @popperjs/core, hermes-parser, hermes-estree, jss, global-agent, roarr, immer,
lightningcss, chalk, …, and KaTeX's `@flow` sources). The local files are mostly declarations
(`declare export`, `$Exact`, `{| |}`); KaTeX gives ordinary annotated code.

## For a reviewer

- Whether Flow should get a five-type single-pass stage: it would change `src/fast/javascript.ts`
  (shared), and the cascade above is quadratic there too.
