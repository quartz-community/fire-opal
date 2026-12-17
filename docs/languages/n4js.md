# n4js

`src/languages/n4js.ts`: prism-n4js.js as Obsidian loads it (Prism's id `n4js`, alias `n4jsd`).
It is `Prism.languages.extend('javascript', …)` run after js-extras, jsdoc and js-templates have
changed JavaScript, so the effective grammar (`scripts/dump-grammar.ts n4js 3`) is JavaScript's
full effective grammar with two changes:

- `keyword` is one pattern, `\b(?:Array|any|boolean|…|yield)\b` (N4JS's list), in JavaScript's
  place: no `module`/`control-flow`/`null`/`nil` aliases, no `catch` after `}`, and no `as`,
  `async`, `await`, `of`, `undefined` (they stay plain words, or `parameter`/`function` tokens).
  `Array` is in the list but never reached in the language: `known-class-name` comes first.
- `annotation` `@+\w+`, aliased `operator`, inserted before `constant`.

No after-tokenize hook applies: js-templates' hook checks `env.language` (javascript, js,
typescript, ts, jsx, tsx), so a tagged template (`css\`…\``, `html\`…\``, `sql\`…\``) stays
`template-punctuation`+ one`embedded-code` token with the language as alias, not highlighted.

## How the grammar is built

No new matchers except `annotation`: every other pattern's regex is JavaScript's, so its matcher
is JavaScript's own (the same `Pattern` objects). The grammar is copied the way Prism's `extend`
copies it (`Prism.util.clone`): every reference to JavaScript inside the copy becomes N4JS. So a
grammar is copied when JavaScript can be reached from it — and only then:

- `parameter` (all four), `imports`, `exports`: inside is N4JS itself;
- the plain template's inside, and its `interpolation`'s inside (`rest` is N4JS);
- `doc-comment`'s inside `{ rest: jsdoc }`: a copy of jsdoc whose `optional-parameter > code`
  and `example > code` are N4JS (Prism's clone maps them likewise: `${any}` in a template and
  `@example any` in a doc comment are N4JS keywords, not JavaScript's).

Every other inside (class-name punctuation, regex parts, `maybe-class-name`, the tagged
templates' `embedded-code`, jsdoc's `parameter` dot, …) is JavaScript's/jsdoc's own object; the
suite checks Prism's copy is alike (`inside, Prism has javascript's …` / `jsdoc's …`). `extend`
(in n4js.ts) finds the grammars that reach JavaScript by walking JavaScript's inside graph
backwards, so it follows any later change to javascript.ts. Then `keyword` is replaced and the
keys are rebuilt in order with `annotation` before `constant`.

No single-pass first stage: `src/fast/javascript.ts`' `Stage1Grammar`/`hybrid` aren't exported,
and the engine alone is within 1.2x of Prism warm, so no shared file was changed for it.

## Prism quirks reproduced

- `@+\w+`: a run of `@`s belongs to the token (`@@Internal` is one token from the first `@`); a
  run with no word character after it is nothing, and so is every `@` in it (the matcher skips the
  whole run). `\w` is ASCII: `@é`, `@$` are no annotations. `a@b` is one (no `\b`).
- `annotation` comes before `constant` and `function`, so `@FOO` and `@Foo(` are annotations;
  but after `known-class-name`, `function-variable` and `parameter`, so `@Error`, `@Promise` are a
  plain `@` and a `known-class-name` (the `\b` between `@` and the name holds), `@f = () => 1` a
  plain `@` and a `function-variable`, `@x => 1` a plain `@` and a `parameter`.
- `@param` etc. outside doc comments are annotations too.

## Planted bugs

Each was planted alone in a copy of `n4js.ts` (saved with `cp`, restored from it):

| Bug                                                                                   | Caught by                                      |
| ------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `annotation` takes one `@` only (no `@+` run: `@@a` starts at the second `@`)         | `annotation[0]`, tokens (random, files)        |
| `annotation` accepts non-ASCII after the `@`s (`\w` as identifier part)               | `annotation[0]`, tokens (random)               |
| `keyword` without `any`                                                               | `keyword[0]`, tokens (random, files)           |
| copied grammars keep `rest` (interpolations stay JavaScript, doc comments stay jsdoc) | tokens (random, other whitespace, long, n4jsd) |
| `annotation` inserted before `imports` instead of `constant` (after `constant`)       | tokens (random, long, files)                   |

## Growth

The growth search reports a few inputs per run above 8x at 4k → 16k characters (`"#pwhile"`,
`"declare"`, `"this// c\n"`, `"}$elx.y"`, …), a different set each run, at 5–20 ms: machine load.
Measured again at 16k / 64k / 256k / 1M characters (CPU time, best of three) they are linear, and
as fast as JavaScript on the same input:

| Unit                                          | 16k     | 64k     | 256k     | 1M       |
| --------------------------------------------- | ------- | ------- | -------- | -------- |
| `#pwhile`                                     | 8.1 ms  | 27.1 ms | 97.6 ms  | 392.9 ms |
| `declare` (Prism 20.8x, 1955 ms at 16k)       | 5.5 ms  | 21.8 ms | 84.7 ms  | 326.0 ms |
| `instanceof` (Prism 20.0x, 1745 ms)           | 5.3 ms  | 20.6 ms | 82.6 ms  | 334.8 ms |
| `this// c\n`                                  | 11.2 ms | 16.7 ms | 151.7 ms | 503.3 ms |
| `}$elx.y`                                     | 10.7 ms | 37.5 ms | 217.5 ms | 773.8 ms |
| `;@Final public class C extends B {TypeError` | 7.7 ms  | 29.7 ms | 160.1 ms | 662.7 ms |
| `=1]` (last `check-language` run: 8.0x)       | 15.7 ms | 59.5 ms | 257.8 ms | 958.1 ms |

`test/parity/n4js.test.ts` has `growth()` cases for inputs Prism is quadratic on: `declare`,
`'/*'` (Prism 23 ms → 321 ms, 4k → 16k), `` `/* `` (14 → 177 ms), `@a"//"` (17 → 217 ms).

Rematch cascades probed by hand (4k and 16k characters, ours / Prism): `"//"; `, `/*"a`, `'/*'`,
`` `${'` ``, `"a\n/*`, `/** '`, `' //`, `` `a${` ``, `"/a/"`, `/a"/ `, `a /' x '/ ` are linear
or near it in ours.

**Known superlinear (Prism worse, same as JavaScript):** a single line of quotes of all three
kinds — `` "'` `` repeated: ours 251 ms → 7.4 s (4k → 16k), Prism 1.37 s → 58.4 s; `` "` ``:
ours 377 ms → 11.2 s, Prism 3.5 s → 100 s; `` '` ``: ours 258 ms → 8.6 s. Strings and template
strings are both greedy and overlap each other all along the line, so every match swallows a token
of the other type and its remainder is rematched: Prism's own rematch cascade (cubic in Prism as
well). JavaScript has exactly the same timings (`tokenizerFor("javascript")`: 242 ms → 5.9 s,
379 ms → 11.1 s, 185 ms → 8.5 s): its single-pass stage gives up on these texts and the engine
does them. Fixing it belongs to JavaScript's engine path (a stage that reproduces the cascade's
result), not to N4JS. No growth case is added for it.

## Speed

`check-language`: 52 files, 107,507 characters, warm ours 17.0 ms, Prism 14.8 ms (ratio 1.15);
cold 122.9 ms vs 46 ms.

## Corpus

No N4JS files on this machine (searched `/` for `*.n4js`, `*.n4jsd`, `*.n4jsx`) and RosettaCode
has no N4JS: the corpus is the 50 GitHub files in `test/corpus/github.json` and Prism's 2
fixtures. Thin, but the grammar is JavaScript's except for keywords and annotations, and
JavaScript's suite runs its own corpus.

## For a reviewer

- `extend` in n4js.ts mirrors `Prism.util.clone` + `insertBefore`'s reference update. If
  javascript.ts ever shares one grammar object between a JavaScript-reaching place and another,
  both get the copy, as in Prism (the clone keeps identity through its `visited` map).
- `Array` in the keyword list is unreachable in tokens (known-class-name wins); its matcher is
  still compared alone.
