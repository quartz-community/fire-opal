# moonscript

`src/languages/moonscript.ts`: prism-moonscript.js as Obsidian loads it. No other component
modifies it and it has no hook. The effective grammar (`scripts/dump-grammar.ts moonscript 3`) is
prismjs 1.30.0's file. Prism knows it as `moonscript` and `moon`. It requires no other language;
its one inside grammar that is a language is itself: a double-quoted string's `#{…}` holds
MoonScript (`interpolation > moonscript`, `inside: moonscript`, the grammar object filled in
after the inner grammars are made). No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`--.*`, not greedy): to the next line terminator (`\n`, `\r`, U+2028, U+2029).
  Lua's long comments (`--[[ … ]]`) don't exist here: `--[[` is a line comment, and a string
  (greedy) swallows a comment that starts inside it.
- `string[0]` (`'[^']*'|\[(=*)\[[\s\S]*?\]\1\]`, greedy):
  - A single-quoted string runs to the next `'`, across lines; no escapes. Only the text's last
    `'` can fail, so it is skipped once found unclosed.
  - The long bracket is Lua's: the `=` run taken whole, the lazy body closed by the first `]`,
    as many `=`, `]`. Closers are found in a table of every `]=…=]` by level, built in one pass
    (`closersOf`, memo `moonscript-closers`; the same structure as lua.ts, copied rather than
    exported so lua.ts stays untouched).
  - At one position the quote alternative is tried first, but a `'` and a `[` can't share a
    start, so the leftmost of the two decides.
- `string[1]` (`"[^"]*"`, greedy): to the next `"`, across lines, no escapes. Inside:
  - `interpolation` `#\{[^{}]*\}`: no braces inside, so `"#{a {b}}"` has no interpolation, and
    `"#{}"` is one whose body is empty (two `interpolation-punctuation` tokens, no `moonscript`).
  - `moonscript` `(^#\{)[\s\S]+(?=\})` (no `m`): only at the token's start (a fragment start
    after `from` 0 is no match), the body backs off to the last `}`, at least one character.
  - `interpolation-punctuation` `#\{|\}` (alias `punctuation`).
- `class-name[0]` `(\b(?:class|extends)[ \t]+)\w+`: a `\b` before the keyword only (`classes x`
  and `subclass y` have none; `class\tbar` has one), the space run taken whole. The `\b` reads
  the character before `from` (a planted bug that ignored it was caught).
- `class-name[1]` `\b[A-Z]\w*`: capitalized words, ASCII only (`É` is no `[A-Z]`), the whole
  word.
- `property` `\b(?!\d)\w+(?=:)|(:)(?!\d)\w+` (lookbehind on the second alternative only): `a:b`
  gives `a` and `b` as properties with `:` an operator between; `1a:` and `:1` give none.
- `function`: the alternatives in the regex's order, each followed by `\b` (`load` before
  `loadfile`, `math.atan` before `math.atan2`, `math.log` before `math.log10`); the dotted ones
  are single tokens with an inner `punctuation` for the `.`. No `\b` inside a word: `x_G`,
  `xmath.abs` aren't functions.
- `number` (case-sensitive: `[eE]`, `0x` only lower case, `U?LL` upper case):
  - `\b\d+\.\d+` then the exponent tail, else `\b\d+(?=[eE])` (needs an exponent: `1e` and
    `1ex` give nothing), else `\b(?:0x[a-fA-F\d]+|\d+)(?:U?LL)?\b`. `1.5x` backs off to `1`
    (then `.` punctuation and `5x` plain), `1.` is `1` and a `.`, `0x1ULLx` is nothing (neither
    the suffix nor its absence leaves a `\b`).
  - `\B\.\d+`: `.5` without a word character before the dot (`a.5` gives `5`). `number`
    comes before `operator`, so `..5` is a plain `.` (punctuation) and the number `.5`, not the
    operator `..`.
- `operator`: `...`, then `->`/`=>`, `~=`, then one of `-+*/%<>!=` or `..` with an optional
  `=`, then `:`, `#`, `^`, then `and`/`or` with an optional `=` and `not` (at word starts, `\b`
  after). A lone `~` and a lone `.` are not operators (`.` is punctuation).

## Planted bugs

Each bug was planted alone in a copy of `moonscript.ts`, the suite
(`test/parity/moonscript.test.ts`) run, and the file restored from the saved copy (`cp`,
compared with `diff`):

