# gradle

`src/languages/gradle.ts` is prism-gradle.js as Obsidian loads it. It extends clike and is a
copy of prism-groovy.js with another `keyword` list: it replaces `string`, `keyword`, `number`,
`operator` and `punctuation`, inserts `shebang` and `interpolation-string` (before `string`),
`spock-block` (before `punctuation`) and `annotation` (before `function`). No other component
modifies it, and it has no hook. The effective grammar (`scripts/dump-grammar.ts gradle 3`) is
the same as prismjs 1.30.0's file. Prism knows it only as `gradle`.

## Reused matchers

Every regex but `keyword` is character for character Groovy's (checked against the dump of
`groovy`), so `gradle.ts` uses `groovyMatchers` (and `clikeMatchers` for clike's `comment`,
`class-name`, `boolean`, `function`) and adds `words(KEYWORDS)` for
`\b(?:apply|def|dependencies|else|if|implementation|import|plugin|plugins|project|repositories|repository|sourceSets|tasks|val)\b`.
No shared file changed (apart from the generated `registry.ts`).

The grammar objects are Gradle's own, not Groovy's: the interpolation's `expression` is Gradle
again (`expression.inside = gradle`), and `extend` gives Gradle its own copy of clike's
`class-name` inside grammar. The suite therefore tests every inner pattern here too.

Groovy's memo names (`groovy-dq`, `groovy-dollar-slashy`, …) are reused as they are: a memo lives
on one text and the scans are the same, so sharing the names is harmless.

## Prism quirks reproduced

All of Groovy's (docs/languages/groovy.md, "Prism quirks reproduced"): slashy strings across
`a / b / c`, `//` as an empty slashy string where a comment's lookbehind fails, dollar-slashy
escapes, interpolation's even backslash runs and `[^\\$]`, `_1` as a number, the hex fraction
giving back to a `\b` (`0x1.-dx`), `...` as punctuation, `spock-block` words, `$` as punctuation.
Gradle-specific:

