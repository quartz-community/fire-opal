# JavaDoc-like

`src/languages/javadoclike.ts`, from `prism-javadoclike.js` (no other component changes the
language itself, no hook). Token types in Obsidian's order: `parameter`, `keyword`,
`punctuation`; none is greedy, none has an alias or an inside grammar.

The same object is the `rest` of JavaScript's, Java's and PHP's doc comments in Prism
(`addSupport`). We already had it as TypeScript's doc-comment grammar (`javadoclike` in
`src/languages/typescript.ts`, built from `javadocParameter` there and `tagKeyword` in
`src/languages/jsdoc.ts`); the language module reuses that object unchanged. The only change to
another file is the `export` on it in `typescript.ts` (behaviour unchanged). TypeScript comes
before the registry languages in `languages`, so the parity suite reaches this grammar first as
javadoclike's root and tests every matcher here; TypeScript's suite keeps testing it inside doc
comments.

## Prism quirks reproduced

- **`^` is per line (`m`)**: after `\n`, `\r`, U+2028 and U+2029. Only spaces and tabs
  (`[\t ]*`) may come before the marker: U+00A0 or `\v` before `*` makes it no doc line.
- **Markers are `///`, `*` or `/**`**: `**`, `//` and `x*` are none. `\s*` after the marker
  crosses line breaks (`*\n@param x` is a parameter).
- **`parameter`**: `@arg`, `@arguments`, `@param`, lower case only, followed by at least one
  `\s` (U+00A0 and U+2028 count) and then `\w+` (ASCII only: `@param é` has no parameter).
  `@argument x` and `@params x` aren't.
- **`keyword`**: `@[a-z][a-zA-Z-]+\b`, so at least two letters, the first lower case. The name
  backs off to its last word boundary: `@ab-` followed by a space is `@ab` (the `-` stays plain),
  `@a-` before a space or another `@` is no keyword at all (no boundary after at least two characters). After `{` the `@` needs
  nothing else (`{@link`), but `{ @link` is plain.

## Planted bugs (recipe step 5)

Each planted alone in the shared matchers (from saved copies, restored with `cp`); all caught:

| Bug                                                                   | Caught by                                                                   |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| tag name doesn't back off to the last `\b` (backtracking)             | `keyword[0]`, random input (all three kinds)                                |
| `{` before `@` accepted before `from` (lookbehind edge)               | `keyword[0]` (a tokenize runs fragments from their start, as in other docs) |
| upper-case first letter accepted (`@Param`, case folding)             | `keyword[0]`, random input (all three kinds), real files                    |
| only `\n` and `\r` start a line in `parameter` (line-terminator rule) | `parameter[0]`, random input with other whitespace, long random input       |
| any non-line-break space accepted as indentation before the marker    | `parameter[0]`, random input with other whitespace, long random input       |

The language has no escapes, so the "escape rule" plant became the indentation-class one.

## Growth

`check-language`'s growth search: 0 of 519 inputs grow faster than 8x. No pattern is greedy, so
there are no rematch cascades; `parameter` jumps from line end to line end, `keyword` from `@` to
`@` (walking back only over the whitespace before it). No memo needed, no growth cases added.

Probed by hand (ms, best of 3, tsx; ours / Prism at 4k, 16k, 64k characters): all linear.

| Unit                      | 4k        | 16k       | 64k        |
| ------------------------- | --------- | --------- | ---------- |
| `\n * @param x {@link y}` | 1.7 / 0.5 | 0.8 / 0.8 | 2.9 / 3.6  |
| `@a-`                     | 0.3 / 0.0 | 1.1 / 0.1 | 1.8 / 0.1  |
| `{{{@ab`                  | 0.2 / 0.4 | 0.7 / 1.7 | 3.4 / 13.2 |
| `\n * @param `            | 0.2 / 0.1 | 0.6 / 0.3 | 2.5 / 1.4  |
| `/**\n\n\n`               | 0.1 / 0.0 | 0.5 / 0.1 | 1.9 / 0.4  |

`@a-` repeated is slower than Prism in absolute terms (every `@` is a candidate and its name is
checked), but linear and a few milliseconds at 64k.

## Speed

`check-language` (189 files, 1.9M characters): warm ours 12.8 ms, Prism 10 ms (ratio 1.28);
cold 28.6 / 19.3 ms.

## Corpus

No RosettaCode language and nothing in `test/corpus/github.json` for javadoclike, so its real
code is `test/corpus/javadoclike.txt`: 189 local Java, JavaScript and PHP files that contain doc
tags (`@param`/`@arg`), one or two per directory, plus Prism's fixtures. Whole source files are
not what a `javadoclike` fence would hold, but every doc comment in them is, and parity holds for
any input.
