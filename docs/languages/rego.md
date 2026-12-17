# Rego

`src/languages/rego.ts`, from `prism-rego.js` as Obsidian loads it: no other component changes it,
no hook, no other language inside it. The effective grammar (`scripts/dump-grammar.ts rego 3`) is
prismjs 1.30.0's file. Token types in Obsidian's order: `comment`, `property` (greedy,
lookbehind), `string` (greedy, lookbehind on its first alternative only), `keyword`, `boolean`,
`function` (`namespace` and `punctuation` inside), `number`, `operator`, `punctuation`. No shared
file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`#.*`): not greedy, so a string or property swallows a comment it overlaps, and
  a `#` inside a string token starts none.
- **`property`** (`(^|[^\\.])(?:"…"|`[^`]*`|\b[a-z_]\w*\b)(?=\s*:(?!=))`, `i`, greedy): the key
comes after any character but `\` and `.` (a line break, a quote or a backtick included), or
  at the very start of the text. `x := 1` has no property (`:=`), `a.k:` none either (the `.`),
  `"k" :` is one (spaces before the colon, any `\s`, U+00A0 included). A name is a whole word run
  (`\w*` giving back breaks the closing `\b`), starting with an ASCII letter or `_` (`/i` without
  `u` folds ASCII only): `1k:` is none, `K_1:` is one. A backtick key can span lines.
- **`string`** (`(^|[^\\])"(?:\\.|[^\\"\r\n])*"|`[^`]*``, greedy): the lookbehind group is part
of the first alternative only, so at one start the regex first tries a `"` after the character
there, then a backtick at it: `` `"a"` `` is the string `"a"`(taken from the backtick's
position as lookbehind), and the backticks stay plain text (no type takes them). A`\"`never opens a string;`\\.` takes no line terminator (`"a\` + U+2028 is no string), while
  the body itself takes U+2028 and U+2029 but no `\r` or `\n`.
- **`keyword`**: `set` only before `(` (after any spaces, line breaks included); `sets(` is no
  keyword (the closing `\b`).
- **`function`** (`\b[a-z_]\w*\b(?:\s*\.\s*\b[a-z_]\w*\b)*(?=\s*\()`, `i`): a dotted chain is one
  token, spaces and line breaks around the dots included (`a .\nb(`); the repetitions only give
  back to a `.`, where the lookahead fails, so a chain without a `(` matches nowhere in it.
  Inside, `namespace` is each name before a `.` and `punctuation` each `.`.
- **`number`** (`-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b`, `i`): a `-` right before the digits is part
  of it (`a-1` gives `-1`); `1.5x` and `1.5e5x` back off to `1` (the `.` gives the `\b`), `3x`
  and `1e5x` are no number, `1e+` is none either (`e` is a word character).
- **`operator`**: `_` only as a whole word (`\b_\b`): `[_]` and `_ = 1` have it, `a_` doesn't.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`):

| Bug                                                                     | Caught by                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------ |
| `1.5x` doesn't back off to `1` (backtracking)                           | `number[0]`, random input (all three)                  |
| backtick tried before a `"` whose lookbehind starts at the same place   | `string[0]`, random input (all three)                  |
| `\` + U+2028 accepted as an escape (escape rule, line terminator)       | `property[0]`, `string[0]`, random input (all three)   |
| key and function names lower case only (case folding)                   | `property[0]`, `function[0]`, random input (all three) |
| `\r` accepted in a string body (line terminator)                        | `string[0]`, random input (all three)                  |
| quoted keys accepted after a `.` (lookbehind edge)                      | `property[0]`, random input (all three)                |
| a failed function chain searched again from its next name (not skipped) | both growth tests (17.3x and 16.6x for 4x the text)    |

An independent review planted nine more, each caught by the suite: the double-quoted string
searched from `from` (lookbehind before `from`), `\` + `\r` taken as an escape, a comment
ending at `\n` only, no property at index 0, `\b_\b` without its right boundary, an exponent
without its closing `\b`, the colon lookahead skipping ASCII spaces only, a dotted name
starting with a digit, and no leading `-` on numbers.

## Growth

- **Dotted names without a `(`** (`a.b.c.`, `a . ` repeated): Prism's `function` regex scans the
  chain again from each name in it, quadratic (`a.b.c.` at 64k characters: Prism 4.4 s, ours
  4 ms; `a . `: Prism 1.4 s, ours 3 ms). Ours goes on after a failed chain. Both are growth tests
  in `test/parity/rego.test.ts`.
- **A backtick key overlapping a double-quoted string** is quadratic, as in Prism: `` `:" ``,
  ``"k`:``, ``k`:"``, ``a"`:`` and ``"k`: `` repeated. Each backtick string between two
  `"` is a `property` (it is followed by `:`); then each `string` match swallows one, and the
  property rematch finds the next backtick key overlapping the next one, and so on to the end of
  the text: Prism's own rematch cascade. Counted: the property matcher is called 83,502 times at
  4k characters and 1,334,002 at 16k (16x), scanning about 2 characters per call. Timings
  (`` `:" ``): 4k Prism 30 ms / ours 32 ms, 16k 582 / 580 ms, 64k 12.0 / 10.4 s; (``"k`:``):
  64k Prism 7.4 s / ours 6.7 s. Fixing it would need a single-pass stage reproducing the
  cascade's result. Rotations of the same repeated text (``"`:`` and `` :"` ``) are the same
  input shifted by a character or two: 4k 32 / 31 ms, 16k 563 / 555 ms (ours / Prism).
- **A double-quoted key overlapping backtick strings**, the mirror of the above, is quadratic
  in both too: `` `\"k": `` and `` `1\"k": `` repeated. The `"` after `\` opens nothing,
  but the next `"` (after `k`) opens ``"`:`\"k"``, followed by `:`, so a property overlapping
  the next backtick string: the same rematch cascade. Tokens equal Prism's; timings (dist, ours /
  Prism): `` `\"k": `` 4k 14.7 / 8.4 ms, 16k 164 / 134 ms; `` `1\"k": `` 4k 8.1 / 6.0 ms,
  16k 131 / 97 ms. Found by a review, not by `scripts/growth.ts` (its random pairs didn't
  combine these pieces).
- A first growth search reported `truexk :default` (9.6x ours, 10.3x Prism, 5 ms), noise:
  by hand it is linear in both (0.6 / 0.8 / 1.1 ms at 4k / 16k / 64k).
- Other mixes probed by hand at 4k, 16k and 64k (unclosed `"` then backtick and the reverse,
  `"#`, `` `# ``, `"\\`, `"a":"`, `` `a`:` ``, `"a\n#"`, `-1e`, …) are linear in both.

The double-quoted string scan is memoized (`rego-dq`) and backticks are found with
`nextOccurrence`, though no rego input found makes the string scans overlap much (a `"` after `\`
opens nothing).

## Speed

`check-language`: 127 files, 280,916 characters; warm ours 13.4 ms, Prism 9.9 ms (1.36x); cold
45.9 ms against 22.9 ms.

## Corpus

No `.rego` files on this machine (searched `/nix/store`, `/usr/share` and `~`), and RosettaCode
has no Rego: the corpus is the 118 GitHub files in `test/corpus/github.json` and Prism's
fixtures (127 files in all). `test/corpus/rego.txt` only records that.