- Only the 15 keywords: Groovy's `class`, `new`, `return`, `static`, `this`, `for`, `in`, … are
  plain text in Gradle (but `class`/`new`/`extends`/… still start clike's `class-name`).
- `sourceSets` is case-sensitive (no `i` flag): `sourcesets`, `SourceSets` are not keywords.
- `plugin` is tried before `plugins`; with the trailing `\b` the order doesn't change a result,
  but the matcher keeps the regex's order.

## Planted bugs

Each bug was planted alone (Groovy's shared matchers in a copy of `groovy.ts`, the keyword list in
a copy of `gradle.ts`), then `test/parity/gradle.test.ts` was run and the file restored from the
copy (`cp`):

| Bug                                                                              | Caught by                                                         |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| number: hex fraction tried at its longest only, no giving back (backtracking)    | `number[0]`, random tokens (short, long, other whitespace)        |
| operator: the lookbehind character may be at `from - 1` (lookbehind edge)        | `operator[0]`                                                     |
| one-line strings: a backslash before U+2028 escapes it (escape, line terminator) | `interpolation-string[0]`, `string[0]`, random tokens (all kinds) |
| number: suffix `[glidf]` without `i` folding (case folding)                      | `number[0]`, random tokens, real files                            |
| keyword: `plugin` dropped, only `plugins` (alternation list)                     | `keyword[0]`, random tokens, real files                           |
| keyword: `sourceSets` folded to `sourcesets` (case sensitivity)                  | `keyword[0]`, random tokens, real files                           |

All were caught on the first run; no pieces had to be added. As in Groovy, the lookbehind-edge
bug is caught only by the matcher test (the engine's non-greedy patterns start at 0 in their
fragment).

## Growth

`check-language.ts`'s growth search flagged 6 of 803 inputs, all Prism's own rematch cascades
(the same families as Groovy, whose greedy patterns Gradle has unchanged):

```
"'\"'"                                   ours  24.9x  4160 ms   Prism  50.2x 44405 ms
"/*/"                                    ours  18.0x   901 ms   Prism  17.3x   532 ms
"'\"'1Fxval"                             ours  16.8x   382 ms   Prism  47.2x  5413 ms
"<<=and::'\"'"                           ours  17.8x   269 ms   Prism  46.8x  3514 ms
"/* c */"                                ours  18.2x   254 ms   Prism  14.4x   165 ms
"'\"'implements C, D\\\\"                ours  17.1x    96 ms   Prism  39.4x  1069 ms
```

`/*/` and `/* c */` are clike's comment cascade: the same number of matcher calls as Prism's
`exec` calls, ours 1.1x–1.7x Prism's time (as in Groovy).

A probe by hand (`'''`/`"""`/`'`/`"`/`/`/`$/`/`#!` openers mixed with each other and with comment
openers, 35 units, 4k → 16k characters) flagged these, all quadratic in ours and worse in Prism
(cubic: each of Prism's O(n²) `exec` calls is O(n), ours O(1) with memoized bodies):

| Unit repeated | Ours          | Prism         |
| ------------- | ------------- | ------------- |
| `"'`          | 24.9x, 5.6 s  | 49.7x, 39.4 s |
| `'"`          | 24.2x, 3.5 s  | 59.9x, 40.0 s |
| `'/`          | 25.4x, 3.5 s  | 61.8x, 69.6 s |
| `/'`          | 21.1x, 3.1 s  | 62.1x, 66.3 s |
| `$/'`         | 19.2x, 4.1 s  | 67.1x, 56.6 s |
| `'$/`         | 19.5x, 4.1 s  | 59.5x, 50.7 s |
| `/$'`         | 23.1x, 1.5 s  | 38.5x, 22.0 s |
| `$/'''`       | 22.9x, 1.8 s  | 46.8x, 18.8 s |
| `'''$/`       | 14.2x, 1.5 s  | 60.4x, 18.1 s |
| `'''"`        | 17.5x, 613 ms | 45.2x, 9.0 s  |
| `"""'`        | 10.8x, 715 ms | 21.5x, 8.7 s  |
| `$'''/`       | 17.1x, 349 ms | 52.1x, 6.7 s  |
| `"""'''`      | 12.7x, 319 ms | 45.7x, 4.3 s  |

In each, the greedy `string` (`'…'`, after `interpolation-string`) swallows a `"…"`, `/…/` or
`$/…/$` token that ends inside the next unit, and the rematch finds a new one reaching into the
unit after (or the reverse). The engine runs Prism's algorithm step for step, so these stay
quadratic; fixing them would need a single-pass stage reproducing the cascades' result (as for
SQL and JSON in AGENTS.md). `CASCADES` in the test checks the tokens of these units at 1, 2, 5
and 300 repetitions. The engine's memory fix for swallowed tokens with an inside grammar (made on
Groovy's branch) applies here too. No timing tests.

The rest of the probe was linear (`'/*`, `"//`, `#!'`, `"${`, `'\`, `implementation '`, `plugins {"`,
… at 1.9x–6.2x; `/*'` at 10.2x was 0.2 ms, noise).

Prism is quadratic and ours is linear for an unclosed dollar-slashy string repeated (the body scan
is memoized in Groovy's matcher): `$/`, `$/a`, `$/$/`, `$/` LF are `growth("gradle", …)` cases.

## Speed

From `scripts/check-language.ts gradle`, on 249 corpus files (852 k characters):
`{"coldMs":{"ours":104.8,"prism":58.1},"warmMs":{"ours":36,"prism":25.6},"warmRatio":1.41}`
(an earlier run: warm 32.8 against 23.9 ms, 1.37).

## For a reviewer

- Corpus: 91 distinct local files (by content) under 60 KB: Flutter 3.44.4's Android build
  scripts and Gradle plugin sources (77), nixpkgs' Gradle init scripts and tests, sentry's and
  imgui's Gradle files, and 20 `.gradle.kts` files (Kotlin DSL: not Groovy, but parity holds for
  any input and they are real Gradle). With GitHub's 150 files and Prism's fixtures: 249 files.
  RosettaCode has no Gradle.
- The local files lean heavily on Flutter's templates (similar files); GitHub's give the variety.
