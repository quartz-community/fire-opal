# nix

`src/languages/nix.ts`: prism-nix.js as Obsidian loads it. No other component modifies it, and it
has no hook. The effective grammar (`scripts/dump-grammar.ts nix 3`) is prismjs 1.30.0's file.
Prism knows it only as `nix`. It requires no other language; the one inside grammar of its own
is the string's `{ interpolation }`, whose `inside` is Nix itself (as in Prism:
`string.inside.interpolation.inside = Prism.languages.nix`). Greedy: `comment` and `string`. No
shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (greedy) `\/\*[\s\S]*?\*\/|#.*`: a `/*` is closed by the first `*/` after it
  (`/*/` is not closed by its own `/`), and an unclosed one is no comment (nor is any later `/*`:
  none of them has a `*/` either). `#` runs to the next line terminator (`\r`, U+2028 and U+2029
  too).
- `string` (greedy):
  - `"(?:[^"\\]|\\[\s\S])*"`: line breaks are fine inside; a `\` takes the next character,
    whatever it is; a `\` at the very end fails the string, which is then no match at that `"`.
  - `''(?:(?!'')[\s\S]|''(?:'|\\|\$\{))*''`: a `''` followed by `'`, `\` or `${` is an escape
    (`'''`, `''\`, `''${`); any other `''` closes the string. Without such a close before the end
    of the text, the regex gives the last escape back and closes on its `''`: `''a'''b` is the
    string `''a''` (and `'b` is left over); without an escape, no string. `''\` takes only the
    backslash: the character after it is read again (a `'` there can start the next `''`).
  - `interpolation` (inside, lookbehind) `(^|(?:^|(?!'').)[^\\])\$\{(?:[^{}]|\{[^}]*\})*\}`:
    the `${` needs the string's start, one character before it at the start that isn't `\`, or two
    characters before it: the first no line terminator and not the start of `''`, the second no
    `\`. So `\${` and `''${` are no interpolations, nor is a `${` two characters after a line
    break (`"\na${b}"` has none; `"\n${b}"` and `"a\n${b}"` do: there the line break is the
    second character, or the first sits before it). Inside, a `{` takes everything to the first `}` after it (a `{`
    included: `${ {a = {b}; } }` ends at the first `}` after `;`, leaving ` }` as plain string
    text), and the first `}` outside those closes the interpolation. A `{` without a later `}`
    fails it. The interpolation is not greedy: it searches the string from its start, then the
    rest after each match.
- `url[0]` `\b(?:[a-z]{3,7}:\/\/)[\w\-+%~\/.:#=?&]+` (no `i`): the scheme is the whole run of
  lower-case letters before the `://` (the letters can't be given back: `:` must follow them), 3
  to 7 letters with a `\b` before: `abcdefgh://` and `Http://` are none, and `git+ssh://x` is
  the url `ssh://x` (`+` is no word character).
- `url[1]` `([^\/])(?:[\w\-+%~.:#=?&]*(?!\/\/)[\w\-+%~\/.:#=?&])?(?!\/\/)\/[\w\-+%~\/.:#=?&]*`
  (lookbehind). Worked through the backtracking, it is: one character that isn't `/` (a line
  break too), a run of path characters without `/` (possibly empty), one `/` not followed by
  another `/`, then URL characters (`/` included, so `x = a/b//c` has the url `a/b//c`; at a fragment's
  start, `a/b//c` has `/b//c`, the `a` being the lookbehind character). The optional group's `U*` gives back its last character to be the `[…/]` one; a
  `/` there would need a second `/` right after it, which `(?!\/\/)` forbids, so that branch
  never helps. The leftmost start is the character before the run (when it isn't `/`), or the
  run's own first character. Consequences: `./foo` at a fragment's start highlights `/foo` (the
  `.` is the lookbehind character), `<nixpkgs/lib>` highlights `nixpkgs/lib` with the `<` taken as
  lookbehind, `a//b` has no url at the `//`.
- `antiquotation` `\$(?=\{)` (alias `important`): every `${` outside strings (`${` in string
  interpolations is reached through the inside grammar, where it is Nix again).
- `number` `\b\d+\b`: a run of digits that is a whole word: `1a`, `a1` and `1_000` have none.
- `keyword`, `boolean`: whole words; `in` fails at `inherit` and `inherit` matches.
- `function`: whole words, plus `\bfoldl'\B`: `foldl'` followed by a non-word character (or the
  end); `foldl'a` is none. `'` is no word character, so `map'` holds the function `map`.
- `operator` `[=!<>]=?|\+\+?|\|\||&&|\/\/|->?|[?@]`: a single `|`, `&` or `/` is no operator.

## Planted bugs

Each bug was planted alone in a copy of `nix.ts` (`cp` before, restored from the copy, compared
with `cmp`), and `test/parity/nix.test.ts` run:

| Bug                                                                               | Caught by                                                        |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| indented string: no give-back of the last escape at the end (backtracking)        | `string[0]`, random tokens (all three kinds)                     |
| interpolation: `''` before `${` accepted (lookbehind edge)                        | `interpolation[0]`, random tokens (all kinds), real files        |
| interpolation: only `\n` as a line terminator before `${` (line-terminator rule)  | `interpolation[0]`, random with other whitespace, long random    |
| interpolation: U+2028/U+2029 accepted two characters before `${` (`\r\n` only)    | `interpolation[0]`, random tokens (all three kinds)              |
| indented string: `''\` not an escape (escape rule)                                | `string[0]`, random tokens (all three kinds)                     |
| comment: `#` runs to `\n` only (`\r`, U+2028 not line ends; line-terminator rule) | `comment[0]`, random with other whitespace, long random, growth  |
| url[1]: lookbehind character before `from` (lookbehind edge)                      | `url[1]`                                                         |
| url[1]: `/` followed by `//` taken (backtracking of the `(?!\/\/)`)               | `url[1]`, random tokens (all kinds), real files                  |
| url[0]: 8-letter schemes accepted                                                 | `url[0]`, random tokens (all three kinds)                        |
| function: `foldl'` without its `\B`                                               | `function[0]`, random tokens (all three kinds)                   |
| indented and double-quoted strings share a memo name                              | random tokens (all three kinds)                                  |
| indented-string memo: a stored last escape before the reader's position taken     | random tokens (all three kinds; pieces added after review)       |
| interpolation body memoized per fragment, not on the whole string                 | growth: closed and unclosed interpolations in an indented string |
| interpolation and double-quoted strings share a memo name                         | whole-input strings (added after review: see below)              |
| url[1]: backward run scan to `from - 1` (first try at a lookbehind bug)           | survived: equivalent (the start stays `from` either way)         |

The interpolation memo is that of the string token's content (on the text the content is a
fragment of); the double-quoted string memo is that of the text the Nix grammar runs on. An
earlier version of this page called the shared-name plant equivalent because no text is both,
but a whole input that is one `"…"` string is both, as the review found. Greedy matchers run on
the whole text, whose index holds the memos, so when a first interpolation has cut the content
into fragments, the next one's body scan reads the same index. With one name,
`"${a}${` + `\{a}` repeated 100 times + `"` gave a second interpolation running to the end of
the string (the string scan's end, read at a `\`). Prism has none there. `test/parity/nix.test.ts`
now covers this case: whole inputs that are one string, with long runs of braced groups. The code
uses distinct names (`nix-double-quoted`, `nix-indented`, `nix-interpolation`).

The indented-string memo stores a scan without a close as its last escape. A later scan that
reaches those entries takes that escape only if it lies at or after its own position: a `''`
that starts right after a string closed on its given-back escape (`''''''x'a'a…`, no close)
starts past the first scan's last escape, and taking it gave an empty string over and over. The
pieces `''''''x` + `'a` (and `'a `) repeated 80 times reach it (the memo is read only after 64
steps).

Nix has no case-insensitive pattern, so no case-folding bug could be planted; the line-terminator rules took that slot.

The url lookbehind bug is only caught by the matcher comparison: `url` isn't greedy, so the
engine calls it at the start of a fragment, where `from - 1` is outside the fragment anyway.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) first reported two inputs, both
ours only (Prism linear): `<nixpkgs>foldl'` (14.2x) and `'dirOf` (13.1x). The function matcher
looked for the names and for `foldl'` separately, each to the end of the fragment, after every
match; it is one pass over the words now. Final run: 0 of 627.

Probed by hand: units mixing openers (double-quoted and indented strings, escapes, block and
line comments, `${`, `{`, `/`, `://`), repeated to 4k / 16k / 64k characters, tokens compared
with Prism's at 1, 2, 3, 7 and 300 repetitions (all identical), and the same units inside one
long `"…"` or `''…''` string (interpolation fragments), ours also at 256k. Where Prism is
quadratic and ours linear, the unit is in `test/parity/nix.test.ts` (`growth`). Times in ms
(ours from source via tsx, best of three):

| Unit                            | Prism 4k / 16k / 64k  | Ours 4k / 16k / 64k |
| ------------------------------- | --------------------- | ------------------- |
| `"\`                            | 4.4 / 63.6 / 1071.7   | 1.6 / 4.6 / 18.3    |
| `"/*`                           | 2.0 / 21.7 / 280.2    | 2.0 / 2.3 / 11.3    |
| `/*"`                           | 1.2 / 16.1 / 266.9    | 0.4 / 1.7 / 12.2    |
| `''/*`                          | 1.0 / 14.7 / 238.7    | 0.4 / 1.3 / 5.7     |
| `"#"`                           | 2.9 / 20.6 / 333.6    | 1.8 / 4.3 / 19.0    |
| `1a`                            | 10.6 / 163.0 / 2839.8 | 0.4 / 0.9 / 1.1     |
| `'''x${`                        | 1.5 / 22.8 / 383.1    | 0.2 / 0.8 / 3.5     |
| `'''x${a}${`                    | 1.6 / 20.3 / 333.3    | 1.4 / 5.8 / 26.6    |
| `'''x${{a}${`                   | 2.2 / 33.3 / 538.6    | 1.2 / 5.5 / 25.5    |
| `''\ ${ {a} ${`                 | 2.3 / 40.3 / 493.2    | 1.4 / 5.7 / 24.7    |
| `''${ a${{b}${`                 | 3.0 / 27.1 / 441.3    | 1.1 / 4.7 / 21.2    |
| `"` + `${` repeated + `"`       | 4.3 / 76.1 / 1271.1   | 0.3 / 1.0 / 4.7     |
| `"` + `${{a}${` repeated + `"`  | 4.6 / 59.9 / 937.9    | 1.9 / 10.3 / 42.0   |
| `<nixpkgs>foldl'` (ours, fixed) | 0.5 / 1.8 / –         | 0.9 / 1.6 / –       |

The causes: an unclosed `/*` makes Prism's lazy body scan to the end of the text at each `/*`
(ours looks `*/` up), unclosed strings scan to the end from each `"` (ours: memoized per
position, `nix-double-quoted` and `nix-indented`), `\b\d+\b` is retried by Prism at each digit
of `1a1a…` after each failure (ours skips the word), and in a long string every unclosed `${`
makes the interpolation body scan to the end, while every closed one cuts a new fragment (ours:
the body scan is memoized on the string's whole content via `located`, and mapped back to the
fragment).

No rematch cascade was found: every greedy-greedy mix tried (`"#`, `#"`, `"''`, `''"`, `''#''`,
`"'''"`, `/* c */"`, `*/"/*`, `'''"`, `''''"`, `"${"'`, `"''${"`) is linear in Prism and ours.

## Speed

From `check-language` (453 corpus files, 1.44M characters), final run: warm ours 49.0 ms,
Prism 36.7 ms (1.33x); cold ours 92.3 ms, Prism 59.0 ms. Earlier runs: warm 53.3 / 41.8 ms
(1.27x), 49.6 / 38.8 ms (1.28x). After the review fixes (tests and docs only): warm 51.7 / 38.1 ms
(1.36x), cold 144.4 / 70.5 ms.

## For a reviewer

- `url[1]`'s matcher is a reformulation, not a transcription: the derivation is in its doc
  comment and above. The planted backtracking bug on its `(?!\/\/)` was caught on random input
  and real files, which use paths heavily.
- The corpus: 285 local files from `/nix/store` (nixpkgs sampled across the tree, plus flakes
  and modules from many smaller sources), 9 RosettaCode solutions, 150 GitHub files, Prism's
  fixtures.
