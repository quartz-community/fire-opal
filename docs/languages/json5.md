# json5

`src/languages/json5.ts`: prism-json5.js as Obsidian loads it. It extends JSON
(`Prism.languages.extend("json", ...)`), replacing `property` (now two patterns), `string` and
`number`. No other component modifies it, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts json5 3`) is prismjs 1.30.0's file. Prism knows it only as `json5`.

## Reused from JSON

`comment[0]`, `punctuation[0]`, `operator[0]`, `boolean[0]` and `null[0]` are JSON's patterns
(`extend` copies them), so `json5.ts` uses JSON's pattern objects (`json.comment`, …) as they
are. Nothing in either grammar has an `inside` grammar, so nothing is shared beyond the patterns.
No other file changed apart from `registry.ts` (generated); `json.ts` needed no export.

## Prism quirks reproduced

- **Strings** (`("|')(?:\\(?:\r\n?|\n|.)|(?!\1)[^\\\r\n])*\1`, greedy, `property[0]` and
  `string`): either quote, the other one plain inside. A backslash takes a line break (`\r\n`,
  `\r`, `\n`: line continuations) or any character `.` takes, so a backslash before U+2028 or
  U+2029 ends the string unmatched, while a plain U+2028 inside a string is fine (only `\r` and
  `\n` end it). No iteration of the loop ends right before a quote it could close on, so the
  regex never gains by giving back: the first stop decides.
- **No `(?!\s*:)` on `string`** (JSON has it): a quoted string before a colon is a `property`
  only because `property[0]` comes first; where `property[0]` skips it (it starts inside a token
  by then), `string` takes it.
- **Unquoted names** (`property[1]`, alias `unquoted`, not greedy): `(?!\s)[_$a-zA-Z\xA0-\uFFFF]`
  then `(?!\s)[$\w\xA0-\uFFFF]*`, before `\s*:`. The loop can't give back onto a space or a `:`,
  so a match is a whole run of name characters right before `\s*:`, from its first character that
  can start a name (`1a:` gives `a`, `é:` gives `é`, U+00A0 or U+3000 before the colon are
  spaces, not name characters). Matched from colon to colon.
- **Numbers**: `[+-]?\b(?:NaN|Infinity|0x[a-fA-F\d]+)\b` first, then
  `[+-]?(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[eE][+-]?\d+\b)?`. A sign takes `\b`/`\B` with it (a sign
  is no word character: `a+1` gives `+1`, `a+.5` gives `+.5`), without one the number needs no
  word character before it (`a1`, `a.5` give `5`). `0x` is case-sensitive (`0X1` gives `0`),
  `0xg` gives `0`, `NaNx` and `Infinityx` give nothing. The trailing `\b` is only on the
  exponent, which is optional: `5e5x` gives `5`, `1.` and `1.e5` are numbers, `2e+` gives `2`.

## Planted bugs

Each bug was planted alone in a copy of `json5.ts`, the suite (`test/parity/json5.test.ts`) run,
and the file restored from the copy (`cp`). All were caught by the pattern comparison, and by
tokens on random input (plain, other whitespace, long):

