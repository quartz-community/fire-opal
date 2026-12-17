# NEON

`src/languages/neon.ts`, from `prism-neon.js` (Nette Object Notation; no other component changes
it, no hook). Token types in Obsidian's order: `comment` (greedy), `datetime`, `key`, `number`,
`boolean`, `null`, `string` (greedy), `literal`, `punctuation`. Every pattern but `comment` and
`punctuation` has the lookbehind `(^|[[{(=:,\s])` (`key`: `(^|[[{(,\s])`); the shared search
(`afterLookbehind`) goes by the token's start, checks a table of the first characters the core
can start with, then the lookbehind character (at `from` or later; `^` only when searching from
0). `datetime` and `number` are written in continuation style so they back off exactly as their
regexes do.

## Prism quirks reproduced

- **`datetime` backtracks into the zone**: `[-+]\d\d?(?::?\d\d)?` reads `+123` as `+1` then
  `23` (`+12` then `3` fails the lookahead); in `2016-06-03 19:00:00+12:3` no zone reading
  ends before a lookahead character, so the time is dropped and the token is the date alone. The lookahead is `$|[\]}),\s]` (no `:` or `=`, unlike the other values').
- **`number` has no `i` flag on its prefixes**: `0X1F`, `0B1`, `0O7` are no numbers (`0` then a
  failed lookahead), and become literals. `1.` and `.5` are numbers; `1.e2` too.
- **`boolean` and `null` fold ASCII case only** (`i` without `u`): `YES`, `nO`, `NULL`.
- **`key`'s lookahead**: `\s*:` must be followed by the end, `]})`, `,` or whitespace (so
  `a:b` is a literal), while `\s*=` needs nothing after it. `\s` includes U+00A0 and U+2028.
- **Triple-quoted strings**: the body loop stops at a line break whose next line is
  `[\t ]*'''` (spaces and tabs only), at a `\r` without `\n`, or at the end. In the last two
  cases backing off finds nothing, so the optional body is skipped and the closing has to
  follow the opening's line break at once (`'''\n'''`). Unclosed, the alternatives after it
  match the empty `''` / `""`. U+2028 is a body character (`[^\r\n]`).
- **Single-line strings**: `'…'` ends only at `\r`/`\n` (U+2028 stays inside); `"…"` takes
  `\\.`, where `.` excludes all four line terminators, so `"\` before U+2028 is unclosed.
- **`literal`** may contain `[`, `{`, `#`, quotes and backticks after its first character; a `:`
  inside it needs a character after it that is not whitespace or `,]})` (the end of the fragment
  ends it too); spaces and tabs are taken only with a following character outside
  `#,:=]})(` and whitespace.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                 | Caught by                                                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `\d\d?` doesn't back off to one digit (backtracking: zone `+123`)   | first only random input with other whitespace; after adding `+123` pieces: `datetime[0]` and all three random-input runs |
| lookbehind character accepted before `from` (shared search)         | `datetime[0]`, `key[0]`, `number[0]`, `boolean[0]`, `null[0]`, `literal[0]`                                              |
| `string`'s lookbehind character accepted before `from` (lookbehind) | `string[0]`                                                                                                              |
| `\\.` takes U+2028 (escape / line-terminator rule)                  | `string[0]`, all three random-input runs                                                                                 |
| U+2028 ends a `'…'` string (line-terminator rule)                   | `string[0]`, all three random-input runs                                                                                 |
| `key`'s `:` lookahead also takes `:` and `=` (lookahead)            | `key[0]`, random input, real files                                                                                       |
| `0X` accepted as a hex prefix (case folding)                        | first nothing (no piece had `0X`); after adding `0X1F`, `0B1`, `0O7`: `number[0]` and all three random-input runs        |
| a `:` at the fragment's end continues a literal                     | `literal[0]`, all three random-input runs                                                                                |
| a closing `'''` line may be indented with U+00A0                    | first only random input with other whitespace / long input; after adding `'''\n '''`: also `string[0]` and random input  |
| a `\r` without `\n` doesn't stop a triple-quoted body               | `string[0]`, all three random-input runs                                                                                 |
| `(?:\.\d*)?` takes only all the digits (no backing off)             | not caught: equivalent. Every shorter choice leaves a digit next, which no later part or lookahead accepts               |

A reviewer's plants, later (each planted alone):

| Bug                                                                      | Caught by                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lower()` folds U+017F (ſ) to `s` (non-ASCII case fold, `i` without `u`) | first nothing (a lone `ſ` piece, no word needing it); after adding `yeſ`, `falſe`, `YEſ`, `faLſe`: `boolean[0]` and all three random-input runs                                                                                   |
| `\\.` takes U+2029 (line-terminator set without U+2029)                  | first nothing (U+2029 came only from `mutateSpaces`, never right after a backslash in a string); after adding `"\`+U+2029 (closed and not), likewise U+2028: `string[0]` and all three random-input runs                          |
| one memo for `'''` and `"""` bodies (memo name without the quote)        | first nothing (no text had both kinds of body over 64 lines, where the memo records); after adding the long-bodies test in `neon.test.ts` (100-line bodies of both kinds, both orders, closed or not, `\n` and `\r\n`): that test |
| `key`'s `\s*` takes only space, tab and `\n`                             | caught                                                                                                                                                                                                                            |
| `fraction()` never backs off to a bare `.`                               | caught                                                                                                                                                                                                                            |
| datetime's ` +` separator accepts tabs                                   | caught                                                                                                                                                                                                                            |
| a literal's `[:-]` second-character class accepts `[`                    | caught                                                                                                                                                                                                                            |

## Growth

`check-language`'s growth search: 0 of 592 inputs grow faster than 8x. The triple-quoted body
scan (`neon-triple-'` / `neon-triple-"`) and the double-quoted scan (`neon-double`) are
memoized; quotes and line breaks are found with `nextOccurrence`, comments' ends with
`nextLineEnd`.

Rematch cascades probed by hand (ms, best of 3, tsx). Prism is quadratic on these (an unclosed
triple quote's body runs to the end of the text, and each string or comment found is followed by
a rematch); ours is linear. They are the growth cases in `test/parity/neon.test.ts`:

| Unit           | Ours 16k / 64k / 256k / 1M    | Prism 16k / 64k |
| -------------- | ----------------------------- | --------------- |
| `# '''\n`      | 24.4 / 118.6 / 557.0 / 2024.0 | 98.9 / 1905.9   |
| `␠''' """\n`   | 21.2 / 102.2 / 404.2 / 1484.4 | 75.3 / 1359.2   |
| `="""\n"\n`    | 33.5 / 141.5 / 447.7 / 2266.7 | 129.1 / 1910.6  |
| `- '''\n- "\n` | 17.6 / 93.2 / 357.0 / 1559.3  | 83.3 / 1288.4   |
| `'''\r`        | 7.6 / 31.5 / 168.0 / 540.8    | 1.1 / 5.8       |

