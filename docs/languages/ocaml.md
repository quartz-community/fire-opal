# ocaml

`src/languages/ocaml.ts`: prism-ocaml.js as Obsidian loads it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts ocaml 3`) is prismjs 1.30.0's
file. Prism knows it only as `ocaml`. It requires no other language and has no inside grammars.
Greedy: `comment`, `char`, `string[0]` and `string[1]`. No shared file changed apart from
`registry.ts` (generated).

## Prism quirks reproduced

- `comment` (greedy) `\(\*[\s\S]*?\*\)`: closed by the first `*)` after the `(*`, so nesting is
  not understood (`(* a (* b *) c *)` ends at the first `*)`), and `(*)` is no comment (the `*)`
  overlaps the opener). Unclosed, it is nothing: and since no `*)` follows that `(*`, none
  follows a later one either (the matcher stops searching).
- `char` (greedy, `i`) `'(?:[^\\\r\n']|\\(?:.|[ox]?[0-9a-f]{1,3}))'`:
  - one character that is not `\`, `\r`, `\n` or `'`: U+2028, U+2029 and a non-ASCII letter are
    fine (`'é'`, `'⏎'` with U+2028).
  - after `\`, `.` is tried first (any character but a line terminator, `'` included: `'\''`),
    then `[ox]?` and one to three hex digits. Only the longest hex run can be followed by the
    closing `'` (a shorter one leaves a hex digit where the `'` is needed), so `'\ffff'` is
    none; `'\o12'` comes from the second branch after `.` fails. `[ox]` and the hex digits fold
    ASCII case only (`'\X4f'`, `'\O17'`); `'\xg'` is none, `'\x'` is (`.` = `x`).
  - after `\`, a line terminator is no `.` (U+2028 too): `'\⏎'` is no char.
- `string[0]` (greedy) `"(?:\\(?:[\s\S]|\r\n)|[^\\\r\n"])*"`: `\` takes any one character; a
  `\` before `\r\n` takes both (the regex first takes `\r` alone, then the `\n` fits no unit, and
  it backtracks into the `\r\n` branch). An unescaped `\r` or `\n` ends the attempt (no match at
  that `"`; the search moves to the next `"`), U+2028 and U+2029 don't. The scan has no choices,
  so it is memoized per position (`ocaml-string`) on the text a fragment is part of.
- `string[1]` (greedy) `\{([a-z_]*)\|[\s\S]*?\|\1\}` (no `i`): the id is the whole run of
  `[a-z_]` after `{` (a shorter one leaves a letter where `|` is needed), so `{Ab|x|Ab}` and
  `{a1|x|a1}` are no quoted strings; `{||}` is one, `{|}` is not. Closed by the first `|id}`,
  found by lookup in a table of every closer of the text by id (`closers`, one pass: a `|`
  starts at most one closer, the one whose id is the whole `[a-z_]` run after it). A table per
  needle (`nextOccurrence` of `|id}`) scanned the whole text once per distinct id, quadratic on
  unclosed `{aaa|{baa|{caa|…` (64k characters: 728 ms against Prism's 283 ms; now 6.6 ms).
- `number`, three patterns (`i`), each needing `\b` before the first digit:
  - `[0]` `0b[01][01_]*` / `0o[0-7][0-7_]*` then `\b`: the run must end at a non-word character
    (`0b12`, `0o78` are none; nothing inside the word either).
  - `[1]` hex and `[2]` decimal: mantissa, optional `.` fraction, optional `p` / `e` exponent,
    then `(?!\w)`. When the lookahead fails, the regex backtracks to the number without its
    fraction (the `.` after it is no word character): `1.5x` gives `1`, `1.5e3x` gives `1`,
    `0x1.8g` gives `0x1`, `0x1.p` gives `0x1`; without a fraction there is nothing to give back
    (`1e5x`, `1ex`, `0x1pz` are none). `1e+` gives nothing at `1`. `0X`, `0B`, `0O`, `E`, `P`
    fold (ASCII only).
- `directive` `\B#\w+`, `label` `\B~\w+`, `type-variable` `\B'\w+`: the sigil is no word
  character, so `\B` means no word character before it (`x#y`, `a~b`, `x'` have none). The
  character before is read even before `from` (the regex's `lastIndex` semantics); at a
  fragment's start there is none. `variant` `` `\w+ `` has no `\B`.
- `keyword`, `boolean`, `operator`'s word operators: whole words (`do` fails at `done`, which
  then matches; `mod_` and `ord` hold no operator).
- `operator-like-punctuation` `\[[<>|]|[>|]\]|\{<|>\}`, then `operator`: `.` + `.`/`~`, `:` +
  `=`/`>`, a symbol from `=<>@^|&+-*/$%!?~` and every symbol after it from
  `!$%&*+-./:<=>?@^|~` (so `|>`, `->`, `+.`, `>>=` are one token; a lone `.` or `:` is
  punctuation).
- `punctuation` `;;|::|[(){}\[\].,:;#]|\b_\b`: `_` only alone (no word character on either
  side).

## Planted bugs

Each bug was planted alone in a copy of `ocaml.ts`, the suite (`test/parity/ocaml.test.ts`) run,
and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                                   | Caught by                                                 |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| number: no backtracking to the number without its fraction (`1.5x` → none; backtrack) | `number[1]`, `number[2]`, random tokens (all kinds)       |
| directive/label/type-variable: character before `from` ignored for `\B` (lookbehind)  | `directive[0]`, `label[0]`, `type-variable[0]`            |
| string: `\` before `\r\n` takes only `\r` (escape rule)                               | `string[0]`, random tokens (all kinds)                    |
| char: `[ox]` after `\` not folded (`'\X4f'`; case folding)                            | `char[0]`, random tokens (all kinds)                      |
| string: U+2028/U+2029 end the string like `\n` (line-terminator rule)                 | `string[0]`, random tokens (all kinds)                    |
| char: `\` before `\r` or U+2028 taken by `.` (line-terminator rule)                   | `char[0]`, random tokens (all kinds)                      |
| quoted string: id folds case (`{Ab\|x\|Ab}`; case folding)                            | `string[1]`, random tokens (all kinds)                    |
| string scan not memoized (memo handle → `() => undefined`)                            | growth: unclosed strings with escaped quotes (17x for 4x) |
| quoted string: closer looked up per id again (`nextOccurrence` of `\|id}`)            | growth: unclosed quoted strings with distinct ids (15x)   |

A reviewer planted nine more (char's `.` after `\` taking U+2029, `1e_5`, `0b12` without the
trailing `\b`, the quoted string's close searched from the `{`'s bar, `:` dropped from the
operator's continuation, the comment's close searched from `q + 1`, `0x1pa`, a `\B` before the
variant's backtick, and the one below): eight were caught. The survivor is equivalent:

- string: the fragment bound in `stringEnd` (`e <= offset + text.length`) removed. Greedy
  matchers are only called on the whole text (offset 0, and an end is never past it), and the
  matcher comparison calls them outside a tokenize (`located` gives the text itself). The bound
  is kept so that the matcher stays right if it is ever called on a fragment; `nextCloser` has
  the same bound for the same reason.

The lookbehind bug only shows in the matcher comparison: these patterns aren't greedy, so the
engine calls them from the start of a fragment, where there is no character before `from`.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) reported one input of 694:
`\t{q|ab ab … ^^` (an unclosed quoted string with a long body), ours 9.3x at 5 ms. Measured again
(4k / 16k / 64k characters, ms): ours 1.5 / 1.2 / 4.9, Prism 0.2 / 1.0 / 11.1. It is linear: the
search's 5 ms runs are timer and GC noise. The final run reports 0 of 694 (after the review: 0 of 701).

Probed by hand (all pairs and triples of `'`, `"`, `(*`, `*)`, `{a|`, `|a}`, `'a'`, `\`, `'\'`,
`{|`, `|}`, `\"`, `'\`, `#`, `~`, `` ` ``, a letter, a space and a line break, repeated to 2k and
8k characters; then the suspicious ones at 4k / 16k / 64k, and up to 1M for ours). Where Prism is
quadratic and ours linear, the unit is in `test/parity/ocaml.test.ts` (`growth`). Times in ms
(ours from `dist`, best of three):

| Unit     | Prism 4k / 16k / 64k | Ours 4k / 16k / 64k |
| -------- | -------------------- | ------------------- |
| `{a\|`   | 2.5 / 38.6 / 607.6   | 1.1 / 2.1 / 14.0    |
| `{a\|"`  | 1.7 / 22.9 / 417.6   | 0.5 / 2.1 / 9.5     |
| `{a\|(*` | 1.8 / 27.0 / 423.8   | 0.5 / 1.6 / 9.9     |
| `(*"`    | 1.2 / 18.1 / 289.8   | 0.3 / 1.3 / 6.3     |
| `"(*`    | 1.2 / 16.2 / 282.7   | 0.3 / 1.4 / 7.2     |
| `"\`     | 6.2 / 84.4 / 1401.3  | 2.9 / 5.4 / 22.0    |

The causes: an unclosed `{a|` (or `(*`) makes Prism's lazy body scan to the end of the text at
each opener (ours looks the closer up), and a line of escaped quotes (`"\"\"\…`) makes Prism's
greedy string scan to the end from each `"` (ours: `stringEnd` memoized on the whole text).

Found in review: unclosed quoted strings with distinct ids (`{aaa|{baa|{caa|…`, not a repeated
unit, so a test of its own in `ocaml.test.ts`). Prism 4k / 16k / 64k: 1.9 / 18.2 / 288.5; ours
before the closer table 4.1 / 47.1 / 728.5, after 1.3 / 1.7 / 6.6 (`{xyz| x ` likewise: Prism
149 ms at 64k, ours 5.3). Other units the reviewer probed (`'''"`, `(*(*`, `{a|{b|`, `'\`,
`"(*"*)`, `|}{|`, `0x1.`, `{a||b}`, U+2028 before `"` and more) are linear for ours.

### Rematch cascades (Prism's own, recorded)

Greedy patterns that overlap each other's matches by one character set off a cascade in Prism's
algorithm: each match swallows the next token, the earlier greedy types are tried again on the
rest, which shifts every later token by one. Prism is about cubic on these, ours (the same
algorithm, with the engine's bounded rematch) about quadratic, and the tokens are identical
(compared at 1, 2, 3, 7 and 120 repetitions). Fixing them needs a single-pass stage that
reproduces the cascade's result, as for JSON's `/*/*"a`. Times in ms:

| Unit        | Prism 2k / 4k / 8k    | Ours 2k / 4k / 8k   |
| ----------- | --------------------- | ------------------- |
| `'"`        | 26.7 / 149.6 / 1097.6 | 15.9 / 55.7 / 251.0 |
| `"\|}{\|`   | 25.3 / 170.9 / 1257.3 | 7.8 / 32.1 / 144.3  |
| `{\|"\|}`   | 29.3 / 183.0 / 1234.0 | 8.9 / 35.9 / 150.1  |
| `{a\|"\|a}` | 15.2 / 86.8 / 626.1   | 4.6 / 19.2 / 69.8   |
| `'a'"'\'`   | 6.4 / 42.2 / 271.5    | 4.0 / 16.5 / 78.5   |

Measured again after review (ms, ours / Prism, 2k / 4k / 8k): `{|"|}'` 5.7 / 18.8, 21.1 /
122.3, 86.3 / 900.0 (16k, the reviewer's run: 405.6 / 8,565.9); `'"` 12.1 / 24.9, 52.7 / 148.1, 220.0 / 975.3.

(`'"` repeated: the chars `'"'` and the strings `"'"` overlap by one quote; `"|}{|` and the like:
strings and quoted strings `{|"|}` overlap the same way.) Also seen in the search with the same
cause: `"'`, `"|a}{a|`, `|a}{a|"`, `"'\''a'`, `'\''a'"`, and (from the review) `{|"|}'`.

## Speed

`check-language` on 343 real files (747,576 characters): warm ours 40.6 ms, Prism 25.0 ms (ratio
1.62); cold ours 98.6 ms, Prism 43.7 ms. An earlier run: warm 42.9 / 24.9 ms (1.72). After the
review (closer table): warm 35.3 / 22.6 ms (1.56), cold 102.4 / 49.3 ms.

## For a reviewer

- `test/corpus/ocaml.txt` lists OCaml 5.4.1's standard library (`/nix/store/…-ocaml-5.4.1`), the
  `re` library and three editor test samples (61 present here); with 270 of RosettaCode's 1,079
  solutions (spread over its tasks) and Prism's 12 fixtures that is 343 files. No GitHub files are listed for ocaml in
  `test/corpus/github.json`.
- The `\b` / `\B` checks read the character before `from` (as the regexes do with `lastIndex`):
  correct for the matcher comparison, and invisible in tokenizing (non-greedy patterns get
  fragments).
