# Python

`src/languages/python.ts`: prism-python.js as Obsidian loads it (no other component modifies
it; `dump-grammar.ts python 3` gives the file's patterns unchanged). Names: `python`, `py`.
An f-string's interpolation is tokenized with Python itself (`rest: python` inside
`interpolation`), as in Prism; the parity suite stops at that `rest` (Python's own suite).

## Prism quirks reproduced

- **String prefixes have no `\b`**: `elif'x'` gives `eli` + a `string-interpolation` `f'x'`;
  `ub'x'` gives `u` + `b'x'`. The prefix alternatives are tried in the regex's order
  (`[rub]`, then `br`/`rb`, then none; `f`, `fr`, `rf`), ASCII-only case folding (`/i` without
  `u`: `ſ` and `K` don't fold to `s`/`k`).
- **An unclosed f-triple falls back to a one-line string**: `f"""abc` (no closing `"""`) is
  `f""` (an empty one-line f-string) followed by `"abc`. Likewise `"""abc` unclosed: the
  `string` pattern takes `""`.
- **One-line string bodies**: `[^\\\r\n]` lets U+2028/U+2029 into the body, but `\\.` does not
  take a backslash before any line terminator (U+2028 included), so `'a\` + U+2028 is unclosed.
- **Numbers back off to before the `.`**: `1.e5x`, `1.jx`, `1.5x`, `1._5` are each the number
  `1` (the whole decimal is followed by a word character; dropping the fraction leaves `.` after
  it, where `(?!\w)` holds). Without a fraction there is no back-off (`1ex`, `12_3x`: no number).
  `0b12`, `0x1g`: the based alternative fails its `\b`, and the decimal one fails on the letter.
- **Interpolation braces**: the opening `{` is the last of an odd run of `{` (the
  `(?:\{\{)*` lookbehind can't give back usefully); an even run opens nothing. Bodies nest two
  levels of `{…}`; a third level fails the whole interpolation.
- **`format-spec` / `conversion-option`** are anchored to the end of the interpolation's text
  (`$` without `m`), so they only ever match once, at the end.
- **`_` keyword**: `_(?=\s*:)` is tried before the words, at a word start (`case _:`).
- **`decorator`**: `^` with `m` holds after U+2028/U+2029 too; only tabs and spaces may come
  before the `@` on its line, and the lookbehind (the line start) must be at `from` or later.
- **`function`**: `^` (no `m`) is the start of the fragment, so `def f(` right after a token
  is a function even without a space before `def` (`"x"def f(`), while `xdef f(` is not; the
  `(` may be on a later line (`\s*`).

## Planted bugs (recipe step 5)

Each was planted alone, the suite run, the file restored:

| Bug                                                                               | Caught by                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------ |
| backtracking: no back-off to before the `.` (`1.e5x`)                             | `number[0]`, tokens on random input                    |
| lookbehind: comment `#` found at `from` (lookbehind character before `from`)      | `comment[0]`, tokens on random input                   |
| escape: backslash before U+2028 accepted (only `\r`/`\n` checked)                 | `string-interpolation[0]`, `string[0]`, random tokens  |
| line terminator: body stopped at U+2028 (`isLineTerminator` instead of `\r`/`\n`) | `string-interpolation[0]`, `string[0]`, random tokens  |
| case folding: `[rub]` prefix case-sensitive                                       | `triple-quoted-string[0]`, `string[0]`, tokens, corpus |
| any run of `{` opens an interpolation (not only odd ones)                         | `interpolation[0]`, tokens on random input and corpus  |
| decorator lookbehind (line start) allowed before `from`                           | `decorator[0]`                                         |
| unclosed f-triple doesn't fall back to a one-line string                          | `string-interpolation[0]`, tokens, corpus              |
| exponent sign `-` not accepted                                                    | `number[0]`, tokens, corpus                            |
| `format-spec`'s `:` allowed before `from`                                         | `format-spec[0]`                                       |

A review planted twelve more; three survived and now fail the suite:

- `_(?=\s*:)` skipping only spaces and tabs: caught by `keyword[0]` and tokens, since the pieces
  `"_\n:"`, `"_\u00a0:"`, `"_\u2028:"` were added (before, only `"_ :"`, `"_:"`, `"case _:"`).
- `def[ \t]+` widened to `\s+`: caught by `function[0]` and tokens with the pieces `"def\nf("`,
  `"def\u00a0f("`, `"def\u2028f ("` (before, a line break only came between the name and `(`).
- one memo shared by both quotes' string bodies (`"python-q"`): caught only by the long random
  input test (`python.test.ts`, texts of 256 characters and more, with 70-130 character runs
  and string bodies). The text index exists only on texts of 256 characters or more and a scan
  is memoized only past 64 steps; the suite's random inputs (at most 32 short pieces) hardly
  ever reach either, so memoized paths were tested only by the corpus.

## Growth

`scripts/growth.ts python 8 400`: 0 of 692 inputs grow faster than 8x. Its random pairs miss
the quadratic cascades below (found by review).

Found and fixed (in `test/parity/python.test.ts`): the string patterns jumped to the next quote
of either kind with `indexOf`, re-run for each greedy search; with one kind of quote absent from
the text, every search crossed the rest of it. At 64k → 256k characters (ours, before → after
the fix): `'\\'` repeated 6.8 → 74 ms (10.9x) became 9.1 → 44 ms (4.9x); `'''a'` 12.4 → 122 ms
(9.9x) became 13.6 → 63 ms (4.7x); `"#` 15.2 → 111 ms (7.3x) became 17.7 → 88 ms (5.0x). The
next quote is now a lookup (`nextOccurrence`). These were under 8x at the gate's 4k → 16k and
the test's 16k → 64k sizes (6.6x–6.9x), so the growth search did not flag them; the cases are
kept as regression tests.

Prism is quadratic where ours is linear: `'#'` repeated (each string swallows a comment and
the rematch runs the comment pattern over the rest): 16k → 64k characters, Prism 78 → 1246 ms
(15.9x), ours 2.4 → 15.7 ms. Same for `"#` (Prism 60 → 935 ms) and `'''a'` (Prism 12 → 173 ms).

One-line string bodies are memoized per quote (`memoized`), unclosed triple strings look up the
closing triple (`nextOccurrence`), comments look up the line end.

### Known quadratic inputs: Prism's rematch cascades

A one-line string pattern swallows the triple string that starts after its quote, and the
rematch re-runs the triple pattern (and the f-string pattern) from there: each triple match
swallows the next token, whose rest the next triple match swallows, and so on to the end of the
text. Every string match in the text starts a new cascade, so the work is quadratic in Prism's
algorithm itself; the tokens differ after each cascade (the triples' phase alternates), so the
engine, which runs Prism's algorithm step for step, has to run them too. Each step is a
constant-time lookup in ours (`nextOccurrence`, memoized bodies); avoiding the cascades would
need a single-pass Python first stage (like `src/fast/javascript.ts`) that reproduces their
result. Measured (best of 3, a busy machine; tokens identical):

| Input repeated | 4k chars: ours / Prism | 16k chars: ours / Prism |
| -------------- | ---------------------- | ----------------------- |
| `f'''{'`       | 187 / 117 ms           | 2952 / 5073 ms          |
| `'''"`         | 43 / 119 ms            | 755 / 6396 ms           |
| `'''a"`        | 28 / 74 ms             | 488 / 4191 ms           |

Variants behave alike: `"'''`, `"""'`, `'''"x`, `f'''"`, `"""'a`, `'''''"`. Each f-string match in
the cascade also tokenizes its inside again, which makes `f'''{'` the slowest (at 4k ours was
slower than Prism in this run, 87.5 vs 135 ms in the review's). `python.test.ts` checks the
tokens of all nine at 1, 2, 5 and 300 repeats, and that ours is faster than Prism at 8k
characters for `f'''{'` and `'''"`.

## Speed

`check-language.ts python` (260 corpus files, 3.6M characters):

```
{"language":"python","files":260,"chars":3623145,"coldMs":{"ours":197.1,"prism":115.8},"warmMs":{"ours":142.8,"prism":90.1},"warmRatio":1.59}
```

Within 2x of Prism warm; not profiled further.

## For a reviewer

- `interpolation`'s body scan is not memoized: it runs inside one f-string token's text, and
  each nested `{…}` that a failed outer scan passes over is itself a valid start that matches,
  so repeated long scans did not show up in growth probes (`f"{a`, `f'{a{b `, `f"{{{`: linear).
- `class-name`, `number` and `operator` scan character by character (no jump table); fine for
  speed at 1.59x.