Other units probed (linear in both): `'''\n"`, `"""\n'`, `'''\n#`, ` "#`, ` '#`, ` "\\`,
` '\n`, `'''\n x\n`, ` "a" "`, ` 'a' '`, `a: `, `a b `, `2016-06-03 19:00:00.1111 `,
` 1111111111x`, `'''\n'''\n`, ` '"\n`, ` "'\n`, `\n'''`, `("`, `"""\n#\n`, `'''\n"""\n`.

A reviewer measured two more (linear, slower than Prism, not blocking): ` 1` repeated (each `1` a
number) 64k characters warm 22.3 ms against Prism's 11.9 ms; ` 0x` repeated (one literal over the
whole text; every `0` is tried by `datetime`, `key` and `number` first) 96k characters warm 13.0
ms against 1.7 ms (bench.ts, src).

On texts with few tokens (` '\n`, `a b `, ` 1111111111x` repeated) Prism's single failing native
regex run is much faster than our per-position loops (64k: 0.7 / 1.2 / 1.4 ms against 9.2 / 7.0 /
19.9 ms after the first-character tables); both are linear.

A later `check-language` run (machine loaded) flagged one input at 11.3x (7 ms for the larger
text): `2016-06-03 19:00:00+1230o172016-06-03 19:00:00Z`. Measured again (ms, best of 3, at
4k / 16k / 64k / 256k / 1M characters) it is linear: ours 3.3 / 5.3 / 14.0 / 53.9 / 243.1, Prism
0.8 / 0.4 / 1.9 (to 64k). Nothing to fix; no growth case added for it.

The final run (load average 18) flagged four others at 8.1x to 14.3x, each at 5 to 9 ms for the
larger text; measured again (ms, best of 3, at 16k / 64k / 256k / 1M characters; Prism to 64k)
they are linear:

| Unit                  | Ours                        | Prism      |
| --------------------- | --------------------------- | ---------- |
| `:a# c\n`             | 9.2 / 12.7 / 53.5 / 269.7   | 7.1 / 8.6  |
| `-'x: [1, 2, 3]\n0O7` | 13.1 / 21.8 / 127.9 / 468.5 | 4.2 / 10.8 |
| `-1\n  '''`           | 5.1 / 13.0 / 58.8 / 244.4   | 3.1 / 4.9  |
| `'        '1.# c\n`   | 4.2 / 7.2 / 26.8 / 136.3    | 2.4 / 2.2  |

The growth search's REVIEW lines change from run to run on this loaded machine; every flagged
input so far measured linear.

## Speed

`check-language` (174 files, 893,640 characters). First run, before the first-character tables
in the shared lookbehind search: warm ours 107.5 ms / Prism 67.9 ms (ratio 1.58). After: cold
139.1 / 92.5 ms, warm 58.9 / 42.5 ms (ratio 1.39). Final run: cold 172.6 / 96.2 ms, warm 51.8 /
39.4 ms (ratio 1.31). After the review fixes (tests only): cold 75.9 / 49.0 ms, warm 39.3 / 32.9 ms
(ratio 1.19).

## For a reviewer

- RosettaCode has no NEON. The corpus is GitHub's files (150 fetched), Prism's 10 fixtures and
  15 local files (phpstan configurations and baselines in phpactor's vendor tree in
  `/nix/store`), 174 in all, mostly phpstan configurations: Nette DI configurations with
  entities (`Column(type=int)`) and multi-line strings are rarer there.
- `datetime` and `number` use small continuation-passing helpers (`digits12`, `fraction`,
  `run`, `zone`) instead of hand-unrolled choices: the order of choices is the regex's, at the
  cost of closures per attempt (only after a digit or a sign with a lookbehind character).
