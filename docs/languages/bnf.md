# BNF

`src/languages/bnf.ts`, from `prism-bnf.js` (alias `rbnf`; no other component changes it, no
hook). Token types in Obsidian's order: `string` (`"[^\r\n"]*"|'[^\r\n']*'`), `definition`
(`<[^<>\r\n\t]+>(?=\s*::=)`, alias `rule keyword`, inside `punctuation` `^<|>$`), `rule`
(`<[^<>\r\n\t]+>`, inside the same `punctuation`), `operator` (`::=|[|()[\]{}*+?]|\.{3}`). No
pattern is greedy, has a lookbehind or flags, so there are no rematches: each pattern runs on the
fragments the earlier ones left.

## Prism quirks reproduced

- **A string cuts a definition off its `::=`**: the lookahead stops at the fragment's edge, so
  `<a> "x" ::=` gives a `rule`, not a `definition`; a string holding `<a> ::=` is one string.
- **`\s*` before `::=` crosses line breaks**: `<a>\n\n  ::= <b>` is a definition (JavaScript's
  `\s`: U+00A0, U+2028, `\v`, … too).
- **Only `\r` and `\n` end a string or rule name** (and `\t` a rule name): U+2028, U+2029 and
  U+00A0 are ordinary characters inside them (`'a b'` is one string).
- **A tab in a rule name** leaves it as text: `<a\tb> ::=` gives only the `::=` operator.
- **`<<a>>`**: the first `<` and the last `>` stay text (the name class excludes `<` and `>`).
- **`....`** is `...` and a plain `.`.
- **Punctuation** is `^<|>$` without the `m` flag: the `<` at the token's start, the `>` at its
  end; the rest of the token after the `<` is a new fragment, where `^` holds again (it can't
  hold at a `<` there: the name has none).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught on the first try:

| Bug                                                                  | Caught by                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------ |
| `\s*` before `::=` only ASCII space, tab and `\n` (lookahead / `\s`) | `definition[0]`, random input, other whitespace, `rbnf`      |
| U+2028 ends a string (line-terminator rule)                          | `string[0]`, random input, other whitespace, `rbnf`          |
| a tab allowed in a rule name (class edge)                            | `definition[0]`, `rule[0]`, random input, other whitespace   |
| `<>` accepted as a rule (`+` taken as `*`)                           | `definition[0]`, `rule[0]`, random input, other whitespace   |
| `..` instead of `\.{3}`                                              | `operator[0]`, random input, other whitespace, `rbnf`        |
| `^<` matched at any `from` (as with an `m`-like anchor)              | `definition[0] > punctuation[0]`, `rule[0] > punctuation[0]` |

The grammar has no escapes, backtracking choices or case folding; the plants target what it has:
the classes' edges, the lookahead's `\s`, the quantifiers and the anchors.

## Growth

`check-language`'s growth search: 0 of 470 inputs grow faster than 8x. Repeat units probed by
hand against Prism (ms, best of 3, tsx; 4k / 16k / 64k characters), all linear in both:

| Unit          | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------------- | ------------------- | -------------------- |
| `'"<a`        | 1.2 / 0.3 / 1.4     | 0.5 / 0.9 / 1.9      |
| `<a>  `       | 2.0 / 1.2 / 11.4    | 0.8 / 2.0 / 17.2     |
| `<a> \n`      | 0.6 / 1.1 / 7.2     | 0.2 / 1.3 / 15.8     |
| `<a\t`        | 0.1 / 0.2 / 0.8     | 0.0 / 0.1 / 0.3      |
| `'<a> "::=`   | 0.4 / 1.3 / 1.5     | 0.5 / 1.3 / 2.1      |
| `<a> "x" ::=` | 0.2 / 0.7 / 3.5     | 0.2 / 0.9 / 9.8      |
| `<a>'`        | 0.2 / 0.7 / 3.8     | 0.2 / 0.8 / 8.6      |
| `..<`         | 0.2 / 0.3 / 1.2     | 0.0 / 0.1 / 0.5      |

Unclosed quotes scan to their line's end once (a second quote of the same kind on that line
would have closed it); a `<` scans to the next `<`, `>`, tab or line break, so no scan is
repeated. No growth case was added to the test: nothing needed fixing, so nothing is memoized.

## Speed

`check-language`: 106 files, 872,192 characters; cold ours 40.6 ms / Prism 41 ms, warm ours
17.5 ms / Prism 23.5 ms (ratio 0.75). Final run: cold 36.3 / 34.5 ms, warm 17.6 / 19.2 ms
(ratio 0.92).

## For a reviewer

- RosettaCode has no BNF; this machine has only two distinct `.bnf` files (semver's
  `range.bnf`). The corpus is those, the 100 GitHub files already in `test/corpus/github.json`
  and Prism's fixtures (106 real files in all).
