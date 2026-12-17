# Tremor

`src/languages/tremor.ts`, from `prism-tremor.js` as Obsidian loads it (also `trickle` and
`troy`). No other component changes it and it has no hook. The effective grammar
(`scripts/dump-grammar.ts tremor 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment` (lookbehind), `interpolated-string` (greedy, lookbehind; inside: `interpolation`, whose
inside is `punctuation` and `expression`, and `string`), `extractor` (greedy, `i`; inside:
`regex` (lookbehind), `function`, `value`), `identifier` (greedy), `function`, `keyword`,
`boolean` (`i`), `number`, `pattern-punctuation` (alias `punctuation`), `operator`,
`punctuation`. No `m` or `u` flag anywhere. The only shared file that changed is `registry.ts`,
which is generated.

An interpolation's `expression` is `Prism.languages.tremor` itself (the object, assigned before
the string grammar is built), so interpolations nest without a fixed depth; ours points
`expression.inside` at the `tremor` grammar object the same way.

## Prism quirks reproduced

- **`comment`** (`(^|[^\\])(?:\/\*[\s\S]*?\*\/|(?:--|\/\/|#).*)`, not greedy): the same regex
  as SQL's. `#` starts a line comment, so `#{` outside a string is a comment, and so is the
  `#{` of a string whose opening quote didn't match (the string, greedy, only swallows it when it
  starts before it). An unclosed `/*` is no comment (and no line comment either: `/*` is not one
  of the line openers). Any character but a backslash before the opener, or the fragment's start;
  the lookbehind character must lie in the fragment.
- **`interpolated-string`**: the heredoc `"""…"""` is tried first, then `"…"` at the same quote,
  so an unclosed `"""` is the empty string `""` (and its third quote opens the next try).
  Every unit of either body has one way to match (`"(?!"")` and `#(?!\{)` are exclusive with the
  other units), so the body is a deterministic scan: the heredoc closes at the first `"""` its
  units reach (`""""` closes on the first three), the single-line string at the first `"`. The
  single-line string fails at a CR or LF but takes U+2028 and U+2029 (`[^"\\\r\n#]`), and
  `\` + CR LF is one unit (`\\(?:\r\n|[\s\S])`). A `#{` that isn't a whole interpolation fails
  the string (no unit takes a `#` before `{`). The lookbehind is the opening quote's previous
  character, not escape-aware: `\\"` opens no string.
- **Interpolation** (`#\{(?:[^"{}]|\{[^{}]*\}|"…")*\}`): one level of plain braces (`{a}` ok,
  `{a {b}}` fails at the second `{`), strings with escapes (a `}` or `{` inside them is text),
  line breaks allowed outside its strings. Inside the string token it is searched again without
  the escape context: in `"\#{x}"` the outer regex took `\#` as an escape, but the
  `interpolation` pattern finds `#{x}` in the token's text (and its `#{` punctuation). Its
  punctuation `^#\{|\}$` also matches `#{` at the start of the remaining fragment after the first
  one (`#{#{}}`: `#{`, then `#{` again, then `}`).
