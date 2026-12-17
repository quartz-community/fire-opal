# Qore

`src/languages/qore.ts`, from `prism-qore.js` as Obsidian loads it: clike extended, no other
component changes it, no hook. Token types in Obsidian's order (`scripts/dump-grammar.ts qore 3`):
`comment` (one pattern, **not** greedy), `string` (greedy), clike's `class-name` (with its inner
punctuation), `keyword`, `boolean`, `function`, `number`, `operator`, clike's `punctuation`, and
`variable` (new in Qore, so last).

Only `class-name` (clike's grammar object: Prism's copy made by `extend` is alike) and
`punctuation` (`clikeMatchers.punctuation`) are clike's; Qore overrides every other pattern, so
those matchers are its own. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`(^|[^\\])(?:\/\*[\s\S]*?\*\/|(?:\/\/|#).*)`) is not greedy, unlike clike's:
  it runs on the text between tokens, so a `#` or `//` inside a string is no comment, and a
  comment's lookbehind sees only its fragment (a `\` before it in another token doesn't count;
  at a fragment's start `^` holds). An unclosed `/*` is no comment at all (nor a `//`): the text
  after it is tokenized normally. `#` and `//` run to a line terminator (`\n`, `\r`, U+2028,
  U+2029).
- **`string`** (`("|')(?:\\[\s\S]|(?!\1)[^\\])*\1`, greedy) spans lines. Closed by the first
  quote not escaped by an odd run of backslashes; a backslash as the last character ends the
  loop, so the string is unclosed. An unclosed quote matches nothing (the next quote is tried).
- **`boolean`** has the `i` flag: `TRUE`, `fAlSe` (ASCII folding only: `ſ` is not `s`).
- **`function`** (`\$?\b(?!\d)\w+(?=\()`): the whole word run before `(` (no `\s` between), not
  starting with a digit (`1f(` is nothing; `f1(` is a function), with a `$` right before it
  included (`$f(`). A `$` before `from` (outside the fragment) is not included; the word then
  still matches (the `\b` after `$` holds).
- **`number`** (`\b(?:0b[01]+|0x(?:[\da-f]*\.)?[\da-fp\-]+|…[df]|…)\b`, `i` flag) backtracks:
  - `0x[\da-fp\-]+\b` gives back to the last `\b`: `0x1--` is `0x1`, `0x1-2` is whole, `0x-` is
    nothing. The `(?:[\da-f]*\.)?` group is tried first, and only when the hex run ends at `.`
    (`0x1.8p3`; `0x1.` falls back to `0x1`; `0x1p2.3` to `0x1p2`).
  - `1.5a` is `1`: the fraction fails the final `\b`, the last alternative retries without it.
    `1e5` is nothing (an exponent needs `[df]`: `1e5d`, `1E5F`); `1.5e3` is `1`.
  - `\b` before `\.\d+` needs a word character before the `.`: `a.5` gives `.5`, ` .5` gives
    `5`.
  - `0b12`, `0b1d`, `0d` (`0` then `d` is `[df]`: `0d` is a number).
- **`operator`**: `(^|[^.])` lookbehind, so an operator right after `.` isn't one (`.+`, `.-1`:
  the `-` is skipped, `1` stays a number). `<=>`, `<<=`, `>>=`, `!==`, `===`, `=~`, `!~` are one
  token; `>>>` is `>>` then `>`; `**` is `*` twice.
- **`variable`** (`\$(?!\d)\w+\b`): `$` and a word not starting with a digit; `$1`, `$é` are
  nothing. A `$name(` is already a `function`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                | Caught by                                      |
| ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| `number`: no retry without the fraction when it fails `\b` (`1.5a`) (backtracking) | `number[0]`, random input (all kinds), corpus  |
| `operator`: core tried at `from` instead of `from + 1` (lookbehind edge)           | `operator[0]`                                  |
| `string`: any backslash run escapes the quote, not only an odd one (escape rule)   | `string[0]`, random input (all kinds)          |
| `comment`: `#` runs to `\n` only (line-terminator rule)                            | `comment[0]`, random input (all kinds), corpus |
| `number`: `0X` not folded to `0x` (case folding)                                   | `number[0]`, random input (all kinds)          |
| `function`: a `$` before `from` included (lookbehind edge)                         | `function[0]`                                  |