| Bug                                                                                           | Caught by                                           |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| number: no fallback from `\d+\.\d+` to `\d+` when the fraction is followed by a word (`1.5x`) | `number[0]`, random tokens (all kinds)              |
| class-name[0]: the `\b` before `class` taken as given at `from` (lookbehind edge)             | `class-name[0]`                                     |
| interpolation: `[^}]*` in place of `[^{}]*` (a `{` doesn't stop the body)                     | `interpolation[0]`, random tokens (all kinds)       |
| comment: ends at `\n` only (not `\r`, U+2028, U+2029)                                         | `comment[0]`, random tokens (all kinds), real files |
| number: `\d+(?=[eE])` with `e` only (case)                                                    | `number[0]`, random tokens (all kinds), real files  |

All five were caught on the first run.

## Growth

Linear where Prism is quadratic (in `test/parity/moonscript.test.ts`): unclosed long brackets
and long brackets mixed with quotes, where Prism's lazy `[\s\S]*?` scans to the end at each
`[`. At ~4k and ~16k characters (ms, best of three):

| Unit (repeated) | Ours      | Prism      |
| --------------- | --------- | ---------- |
| `[[`            | 1.8 → 5.2 | 5.7 → 74.5 |
| `[=[`           | 0.9 → 3.6 | 4.4 → 54.3 |
| `[==[[[`        | 0.8 → 3.2 | 3.9 → 46.9 |
| `[[]=]`         | 1.0 → 4.6 | 4.2 → 50.9 |
| `'[[`           | 0.6 → 2.3 | 0.9 → 13.7 |
| `"[[`           | 0.8 → 3.7 | 2.2 → 26.1 |

Quadratic in both (recorded, not fixed): **a single and a double quote alternating**. With
`'"` repeated, `string[0]` first pairs `'"'`, `'"'`, …; then `string[1]` (greedy, after it)
matches from the `"` between two of them to the `"` inside the next, swallowing that token, and
the rematch runs `string[0]` over the rest of the text again, which pairs it differently; one
such rematch per pair, each over the rest of the text: Prism's own rematch cascade, the same kind
as SQL's and JSON's (AGENTS.md, Known cases). Prism's final tokens alternate `'"'`, `"'"`, ….
The growth search finds one instance (`"'1.5`: ours 15.8x and 17.5x for 4x the text in two runs,
333 and 433 ms; Prism 19.8x and 10.3x, 516 and 382 ms), and any unit with both quotes and nothing that
closes the pairing differently behaves alike (`'"\n`, `'x"y`, `'"--\n`, `'#{"`, `[['"`, …). At
~4k and ~16k characters (ms, best of three; this machine is shared, so ±30%):

| Unit (repeated) | Ours         | Prism        |
| --------------- | ------------ | ------------ |
| `'"`            | 66 → 1,310   | 73 → 1,606   |
| `"'`            | 61 → 1,386   | 90 → 1,785   |
| `'"\n`          | 34.5 → 501   | 48.2 → 1,001 |
| `'#{"`          | 18.6 → 318   | 27.1 → 391   |
| `[['"`          | 50.9 → 1,034 | 75.0 → 4,246 |
| `]]"'[[`        | 28.3 → 645   | 29.2 → 876   |

The first version looked `[` up with `nextChar` (64 characters directly, then by lookup) like
the quotes; in this cascade, where no `[` occurs, that cost 64 steps per search and made `'"`
2x slower than Prism (4.5 s against 2.4 s at 16k). `[` is now looked up only
(`nextOccurrence`), and the cascade runs at Prism's speed; the rest of its time is the engine's
own (`matchGrammar`, garbage collection).

Also probed by hand (linear in both): a string opener followed by a comment opener (`'--`,
`"--`, `--'\n`, `"--\n`), interpolation openers (`"#{`, `"#{"`, `"#{"#{`, `"#{a}#{`), `@@`,
`a:`, `:a`, `class `, `1.5e`, `0x1ULL`.

## Speed

From `scripts/check-language.ts moonscript` (162 real files, 897k characters):
`{"coldMs":{"ours":230.6,"prism":99.1},"warmMs":{"ours":76.1,"prism":52.9},"warmRatio":1.44}`
(an earlier run: warm 61 ms against 47.9 ms, 1.28).

## For a reviewer

- The corpus is RosettaCode's 8 solutions, 143 GitHub files (mostly leafo's projects) and
  Prism's 11 fixtures: no MoonScript files exist on this machine, so `test/corpus/moonscript.txt`
  lists none.
- The interpolation's `moonscript` token is the whole language again; nested strings can't occur
  inside (`"` ends the outer string), but single-quoted strings and long brackets can.
