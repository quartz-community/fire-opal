# Processing

`src/languages/processing.ts`, from `prism-processing.js` as Obsidian loads it: clike extended,
no other component changes it, no hook. Token types in Obsidian's order
(`scripts/dump-grammar.ts processing 3`): clike's two comments (greedy) and string (greedy),
clike's `class-name` (with its inner punctuation), `keyword`, clike's `boolean`, `function`,
`constant`, `type` (alias `class-name`; `constant` and `type` are inserted before `number`),
clike's `number`, `operator`, clike's `punctuation`.

The comment, string, boolean, number and punctuation regexes are clike's exactly, so they are
clike's matchers (`clikeMatchers`); `class-name` is clike's grammar object (Prism's copy, made by
`extend`, is alike, inner punctuation included). No shared file changed apart from `registry.ts`
(generated).

## Prism quirks reproduced

- **`function`** (`\b\w+(?=\s*\()`): any `\s` between the name and `(`, line breaks, U+00A0 and
  U+2028 included (`f\n(` is a function). Giving back part of the word leaves a word character
  where `\s*\(` must start, so the whole word run is the only candidate; digits count
  (`1 (` makes `1` a function, not a number, since `function` comes first). In a fragment that
  starts inside a word, that word has no `\b` and is skipped.
- **`constant`** (`\b(?!XML\b)[A-Z][A-Z\d_]+\b`): a whole word of at least two characters,
  ASCII uppercase first, then only `[A-Z0-9_]` (`TWO_PI`, `A1`, `A_`; not `A`, `Ab`, `_AB`).
  Only `XML` itself is excluded: `XMLA` and `XML_` are constants, `XML` falls to `type`.
- **`type`**: a whole word out of `boolean byte char color double float int` (case-sensitive:
  `iNT`, `bOOLEAN` are nothing), or any word starting with an ASCII uppercase letter (`A`, `Ab`,
  `String`; `ÉA` gives `A`: `É` isn't `\w`). Uppercase words that `constant` takes are never
  seen by `type`.
- **`operator`** (`<[<=]?|>[>=]?|&&?|\|\|?|[%?]|[!=+\-*\/]=?`): `<<=` is `<<` then `=`, `>>>`
  is `>>` then `>`, `&=` and `|=` are `&` / `|` then `=`, `%=` is `%` then `=`, `===` is `==`
  then `=`, `++` is `+` twice; `~`, `^` and `:` are no operators (`:` is punctuation).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                       | Caught by                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------- |
| `function`'s `\s*` ASCII space/tab only (line-terminator rule)            | `function[0]`, random input (all kinds)         |
| `function`'s `\b` at a fragment start not checked (lookbehind edge)       | `function[0]`                                   |
| `constant`'s `(?!XML\b)` as "not starting with XML" (lookahead/backtrack) | `constant[0]`, random input (all kinds)         |
| `constant`'s `[A-Z\d_]` folding lowercase in (case folding)               | `constant[0]`, random input (all kinds), corpus |
| `&=` taken as one operator (alternative rule)                             | `operator[0]`, random input (all kinds), corpus |
| `type`'s names compared case-insensitively (case folding)                 | `type[0]`, random input (all kinds)             |

The last first survived (no mixed-case type name in the pieces); `bOOLEAN`, `cHAR`, `iNT`,
`dOUBLE`, `fLoat` were added for it. A plant accepting non-ASCII uppercase first letters in
`type` survived and is equivalent: a match starts at an ASCII word character, never at `É`.

## Growth

`check-language`'s growth search: 0 of 627 inputs grow faster than 8x. Repeat units probed by
hand (best of 2, ms, same process; Prism is the oracle's prismjs):

Prism quadratic, ours linear (clike's matchers: memoized string bodies, `nextBlockClose`), in
`test/parity/processing.test.ts` as `growth` cases:

| Unit         | Ours 4k / 16k | Prism 4k / 16k |
| ------------ | ------------- | -------------- |
| `'\"`        | 1.7 / 2.7     | 4.3 / 70.1     |
| `"/*`        | 3.9 / 7.4     | 4.2 / 40.7     |
| `'/*`        | 0.3 / 1.4     | 3.0 / 40.7     |
| `"//"` LF    | 2.6 / 2.0     | 4.8 / 27.8     |
| `//"` LF `"` | 1.2 / 3.1     | 3.8 / 29.0     |
| `'/*"*/'`    | 1.0 / 1.6     | 1.7 / 11.0     |
| `/*"*/"`     | 0.4 / 3.3     | 1.3 / 15.9     |
| `"'//`       | 0.3 / 1.3     | 3.3 / 45.1     |

Prism's own rematch cascades (clike's families, as in Solidity and the other clike languages): a
greedy match swallows tokens and the earlier greedy patterns are tried again on what changed.
The engine runs Prism's algorithm step for step, so these are quadratic in both; the suite checks
their tokens (no timing test):

| Unit       | Ours 4k / 16k | Prism 4k / 16k |
| ---------- | ------------- | -------------- |
| `"/*/"`    | 34.2 / 494.2  | 29.0 / 444.4   |
| `*/*"`     | 14.3 / 274.6  | 13.1 / 236.2   |
| `"*/*`     | 15.4 / 255.5  | 12.7 / 267.9   |
| `/*"*`     | 14.7 / 261.3  | 13.1 / 200.4   |
| `/*/*"`    | 9.4 / 159.3   | 8.5 / 140.6    |
| `'//*/` LF | 20.7 / 344.5  | 17.2 / 271.9   |
| `//*/"` LF | 18.4 / 348.9  | 19.0 / 315.2   |

Processing's own patterns are not greedy and linear: `f (`, `a` U+00A0 space, `(`, `A `,
`XML `, `f` tab tab repeated all grow ~4x or less (at most 3 ms at 16k characters).

## Speed

`check-language` (293 files, 1.1M characters): warm 41.7 ms ours, 29.9 ms Prism (ratio
1.39; an earlier run: 1.21); cold 79.5 / 49.0 ms.

## Corpus

No `.pde` files on this machine: `test/corpus/processing.txt` lists 18 Java files (Processing is
Java with a preprocessor, so they exercise the same patterns). The real Processing code is
RosettaCode's 152 solutions and 118 `.pde` files from GitHub (`processing-js`,
`noc-examples-processing`, `processing-animations-code`, …), plus Prism's fixtures.