| Bug                                                                       | Caught by                                 |
| ------------------------------------------------------------------------- | ----------------------------------------- |
| escape rule: a backslash takes U+2028 / U+2029 (`.` doesn't)              | `property[0]`, `string[0]`, random tokens |
| line terminator: a plain U+2028 ends a string (only `\r` `\n` do)         | `property[0]`, `string[0]`, random tokens |
| backtracking: exponent accepted without its trailing `\b` (`5e5x`)        | `number[0]`, random tokens                |
| boundary edge: `\B` before `.` ignored (`a.5` as `.5`)                    | `number[0]`, random tokens                |
| a sign not taken before `NaN` / `Infinity` / hex (alternative order)      | `number[0]`, random tokens, real files    |
| unquoted name may start with a digit (`isIdPart` for the first character) | `property[1]`, random tokens              |
| unquoted name takes U+00A0 (a space for `(?!\s)`)                         | `property[1]`, random tokens              |
| the nearby-quote fast path finds only `"`                                 | `property[0]`, `string[0]`, random tokens |

The reviewer's plants, all caught now:

| Bug                                                     | Caught by                                             |
| ------------------------------------------------------- | ----------------------------------------------------- |
| a backslash before a CR without LF ends the string      | `property[0]`, `string[0]`, random tokens (all three) |
| `colonAfter` takes only ASCII spaces for `\s`           | `property[0]`, random tokens (all three)              |
| the unquoted name's walk-back goes past `from`          | `property[1]`                                         |
| `property[0]` and `string` share one `firstString` memo | random and long random tokens (the long pieces)       |
| both quote kinds share one body memo                    | random tokens (all three; the long pieces)            |
| exponent sign: only `+`                                 | `number[0]`, random tokens, real files                |
| `0X` accepted as hex                                    | `number[0]`, random tokens                            |
| the memoized branch of `firstString` ignores `accept`   | `property[0]`, random tokens, real files              |

The two shared-memo plants survived at first (no input reached a memo hit, see "For a
reviewer"); the long pieces were added for them, and each plant was confirmed caught with them
(and the suite green without it).

An equivalent change survives, as it should: accepting a backslash at the very end of the text
as an escape (the next step is past the end, which fails the same way).

## Growth

The growth search (`scripts/check-language.ts json5`) flagged twelve inputs at 4k → 16k
characters (ours 10x to 35x at ~20 ms: warm-up and noise at that size). Probed at 16k / 64k /
256k / 1M they are linear (e.g. `:1a` 47 / 165 / 551 ms at 64k / 256k / 1M, `]2e+` 12 / 70 /
330, `$k:` 19 / 91 / 433); in `test/parity/json5.test.ts` (`growth`), with `a` repeated (Prism's
unquoted `property` retries a long name from every character: Prism 65 ms at 4k, 1044 ms at 16k;
ours 0.4 ms) and `"\` repeated (Prism 35 / 445 ms at 4k / 16k, ours 3.8 / 13).

Probed by hand (ms, best of three; Prism at 4k and 16k only; the machine was under load from
other jobs, so the two columns of a row were measured in the same process, alternating):

| Unit repeated | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------------- | ------------------- | -------------- |
| `/*/*"a`      | 36 / 634 / 6798     | 616 / 24242    |
| `/*/*'a`      | 20 / 273 / 13032    | 299 / 18097    |
| `*/*"`        | 80 / 1700 / 38027   | 1536 / 57546   |
| `*/*'`        | 179 / 1795 / 10328  | 2153 / 35267   |
| `"/*/'`       | 19 / 328 / 7208     | 633 / 44808    |
| `'/*/"`       | 21 / 421 / 7650     | 755 / 42142    |
| `'a":`        | 68 / 604 (was 704)  | 44 / 751       |
| `"a':`        | 90 / 511 (was 1123) | 31 / 600       |

The rows for `'a":` and `"a':` came from one run each on a loaded machine; a reviewer's
alternating best-of-three gave `'a":` ours 322 / 1344 ms, Prism 247 / 1011 ms at 16k / 32k
(1.33x), and a re-run here 1.2x to 1.4x at 8k / 16k / 32k. Three more units of the same family
(found in review, not by the growth search), ours / Prism in ms, same process, alternating, best
of three:

| Unit repeated | 8k        | 16k        | 32k         |
| ------------- | --------- | ---------- | ----------- |
| `'":'`        | 236 / 171 | 1061 / 745 | 4259 / 3040 |
| `"':"`        | 245 / 179 | 989 / 726  | 4080 / 3019 |
| `'a\` LF `":` | 43 / 27   | 168 / 111  | 690 / 460   |

(`'":'` alone: 29 s at 64k.) A re-run here, under heavier load, gave ratios 1.3x to 1.6x.

- `/*/*"a`, `*/*"`, `"/*/'` and their other-quote forms: Prism's own rematch cascades (JSON's
  `/*/*"a` family, see AGENTS.md "Known cases"): a greedy comment swallows a string that ends
  inside the next unit, the rematch finds a string reaching into the unit after, and so on.
  Prism is worse than quadratic on these (16x to 70x per 4x); ours is quadratic and 15x to 100x
  faster. The engine replays Prism's algorithm, so the time is in `matchGrammar` and the
  garbage collector. Recorded, with a test that the tokens are Prism's (no timing test).
- `'a":` and `"a':`: a cascade of JSON5's own. `'a":'` is a string, `":'a"` a property (before
  the next `:`); `property[0]` finds every property first, then `string` matches `'a":'`, which
  starts in text and swallows the property it overlaps, and the rematch runs `property` over the
  rest of the line again: 1.3M `property` calls at 16k characters, the same calls Prism makes.
  The first version of the matchers was 2.6x slower than Prism here (each call: two occurrence
  lookups and two memoized scans); the quote search and the string scan now run directly for
  their first 32 characters and four quotes before going on to lookups and memos, which brought
  it from 2.6x to 1.2x to 1.4x Prism's time. Quadratic in both; in the cascade test.
