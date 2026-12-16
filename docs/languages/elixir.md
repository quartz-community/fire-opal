# elixir

`src/languages/elixir.ts`: prism-elixir.js as Obsidian loads it. No other component modifies it
and it has no hook. The effective grammar (`scripts/dump-grammar.ts elixir 3`) is prismjs
1.30.0's file. Prism knows it only as `elixir`. It requires no other language. The only grammar
inside another is the interpolation's `rest`, which is Elixir again: `interpolationInside.rest =
elixir`, set after the grammar exists, as python.ts does. The three `string` patterns share one
`inside` object here. In Prism each has its own copy, but the copies are identical. No shared file
changed apart from `registry.ts` (generated) and one engine fix in `core/tokenize.ts` (see
"Swallowed tokens").

## Prism quirks reproduced

- `doc` (`@(?:doc|moduledoc)\s+(?:("""|''')[\s\S]*?\1|("|')…*\2)`, not greedy, first in the
  grammar):
  - `\s+` takes every space. Giving one back would leave a space where a quote is needed, so the
    choice is fixed. At least one space is needed: `@doc"x"` and `@docs "x"` are no docs. `\s` is
    JavaScript's (U+00A0, U+2028, …).
  - An unclosed triple falls back to its first quote as a one-quote string, which closes on the
    second quote: `@doc """a` gives the doc `@doc ""`.
  - The one-quote body: `\` followed by `\r\n` or any one character (a `\` at the text's end fails
    the doc). Any other character except the quote, CR and LF is taken as itself, so U+2028 inside
    is fine. An escaped quote is inside its escape, so no backtracking reaches an earlier quote,
    and the scan is a single pass (`quotedEnd`, memoized per quote kind and shared with
    `string[2]`, which has the same body).
  - Inside: `attribute` is `^@\w+` with no `m` flag, so only at the text's start; `string` is
    `['"][\s\S]+` (it needs a character after the quote).
- `comment` `#.*` (greedy) runs before the strings, so a `#` inside a string or sigil starts a
  comment that the string's greedy match then swallows (a rematch; see Growth).
- Sigils (`regex` `~[rR]…[uismxfr]*`, `string[0]` `~[cCsSwW]…[csa]?`, both greedy):
  - Triple-quoted (`~s"""…"""`): the body is `\\[\s\S]` or any non-`\` character that doesn't
    start the triple. It ends at the first triple at an item's start and needs at least one item:
    `~r""""""` has an empty body, which falls through to `~r"` + `"` (also empty) and fails. An
    unclosed triple falls through to the one-quote form, which then fails on the second quote.
  - One-character delimiters (`/ | " '` and the pairs `() [] {} <>`): the body is `\\.` (a `\`
    followed by anything but a line terminator, so `\` + U+2028 ends the body) or any character
    except `\`, CR, LF and the closer. A bare U+2028 is taken as itself. At least one item, so
    `~r()` and `~s//` are no sigils. The opening character may appear inside: `~r(a(b)` is a
    sigil.
  - Only the string sigils' braces take interpolations whole: `#\{[^}]+\}` runs to the first
    `}` (across lines) and needs at least one character. `~s{#{}}` and an unclosed `#{` end the
    body there, unclosed. A plain `#` is fine (`~s{a#}`). `~r{#{a}}` stops at the first `}`:
    `~r{#{a}`.
  - Modifiers: `[uismxfr]*` takes all of them, `[csa]?` at most one.
- `string[1]` `("""|''')[\s\S]*?\1`: the first triple that has the same triple after it. A triple
  without one means no later triple of its kind has one either, so that kind is dropped.
  `""""` closes on nothing (the search for the closer starts after the opener).
- `string[2]`: quotes in text order, the first that closes (same body as `doc`'s).
- Interpolation (`#\{[^}]+\}`, inside the strings): `#{}` is skipped and the search moves on to
  the next `#{`, while `#{#{a}` is one interpolation. `delimiter` is `^#\{|\}$` with no `m` flag,
  so it matches at the text's start and end only. The engine gives it the fragments, so after the
  first `#{` a fragment that starts with `#{` gets a second delimiter, as in Prism.
- `atom` `(^|[^:]):\w+` (lookbehind): `::a` and `a::b` have no atom.
- `module` `\b[A-Z]\w*\b`: a word that starts with a capital letter. `attr-name`
  `\b\w+\??:(?!:)`: a whole word (a shorter one would leave a word character where `?` or `:` is
  needed), then an optional `?`, then `:` with no second `:` after it.
- `function` `\b[_a-zA-Z]\w*[?!]?(?:(?=\s*(?:\.\s*)?\()|(?=\/\d))`: a whole word, for the same
  reason. A word that starts with a digit has no `\b` inside it, so `1f(` gives no function. The
  `?`/`!` is taken only if the lookahead holds after it. `f . (`, `f (` and `f/1` are calls.
- `number` (`i` flag without `u`, so only ASCII folds: `0X`, `0B`, `0O`, `A`–`F`, `E`):
  - Every part is optional-greedy, with a closing `\b`. A fraction whose `\b` fails falls back to
    no fraction: `1.5x` gives `1`, `1.5e` gives `1`. An exponent sign without digits isn't an
    exponent, so `1e+` gives no number (`e` is a word character). `0x1e+5` gives `0x1e` (`e` is a
    hex digit).
  - Giving digits back never changes the result: a shorter integer part leaves a word character
    where `.` or `\b` is needed, and an `e` given back by the hex run can only start an exponent
    whose digits end inside the run or where it ended. So `numberAt` takes each run whole. After
    `0[box]` fails, `\d[\d_]*` takes the `0` and fails before the letter.
- `keyword`: the `def…` alternatives each need a `\b` after them, so their order doesn't matter
  (`defnp`, `defmacrop` is no keyword).
- `operator[0]`: `\B!` is a `!` with no word character before it (`a!` gives no operator, `!a`
  does); `\bin\b`; `<<` and `>>` are punctuation (`operator[1]`/`[2]` refuse a doubled `<`/`>`
  on either side, and the lookbehind character has to be at `from` or later).

## Fragments and memos

`doc` is the first pattern and not greedy, so a rematch cascade (a string swallowing a comment
that runs to the end of the line) hands it long fragments again and again. Searching every `@`
in each of them was quadratic (`~s{#a}h? (@docs "x"` repeated: 2.3 / 19.5 / 77.8 ms at 4k / 16k
/ 32k, against Prism's 0.8 / 8.4 / 36.3). `doc` now searches the text the fragment is part of
(`located`). The next `@` where a doc can start (`@doc`/`@moduledoc`, spaces, a quote) is
memoized on that text (`elixir-doc-start`), and so are the quoted bodies. A result is mapped back
to the fragment: a body that closes past the fragment's end, or a triple's closer past it, is no
match there. The scan in the fragment would reach the fragment's end unclosed, or a `\` with
nothing after it. After the fix: 1.4 / 5.1 / 23.8 ms at 4k / 16k / 64k (Prism 0.8 / 7.5 /
112.2).

Memo names: `elixir-quoted-dq`/`-sq` (doc and `string[2]` bodies), `elixir-sigil-tdq`/`-tsq`
(triple-quoted sigils), one per closer for the one-character sigils (`-dq`, `-sq`, `-slash`,
`-bar`, `-paren`, `-bracket`, `-brace`, `-angle`; regex and string sigils share them, as their
bodies are the same), and `elixir-sigil-brace-interpolation` (string sigils' braces). Greedy
matchers find `~`, `#`, quotes and triples with `nextOccurrence`.

## Planted bugs

Each bug was planted alone in a copy of `elixir.ts` and the suite (`test/parity/elixir.test.ts`,
before the long-input and growth blocks were added) was run. The file was then restored from the
copy (`cp`, checked with `cmp`):

| Bug                                                                       | Caught by                                     |
| ------------------------------------------------------------------------- | --------------------------------------------- |
| number: a fraction whose `\b` fails doesn't fall back to none (backtrack) | `number[0]`, random tokens (all three kinds)  |
| doc: an unclosed triple doesn't fall back to `""` (backtracking)          | `doc[0]`, random tokens (all three kinds)     |
| `operator[1]`/`[2]`: lookbehind character allowed at `from - 1` (edge)    | `operator[1]`, `operator[2]`                  |
| quoted body: `\` + `\r\n` takes two characters (escape rule)              | `doc[0]`, `string[2]`, random tokens          |
| sigil `\\.` takes U+2028 (line-terminator rule)                           | `regex[0]`, random tokens (all three kinds)   |
| comment `#.*` ends only at LF (line-terminator rule)                      | `comment[0]`, random tokens (all three kinds) |
| number: `E` not folded to `e` (case folding)                              | `number[0]`, random tokens (all three kinds)  |
| string sigil braces accept `#{}` as an interpolation                      | `string[0]`, random tokens (all three kinds)  |
| doc: a quoted body that closes past the fragment's end counts (fragment)  | long random input                             |
| doc: a triple whose closer is past the fragment's end counts (fragment)   | long random input                             |
| doc: no `e + 3 <= end` check before looking for a triple                  | not caught: equivalent (see below)            |
| doc: `e >= end` changed to `e > end` (review plant L)                     | not caught: equivalent (see below)            |

The `operator[1]`/`[2]` bug only shows in the matcher comparison. These patterns aren't greedy,
so the engine calls them from a fragment's start, where `from - 1` is outside the fragment anyway.

The two fragment bugs show only on long random input, because `located` maps a fragment to its
text only for texts of 256 characters or more. `test/parity/elixir.test.ts` adds a long-piece
comparison (2,000 texts of long bodies: unclosed docs, sigils and triples) to cover them better.

The `e + 3 <= end` guard is redundant. A triple that starts less than three characters before
the fragment's end has its closer at `e + 3` or later, which is past the end, and the closer
check refuses it.

The `e >= end` guard is redundant too (a reviewer's plant). `nextDocStart` found a quote at `e`
in the whole text, so for `e === end` that quote is the first character past the fragment. The
triple needs `e + 3 <= end`, which fails, and `quotedEnd` returns at least `e + 2`, which is past
`end` and refused. No match either way: the guard only saves the body scan.

A reviewer planted 19 more bugs (interpolation across lines, `[csa]*`, hex `g`, an empty triple
sigil body, ASCII-only `\s`, the triple's closer searched from `i + 1`, the function lookahead's
`\s*` after the dot, U+2028 in quoted bodies, `1e+`, `^#\{` at `from > 0`, `attr-name` without
`(?!:)`, the doc body closing strictly before the end, the doc triple's closer from `e + 2`, the
doc string accepting a final quote, digit-first functions, lowercase-only `r`, at most one regex
modifier, module `\w*` stopping at digits): all caught except the `e > end` one above.

The hex give-back loop (an `e` given back by `0x…`'s digits as an exponent) was in the first
version and was removed after analysis. It can never produce a match (see `numberAt`), and the
suite passed with and without it.

## Growth

The growth search in `check-language` (737 inputs) reported five inputs above 8x on the first
run. One, `~s{#a}h? (@docs "x"`, was ours: `doc` searched each long fragment again, which is
fixed (see above) and now in `growth`. The other four, and every hand probe that is still
quadratic, are Prism's own rematch cascades. Ours makes the same number of pattern calls as
Prism's algorithm, and that number grows 16x for 4x the text: for `@doc '''"""`, `string[1]` is
called 11,042 times at 4k and 176,420 at 16k. The time goes to the engine's node walking, not to
the matchers. These are recorded, not fixed (ms, ours / Prism, built package):

| Unit                          | Ours 4k / 16k / 32k    | Prism 4k / 16k / 32k     |
| ----------------------------- | ---------------------- | ------------------------ |
| `@doc "a\\\r\nb"~s"""~s{#{a}` | 18.5 / 290.2 / 1429.0  | 35.6 / 768.9 / 3768.5    |
| `@doc '''"""`                 | 17.8 / 313.1 / 1172.2  | 31.0 / 1313.4 / 9656.8   |
| `\\@doc  "a\"b""#{a}#{b}"`    | 7.8 / 91.0 / 435.8     | 6.8 / 109.8 / 573.0      |
| `@doc  "a\"b"~s{a#}~W{x}`     | 5.1 / 113.2 / 552.5    | 6.7 / 125.1 / 471.5      |
| `"""'`                        | 59.2 / 1232.0 / 6002.8 | 231.6 / 9590.9 / 70532.0 |
| `'''"`                        | 54.7 / 1468.3 / 5213.1 | 181.3 / 8949.5 / 71055.9 |
| `~s"""\\"`                    | 47.5 / 932.5 / 3703.5  | 106.3 / 4594.9 / 34186.5 |
| `~r"""'`                      | 24.8 / 458.4 / 1736.9  | 42.8 / 1723.1 / 12955.8  |
| `~s"""'` (4k / 16k only)      | 28.8 / 505.9           | 54.1 / 2533.7            |
| `~r'''"` (4k / 16k only)      | 20.4 / 335.4           | 35.6 / 1654.3            |
| `~s'''"""` (4k / 16k only)    | 13.4 / 251.2           | 31.3 / 1405.7            |
| `~r"""\""""'` (4k / 16k only) | 14.7 / 240.2           | 38.2 / 1700.8            |

The mechanism is a triple (string or sigil) whose lazy closer lies inside the next token, next to
a quote of the other kind, or a doc whose `"""` overlaps a triple string. Every greedy match
swallows a token that starts inside it, and the rematch retokenizes the rest of the line. In the
last two `@doc` rows, a comment opened inside a sigil or string runs to the end of the line and
is swallowed and re-found at every unit. The row `@doc  "a\"b"~s{a#}~W{x}` is the only one where
ours is about as slow as Prism (0.9–1.2x).

Hand-probed (unclosed openers, string and sigil openers mixed with comment openers, triples
mixed with single quotes, docs over strings), with the same tokens as Prism at 1, 2, 3, 7 and 300
repetitions. Quadratic in Prism and linear for us, in `growth` (ms at 4k / 16k / 64k):

| Unit                  | Ours             | Prism                |
| --------------------- | ---------------- | -------------------- |
| `~r(`                 | 8.5 / 8.2 / 31.3 | 9.6 / 129.1 / 1892.3 |
| `~s{`                 | 1.9 / 5.8 / 27.0 | 9.1 / 132.3 / 1880.2 |
| `~s(`                 | 1.1 / 7.8 / 28.6 | 7.3 / 96.0 / 1720.5  |
| `~s{#{a`              | 1.0 / 1.1 / 3.0  | 2.7 / 40.0 / 550.5   |
| `"#"`                 | 7.8 / 8.0 / 32.1 | 5.6 / 77.0 / 1306.5  |
| `'#'`                 | 1.3 / 6.9 / 35.1 | 5.1 / 81.7 / 1077.4  |
| `~r/#/`               | 0.6 / 1.8 / 8.2  | 1.1 / 13.7 / 208.5   |
| `~s{#}`               | 1.6 / 2.6 / 13.1 | 1.9 / 24.8 / 388.6   |
| `"#{"}`               | 0.9 / 3.7 / 16.1 | 3.3 / 44.6 / 676.7   |
| `"~r("`               | 0.8 / 3.6 / 17.1 | 3.4 / 51.3 / 876.6   |
| `~s{#a}h? (@docs "x"` | 1.4 / 5.1 / 23.8 | 0.8 / 7.5 / 112.2    |
| `~r(#`                | 0.6 / 2.8 / 12.1 | 4.0 / 65.5 / 1049.9  |
| `~s{#`                | 0.8 / 3.6 / 15.9 | 5.3 / 84.6 / 1475.7  |
| `"\"#`                | 2.2 / 5.0 / 35.0 | 4.7 / 62.5 / 949.3   |
| `'''~s{`              | 1.6 / 6.4 / 24.3 | 4.9 / 55.9 / 898.2   |
| `"@doc "`             | 0.8 / 2.9 / 12.7 | 2.2 / 30.4 / 469.2   |
| `~s{#{"}`             | 0.9 / 4.1 / 18.9 | 2.2 / 37.0 / 567.3   |
| `"~s{#{"}` (4k / 16k) | 2.9 / 6.1        | 341.3 / 24319.0      |

Linear in both: unclosed quotes, triples and docs (`"`, `'''`, `"\\\n`, `@doc "`, `@doc '''`,
`@doc "\\\n#"`), `#"`, `"#\n`, `~r("\n`, `~s<\n`, `@doc @doc "`, `"""#`, `'\''#`.

Also quadratic in both, the same mechanism in the reverse order or with other sigil letters
(found in review; ms at 4k / 16k / 32k, ours from the built package after the fix below, Prism's
at 4k / 16k as the reviewer measured):

| Unit     | Ours                  | Prism (4k / 16k) |
| -------- | --------------------- | ---------------- |
| `"'''`   | 49.6 / 715.7 / 3283.9 | 171.5 / 9343.4   |
| `'"""`   | 33.5 / 697.6 / 3216.8 | 172.6 / 9060.5   |
| `~S"""'` | 22.6 / 370.4 / 1814.1 | 52.9 / 2702.2    |
| `~c'''"` | 25.0 / 344.3 / 1787.0 | 55.7 / 2620.9    |

Tokens equal Prism's for each at 1, 2, 3, 7, 100 and 1,000 repetitions.

### Swallowed tokens

A cascade's swallowed tokens are quadratic in number, and the engine kept each one that has an
`inside` in its `pending` map until `finish` (only tokens still in the stream are tokenized
there). `"""'` repeated reached 1.3M entries at 16k characters (346 MB heap) and threw
`RangeError: Map maximum size exceeded` at 64k, where Prism succeeds (548 s, 75 MB). The engine
now drops a token from `pending` when a greedy match removes it (`removeRange`): its inside is
never tokenized anyway, so the tokens are the same. After the fix the largest map is about the
number of tokens (2,667 at 16k), and 64k takes 14.0 s with a 49 MB heap (10,668 tokens, as
Prism). `test/parity/elixir.test.ts` ("swallowed tokens are not kept") checks the largest `Map`
stays below the text's length for `"""'`, `'''"`, `~s"""'` and `"'''` at 16k (1.3M, 1.3M, 594k
and 1.3M without the fix).

## Speed

From the final `check-language` run (284 corpus files, 3.07M characters, after the
swallowed-token fix): warm ours 134.6 ms, Prism 100.6 ms (1.34x); cold ours 182.3 ms, Prism
139.5 ms. Before the fix: warm 146.6 against 108.7 (1.35x), cold 214.3 against 152.8.

## For a reviewer

- `doc` reads the whole text through `located` and maps results back to the fragment (see
  "Fragments and memos"). The equivalence argument is in its comment. The fragment-edge bugs
  are caught only by long random input.
- The four `doc`-based cascades and the triple/quote cascades stay quadratic, as in Prism. Ours
  is faster on all of them except `@doc  "a\"b"~s{a#}~W{x}` (roughly equal).
- `core/tokenize.ts` changed (shared engine): `removeRange` drops swallowed tokens from
  `pending` (see "Swallowed tokens"). It affects every language's cascades, memory only.
- Corpus: 170 files from Elixir 1.18.6's sources, 100 from elixir-ls 0.31.1, plus a few from
  nixpkgs, nvim plugins' test fixtures and a `mix.exs` mock. All are under 60 KB.