- **`extractor`** (`\b[a-z_]\w*\|…\|`, `i`, greedy): `\w*` takes the whole word run, so the run
  must end at the `|`; a run that starts with a digit has no `\b` inside it, so `1a|x|` is no
  extractor. `i` without `u` folds only ASCII (`RE|x|` is an extractor, `é|x|` isn't: `é` is no `\w`,
  so no word run ends at its `|`). The body takes
  U+2028 but not CR or LF, and `\` + CR LF is one unit. Inside, `regex` is `(^re)\|[\s\S]+`
  without `i`: only a lower-case `re|` gets the `regex` token (`RE|x|` gets `function` `RE` and
  `value`).
- **`function`** (`\b[a-z_]\w*(?=\s*(?:::\s*<|\())\b`, no `i`): a whole word run starting with a
  lower-case letter or `_`, before `(` or `::` + `<` (spaces, U+00A0 and line breaks allowed
  around `::`). `F(` is not a function; `foo::bar(` makes `bar` one, `foo` only before `::<`.
- **`number`**: no `i`, so `0B1` and `0X1` are no numbers. Inside a word run there is no `\b`,
  so only the longest fraction and exponent, or none, can end at one: `1.5x` is `1` (the fraction
  is given back to the `\b` before `.`), `1.5e3x` is `1`, `1e` is no number, `0b2` is none
  (`0b` needs `\b` after it, and `0` before `b` has none).
- **`operator`**: the word operators have `\b` only after them: `band` gives `and`, `nota` no
  `not`.
- **`::`** is punctuation before `:`; `%` before `(`, `{` or `[` is `pattern-punctuation`.

## Planted bugs (recipe step 5)

Each was planted on its own in a saved copy of the module (`cp`) and restored with `cp`
afterwards. Every one is caught:

| Bug                                                                         | Failed tests |
| --------------------------------------------------------------------------- | ------------ |
| number: a fraction that can't end at `\b` isn't given back (backtracking)   | 5            |
| string: the lookbehind character may lie before `from` (lookbehind edge)    | 5            |
| `\` + CR LF taken as `\` + CR (escape rule)                                 | 7            |
| extractor: name starts with a lower-case letter only, no `i` (case folding) | 5            |
| single-line string fails at U+2028 (line terminator)                        | 5            |
| heredoc: `"(?!"")` read as `"(?!")`                                         | 5            |
| interpolation: a nested `{…}` may hold a `{`                                | 6            |
| memo: heredoc and single-line string share one memo                         | 2            |
| memo: extractor and single-line string share one memo                       | 2            |
| memo: interpolation and heredoc share one memo                              | 1 (\*)       |
| memo: an interpolation's string and the single-line string share one memo   | 1 (\*)       |

(\*) Caught only by the "scans share positions" test in `test/parity/tremor.test.ts`: long runs
that two kinds of scan step over at the same positions. The second needs a U+2028 after the
`#{`: otherwise the `#{` starts a line comment that covers the inner string's quote, and that
quote can't start a string of its own.

One plant survived and is equivalent: **dropping `inFragment` in `interpolationEnd`** (taking a
scan's end on the whole text as the fragment's). `interpolation` is the first pattern of the
string token's grammar, so every fragment it sees runs to the end of the token's text: an end
past the fragment can't happen.

## Growth

Linear where Prism is quadratic (in `test/parity/tremor.test.ts` as `growth()` cases; 16k →
64k characters, ours / Prism):

| Unit       | Ours          | Prism         | Why Prism is quadratic                                          |
| ---------- | ------------- | ------------- | --------------------------------------------------------------- |
| `` `""" `` | 6.2 → 30.1 ms | 23.6 → 305 ms | each `"""`'s heredoc scan runs to the end of the text and fails |
| `/*"`      | 4.9 → 24.5 ms | 38.9 → 528 ms | each `"` (after `*`) scans a string to the end of the text      |

(At 256k: 106 against 4,899 ms and 145 against 7,265 ms.)

**Quadratic in both (Prism's own rematch cascade)**, from the growth search and by hand: an
extractor or an identifier that swallows part of a string or of each other. In `a|"|` repeated the
strings are found first (`"|a|"`), then the extractor `a|"|` at the start swallows half of the
first string; the rematch moves every string after it (`"|a|"` now starts one quote later), and
the next extractor does it again, a cascade over the rest of the text for each extractor.
`` a|` `` and `` `a| `` do the same between extractors and identifiers. Ours replays the cascades
(the engine is Prism's algorithm), as a loop, and is as fast or faster than Prism:

| Unit (4k → 16k)       | Ours            | Prism            |
| --------------------- | --------------- | ---------------- |
| `a\|"\|`              | 24.7x, 3,630 ms | 24.5x, 5,465 ms  |
| `a\|"\|}`             | 20.7x, 1,649 ms | 18.4x, 1,898 ms  |
| `a\|"\|x"a        b"` | 12.0x, 1,407 ms | 19.3x, 1,595 ms  |
| `\\a\|"\|`            | 11.3x, 1,055 ms | 19.0x, 1,477 ms  |
| `a\|"\|patch"\\\r\n"` | 15.4x, 646 ms   | 22.2x, 1,015 ms  |
| `wherea\|"\|`         | 18.4x, 625 ms   | 18.2x, 708 ms    |
| `a\|"\|define`        | 15.0x, 369 ms   | 16.7x, 440 ms    |
| `` a\|` ``            | 20.7x, 2,316 ms | 40.4x, 13,726 ms |
| `` `a\| ``            | 25.9x, 1,769 ms | 45.2x, 14,232 ms |

(Times are for the 16k text.) These are not `growth()` cases (ours is quadratic). Making them
linear needs a single-pass stage that computes where the cascades leave the tokens.

Other mixes probed by hand at 4k and 16k (and 64k, 256k where the small sizes were noisy), linear
in ours: `""""`, `"""x"`, `"""#{`, `"#{`, `"#{"`, `"#{{`, `""""#{`, `"""` + backtick, backtick +
`"`, `"` + backtick, `a|"`, `"a|`, `"/*`, `/*"`, `"#`, `#"`, `"--`, `"""a|`, `a|"""`, `"#{ "`,
`\"""`, `"\` + LF, `"#{"` + LF, `"#{"a"`, `{"#{`, `a|\`, `"""#{"`, `#{"""`, `"""/*`, `f("`,
`x::"`, `%{"`, `"#{ {a}`, `a|\\`, `"""\"`, `"""x`, `"x\\`, `a|x` + LF, `re|`, `"#{"#{`.
Some of them (`"#{{`, `"x\\`, `"#{"#{`) are a few times slower than Prism in absolute terms
(4.5 against 0.5 ms at 64k): one failed scan per quote, each with the memo's bookkeeping, where
Prism's regex fails natively. Still linear.

## Speed

From `check-language` (72 real files, 116,754 characters): warm ours 11.9 ms, Prism 7.7 ms
(ratio 1.55); cold 69.5 ms against 27.3 ms (an earlier run: warm 9.9 against 8.2 ms, ratio
1.21; cold 46.2 against 18.6 ms). The last run's growth search found the same seven `a|"|`
cascades as the table above, ours 16.5x to 22.9x and Prism 14.6x to 29.0x per 4x.

## Corpus

No `.tremor`, `.troy` or `.trickle` files on this machine (`/nix/store`, `/usr/share`, `~`), so
there is no `test/corpus/tremor.txt`, and RosettaCode has no Tremor. The real files are the 60
listed in `test/corpus/github.json` and Prism's fixtures (72 in all). Only 29 of the 60 are
Tremor (from `tremor-rs/tremor-runtime`, `tremor-bot` and `tremor-www`); the others are files
GitHub's search found by extension (Mednafen's Tremor decoder licence files, Makefiles and
property files named `*.troy`). They still test parity, on less Tremor.

## For a reviewer

- `extractor` searches from each `|` backwards over the word run before it; leftmost order holds
  because the run before a later `|` starts after an earlier `|`.
- The string, heredoc, interpolation, interpolation-string and extractor scans are memoized,
  each under its own name; the three string-like ones on the text a fragment is part of
  (`located`), the extractor's on the whole text it always gets (it is greedy).