A first escape plant (counting backslashes before the scan's start) survived and is equivalent:
the run before a quote can't reach past the scan's start, where the opening (or an escaped)
quote stands.

A review planted more (A to J): A to G and I were caught. Two survived:

- **H**, the string body scan as a plain loop instead of `memoized` (same tokens): every
  unclosed opener then rescans the escaped quotes after it to the end, quadratic on `\"`, `"\`,
  `\'`, `\'"` repeated (about 38 s at 64k). The `growth` cases had only `'\'` (escaped quotes
  that do close). Now caught by the fixed-size test "escaped quotes after unclosed strings" in
  `test/parity/qore.test.ts` (8k -> 32k: 21x with the plant, ~4x without). It doesn't use
  `growth`: that helper's sizes adapt to ours' time, and on a quadratic scan its re-measure at
  4x the size takes tens of minutes, so the plant hung the suite instead of failing it.
- **J**, the `#` comment's line end by a plain scan instead of `nextLineEnd`: equivalent. The
  tokens are the same, and each scan is exactly as long as the comment it produces (Prism's
  `.*` scans the same), so time stays linear.

## Growth

`check-language`'s growth search: 0 of 690 inputs grow faster than 8x. Repeat units probed by
hand (best of 2, ms, 16k / 64k characters, same process, on a machine with load ~30, so single
numbers are noisy; `test/growth.test.ts`-style CPU-time checks in `test/parity/qore.test.ts`
pass for all of them):

Prism quadratic, ours linear (`growth` cases):

| Unit          | Ours 16k / 64k | Prism 16k / 64k |
| ------------- | -------------- | --------------- |
| `"/*`         | 21.4 / 12.1    | 31.4 / 305.7    |
| `/*"`         | 10.2 / 16.6    | 20.8 / 276.3    |
| `'/*`         | 2.2 / 8.2      | 16.2 / 299.4    |
| `"'/*`        | 2.1 / 17.5     | 17.1 / 186.8    |
| `"#` LF `"/*` | 12.6 / 27.6    | 22.8 / 152.3    |

Prism quadratic, ours linear (fixed-size test "escaped quotes after unclosed strings"): every
opening quote of an unclosed string scans the escaped quotes after it to the end. Reviewer's
measurements, ms at 4k / 16k:

| Unit           | Ours 4k / 16k | Prism 4k / 16k |
| -------------- | ------------- | -------------- |
| `"\` repeated  | 8.0 / 32.0    | 9.6 / 161.9    |
| `'\` repeated  | not measured  | 10.1 / 166.5   |
| `\"` repeated  | 7.6 / 30.6    | 10.4 / 165.3   |
| `\'"` repeated | 3.5 / 12.8    | 4.1 / 82.3     |

Ours stays linear to 1M characters (`"\`: 138 / 605 / 2636 ms at 64k / 256k / 1M), at about
2.6 µs per character: each opener is one memo lookup after the first scan.

Linear in both, kept as `growth` cases for ours: `'\'` (escaped quotes, unclosed), `0x1-`,
`0x-`, `"'`, `#"` LF (a quote inside a comment: the greedy string search starts there, Prism
skips the match as it starts inside a token, and searches again from the next fragment).

Before the string scan went from quote to quote (it first stepped character by character,
memoized per position), a quote inside a comment made each such search scan the following text
character by character and record each position: 4x Prism on the corpus. Now
`nextOccurrence` finds the next quote and a backward count of backslashes decides it.

clike's rematch cascades (`"/*/"`, `*/*"`, `/*"*`, `"*/*`, `/*/*"`, `#*/` LF `"`, `'//*/` LF)
are linear here in both (Qore's comment isn't greedy, so a string swallowing a comment doesn't
make earlier greedy patterns search again).

## Speed

`check-language` (corpus 110 files, 1.7M characters):
`{"language":"qore","files":110,"chars":1721313,"coldMs":{"ours":104.7,"prism":58.8},"warmMs":{"ours":47.7,"prism":27.9},"warmRatio":1.71}`
(earlier runs: 1.53, 1.63, 1.71).

The corpus includes eight Qt translation files (`psi/*.qm`, binary, from the GitHub list) that
are no Qore: dense with tokens (many tiny fragments), they take most of the time and are where
ours is slowest (about 3.5x Prism per file); real Qore files are 1.2x to 2x.

## For a reviewer

- `test/corpus/github.json` lists for `qore` some `.qm` files that are Qt translations
  (BuildCraft's `buildcraft.qm`, music21's `quarterMusicTestIn.qm`, psi's `psi_*.qm`), not Qore.
- No Qore files exist on this machine; `test/corpus/qore.txt` only says so. RosettaCode has 2
  Qore solutions; the GitHub files (qoretechnologies/qore and modules, qmock) are the real code.