- `'":'`, `"':"` and `'a\` LF `":` (and `"a\` LF `':`): the same cascade. In `'":'` repeated,
  `":'"` before each `:` is a property and `'":'` a string that swallows it; in `'a\` LF `":`
  the line continuation carries the single-quoted string onto the next line. `'":'` is the worst
  unit found: 1.4x to 1.6x Prism's time, quadratic in both. A profile of the built package
  (`'":'` at 16k) puts 40% in the engine's `matchGrammar`, 25% in the garbage collector (the
  engine's lists and match objects) and about 30% in the JSON5 matchers, whose calls take a few
  character steps each (the first quote is right there, its string short). Handing the found
  string's end from `firstString` to the caller (no second scan) made no measurable difference
  and was left out: what is left is the engine's per-call work, which a language module can't
  change. Within 2x of Prism; in the cascade test (tokens), no timing test.

Also probed, linear in both (ours 16k → 64k at 4x to 6x, 5 to 45 ms at 64k): `"/*"`, `'/*'`,
`"/*/"`, `'/*/'`, `"//*/\n`, `'//*/\n`, `'//'\n`, `//"\n"`, `"'`, `'"`, `'a\\\n`, `a'b:`,
`'k':'/*`, `'\\\n'`, `/*'`, `/*"`, `'//*/"\n`, `a:/*`, `x://`, `'a' :"b`, `"a"/*:`.

A review probed more at 4k / 16k / 64k, all linear here: `"""'`, `'''"`, deep nesting (`[`,
`{`, `{a:`, `{'a':`), unclosed constructs repeated (`'\\`, `'\\\n`, `"\\\r`, `/*'`, `'/*`,
`'//'\n`) and `"a'b:`, `'"a:`, `'":"`, `"x":"`. Prism is quadratic on several of them
(`'\\` 330 ms, `"a'b:` 217 ms at 16k).

## Speed

`scripts/check-language.ts json5` (249 files, 710k characters), after the fast paths:
`{"coldMs":{"ours":42.6,"prism":35.7},"warmMs":{"ours":18,"prism":21.4},"warmRatio":0.84}`
(the first run, before them and under heavier load, gave a warm ratio of 1.23). Within 2x of
Prism warm. The growth search then reported 0 of 518 inputs above 8x.

After the review added the cascade units `'":'`, `"':"` and `'a\` LF `":` to the pieces, the
growth search (`check-language.ts`, REVIEW) flags twelve inputs, every one a combination with
one of them, quadratic in Prism as well (Prism 6x to 22x per 4x, ours 8x to 22x; at 16k ours
37 to 1011 ms, Prism 55 to 665 ms, ours at most 1.7x Prism): the cascade above, recorded, not a
growth of ours. Speed in the same run: warm ratio 0.84 (`ours` 22.7 ms, Prism 26.9 ms).

## For a reviewer

- Real JSON5 is thin: RosettaCode has no JSON5, GitHub gave 78 files (`github.json`), and this
  machine has three distinct `.json5` files. `test/corpus/json5.txt` fills up with JSON-with-
  comments files that JSON5 is a superset of (`tsconfig.json`, `.eslintrc`, `.babelrc`,
  `launch.json`, `settings.json`, `renovate.json`, `*.jsonc`): they exercise comments, trailing
  commas and quoted properties, but rarely unquoted names, single quotes, hex or signed numbers.
  Those are covered by the pieces (the JSON5 spec's example among them).
- `firstString` memoizes "the first quote from here whose string is accepted" per pattern on the
  whole text (greedy patterns only get the whole text): one memo for `property[0]`, one for
  `string`, one per quote kind for the string body. A memo is only consulted on a text of 256
  characters or more, after four quotes (or 32 characters) scanned directly and 64 memoized
  steps, which random input rarely reaches, so the pieces include long ones that do: 80 unclosed
  quotes on lines of their own, a property then 150 of them then `"x" "y":1` (scanned by
  `property[0]`, then by `string`), and `'a"` + 260 characters + `":1` and its other-quote form
  (an unclosed body of one quote over the closed body of the other).
