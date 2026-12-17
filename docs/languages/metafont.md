# METAFONT

`src/languages/metafont.ts`, from `prism-metafont.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment` and `string` (the two greedy ones), `number`,
`boolean`, `punctuation` (4 patterns), `constant` (3), `quantity`, `command`, `operator` (6),
`macro`, `builtin`, `keyword`, `type`, `variable`.

## Prism quirks reproduced

- **Runs of operator characters.** Ten patterns have the form `(^|[^S])core(?![S])` where the
  core consists only of characters of `S` (`{}`, `[`, `]`, `!?` for `???`, `/*\` for `\` and
  `\\`, `>=<:|`, `+-`, `/*\` again for `* ** /`, `.`, `@#&$` for `&`). The token is therefore
  always a whole maximal run of `S` characters, and matches only when the run is exactly one of
  the alternatives: `<=` is an operator, `<<`, `==` and `:=:` are nothing; `---` is one, `----`
  none; `[[`, `{{`, `]]`, `????` and `\\\` are plain text. One matcher (`run`) does all ten.
- **Lookbehind at a fragment's start.** Non-greedy patterns run on the text between tokens,
  where `^` holds at the fragment's start: in `"a"]` the `]` is punctuation (its fragment is
  `]`). Within one search, a run that starts at `from` (after the text's start) has no usable
  lookbehind character, so neither it nor any of its tail matches.
- **`\` and `/`, `*` share a set.** `\` next to `*` or `/` (`\*`, `/\`) is neither a constant
  nor an operator.
- **`number`** is `\d*\.?\d+`: `1.` backs off to `1`, `1.2.3` is `1.2` then `.3`, and in
  `..5` the number `.5` comes first (`number` precedes `operator`), leaving a single `.` that
  is no operator.
- **Strings end only at `\r` and `\n`** (`[^\r\n"]*`): U+2028 and U+2029 stay inside; there are
  no escapes. A quote with a line break before the next quote opens nothing, and that next quote
  is tried as an opener.
- **`comment`** is `%.*`: it ends at every line terminator, U+2028 and U+2029 included.
- **Dotted macro names**: `good.x` and `makelabel.top.nodot` are single `macro` tokens; the
  regex's optional groups back off, so `makelabel.top.nodotx` gives `makelabel.top`, and
  `makelabel.rtx` gives `makelabel` (the word list holds the expansions longest first, in the
  regex's order).
- **`variable`**'s first alternative is tried at a start before its name alternative: in `x@`,
  the `x` is the lookbehind character of `@`, so `@` is a variable and `x` stays plain (the
  pattern doesn't revisit the text before its match). `@#`, `#@`, `#`, `@` count only as whole
  runs of `@#&$`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                            | Caught by                                                            |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `number` takes a `.` without a digit after it (`1.` as a number; backtracking) | `number[0]`, random input (all three kinds), real files              |
| a run starting at `from` may use the character before `from` (lookbehind)      | `punctuation[1-3]`, `constant[0-1]`, `operator[0-4]` (matcher tests) |
| `\"` escapes a quote inside a string (escape rule)                             | `string[0]`, random input (all three kinds)                          |
| a comment ends only at `\n` (line-terminator rule)                             | `comment[0]`, random input (all three kinds)                         |
| `variable` skips the last character of a word (`x@`: no lookbehind)            | `variable[0]`, random input (all three kinds), real files            |
| `makelabel` tried before `makelabel.bot` (alternation order / backtracking)    | `macro[0]`, random input (all three kinds)                           |

The lookbehind plant shows only in the matcher tests: in a tokenize, a non-greedy pattern runs on
its fragment from 0, so `from` never lies after a usable lookbehind character.

## Growth

`check-language`'s growth search: 0 of 631 inputs grow faster than 8x. Comments and strings are
found by lookup (`nextOccurrence` for `%`, `"`, `\n`, `\r`; `nextLineEnd`); every other pattern
is not greedy and scans its fragment once. No memo was needed.

Rematch cascades probed by hand (ms, best of 3, tsx). Prism is quadratic on the first three (each
string swallows the comment that starts inside it, and the comment is matched again on the rest
of the line); ours is linear. They are the growth cases in `test/parity/metafont.test.ts`:

| Unit    | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k | Ours 256k / 1M |
| ------- | ------------------- | -------------------- | -------------- |
| `"%"`   | 5.4 / 2.7 / 9.3     | 3.7 / 21.0 / 328.0   | 75.9 / 393.1   |
| `"%\n"` | 0.3 / 1.4 / 7.8     | 1.0 / 12.4 / 203.9   | 81.4 / 384.0   |
| `";%"`  | 0.4 / 1.8 / 12.9    | 1.2 / 16.2 / 260.7   | 58.5 / 233.3   |

Other units probed, linear in both: `"\n` (unclosed strings; ours 64k 13.8 / Prism 9.4, 1M
105.4), `"\r"`, `"a%`, `%"`, `"a\n"b%"`, `%"a"\n`, `"%;`, `""%`, `x@`, `a.5`, `[[`.

## Speed

`check-language` (197 files, 449,568 characters), first run: cold ours 144.9 ms / Prism 123.4 ms, warm
83.9 / 76.0 ms (ratio 1.10). Final run: cold 207.9 / 135.7 ms, warm 84.9 / 75.5 ms (ratio 1.13).

## For a reviewer

- This machine has a single METAFONT file (KaTeX's `xbbold.mf`, in several `node_modules`
  copies; listed once in `test/corpus/metafont.txt`); no TeX distribution with `.mf` sources is
  in `/nix/store`. The corpus is otherwise RosettaCode's 59 solutions, 124 GitHub files and
  Prism's fixtures (197 files in all).
- The word patterns use the shared `words()` helper with the lists copied from Prism's regexes
  (extracted programmatically); `pen_(?:…)`, `good\.(?:…)` and `makelabel(…)` are expanded.
