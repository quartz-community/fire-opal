# Keyman

`src/languages/keyman.ts`, from `prism-keyman.js` (no other component changes it, no hook).
Token types in Obsidian's order: `comment` (`\bc .*` with `i`, greedy), `string`
(`"[^"\r\n]*"|'[^'\r\n]*'`, greedy), `virtual-key` (`\[\s*(?:(?:ALT|…|SHIFT)\s+)*(?:KEY)\s*\]`
with `i`, greedy, alias `function`), `header-keyword` (`&\w+`), `header-statement`,
`rule-keyword`, `structural-keyword` (word lists with `i`, some entries holding a space),
`compile-target` (`\$(?:keyman|keymanonly|keymanweb|kmfl|weaver):` with `i`), `number`
(`\b(?:U\+[\dA-F]+|d\d+|x[\da-f]+|\d+)\b` with `i`), `operator` (`[+>\\$]|\.\.`) and
`punctuation` (`[()=,]`). No pattern has an inside grammar.

## Prism quirks reproduced

- **A comment is a `c` (or `C`) and one ASCII space**, with no word character before the `c`
  (`\b`): `c x`, `-c x` and `C x` are comments, `abc x`, `_c x`, `1c x` are not, and `c\tx` or
  `c` + U+00A0 are not either (the space in the regex is literal). The comment runs to any line
  terminator (`.*`: U+2028 and U+2029 end it). Being greedy, its `\b` sees the character before
  the fragment: `"a"c x` has a comment, `ac x` doesn't.
- **Strings stop at `\r` and `\n` only**: U+2028 and U+2029 are ordinary characters in them. No
  escapes: the next quote of the same kind closes; the other kind is an ordinary character.
- **Virtual keys**: modifiers fold ASCII case (`[shift k_a]`) and need `\s+` after them
  (`[SHIFTK_A]` is no key, `[SHIFT` + U+00A0 + `K_A]` and `[SHIFT\nK_A]` are). Keys are
  `[TKU]_[\w?]+`, `[A-E]` with one or two digits (`[A123]` is none: no backtracking choice gives
  a `]` after the digits), or a string without line breaks. No backtracking choice matters
  anywhere in the pattern: a modifier is never a key's start (`ALT` is no `A` + digit), and
  neither starts with a space, so the matcher scans once, forward.
- **Word lists fold ASCII case only** (`i` without `u`): `keyman` spelled with the Kelvin sign
  (U+212A) is no `keyman`, `SHIFT` with U+0130 for the `I` no `SHIFT`. The spaces in `caps always off`, `caps on only`,
  `shift frees caps`, `using keys` are exactly one U+0020. `bitmap` comes before `bitmaps` in the
  alternation, but needs a `\b` after it, so `bitmaps` is still one token.
- **Numbers** take their whole run or nothing: `U+12G`, `x1g`, `d1a`, `4a` give no number (no
  `\b` after the run, and giving digits back leaves a word character after them); `U+` alone is
  none (`U` then the operator `+`). The `\b` before the run means `a4` and `_1` give nothing.
  The alternatives start with different characters (`U`, `d`, `x`, a digit), so a later one
  never matches where an earlier one failed.
- **`$` is an operator** unless a compile target follows (`$keyman:` is one token; `$keyman`
  without the colon, `$kmfl :` are an operator and text).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                                            | Caught by                                                         |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| backtracking into the alternation: a word that is a prefix without `\b` stops the list (`bitmap` in `bitmaps`) | `header-statement[0]`, random input (all three kinds), real files |
| lookbehind edge: the comment's `\b` assumed at `from` (a `c ` right after a token)                             | `comment[0]`                                                      |
| line-terminator rule: U+2028/U+2029 end a string like `\n` does                                                | `string[0]`, random input (all three kinds)                       |
| case folding: the Kelvin sign (U+212A) folded to `k` as with the `u` flag                                      | `rule-keyword[0]`, random input                                   |
| a modifier accepted without the `\s+` after it                                                                 | `virtual-key[0]`, random input (all three kinds)                  |
| `[A-E]\d\d?` taking one digit only                                                                             | `virtual-key[0]`, random input (all three kinds), real files      |

## Growth

`scripts/growth.ts keyman 8 400`: 0 of 643 inputs grow faster than 8x. Rematch cascades probed
by hand (string openers followed by comment openers, unclosed strings before `[`, modifiers before
quotes): `"c '`, `'"c `, `[ALT "`, `[SHIFT 'c `, `"[K_A]`, `['`, `"[`, `["]"`, `["x"\n`,
`[ '"' `, `"x" [`, `[ `, `"\n'` are linear in Prism and ours.

**Quadratic in Prism, linear here**: a virtual key that swallows a string (or a comment inside a
quoted key) which `string`/`comment` had matched across it. The rematch retries `comment` and
`string` on the rest of the text after every such key. CPU ms, best of 3, at 4k/16k/64k
characters (ours / Prism; ours varies with the machine's load):

| Unit        | Ours          | Prism           |
| ----------- | ------------- | --------------- |
| `[ '"' ]`   | 0.4 / 1.5 / 6 | 0.5 / 6 / 87    |
| `[ "c "]'`  | 1.6 / 3.9 / 5 | 0.6 / 7.4 / 107 |
| `['c ']"`   | 0.3 / 1.1 / 6 | 0.7 / 8.0 / 122 |
| `[ 'a' ]["` | 0.3 / 1.1 / 5 | 0.3 / 2.5 / 33  |

At 64k `[ '"' ]` takes about 50 ms here against 500 ms in Prism, with the same tokens. These four
are `growth()` cases in `test/parity/keyman.test.ts`, with two long `[` scans (`[` + 70 spaces +
`K_A]`, `[` + `ALT ` x 30). A planted quadratic scan (`\r`/`\n` found with `indexOf` instead of
by lookup) fails `virtual keys before an unclosed key` (15x).

Each greedy matcher finds its characters by lookup (`nextOccurrence`): quotes, `\r`/`\n`,
`c `/`C `, `[`. Virtual keys are not memoized: each `[` is tried at most once per tokenize. The
greedy search only moves forward (a `[` that fails lies before the next search's start), and no
rematch runs `virtual-key`: a rematch retries only the patterns before the one that caused it,
and the patterns after `virtual-key` are not greedy, so they cause none. A `[`'s scan stops at the
next `[` (no modifier, key or space is one) or past a quoted key's closing quote, so the scans
add up to the text's length. (An earlier version memoized long scans; instrumented, the memo was
never read, on long-scan cascades repeated 200 times or on the corpus, so it was removed. The
review's plant `m.set(q, -1)` survived for that reason.)

On short-token inputs ours is slower than Prism by a constant (e.g. `['` repeated, 16k
characters: about 3 ms against 2 ms): the text is almost all one-character tokens, and the time
is in the engine's token list, not the matchers.

## Corpus

No RosettaCode language for Keyman, and no `.kmn` files on this machine (`/nix/store`,
`/usr/share`, `~`), so there is no `test/corpus/keyman.txt`: the corpus is the 23 GitHub files in
`test/corpus/github.json` and Prism's fixtures (34 files in all). Keyman's real code is thin. The corpus gate's line names
`test/corpus/keyman.txt` whatever the source (the shared script's wording): the 34 files are
these.

## Speed

`scripts/check-language.ts keyman` (34 files, 40,970 characters), last run (without the virtual-key
memo): warm 2.4 ms against Prism's 2.0 ms (ratio 1.18), cold 13.6 ms against 9.6 ms (earlier
runs: 2.9 against 1.8 ms, 1.62; 4.1 against 2.1 ms, 1.9). Within 2x but not by much: the files are small and made of short tokens, where the
engine's per-token cost weighs most (on `['` repeated the profile is mostly the engine's token
list, not the matchers; the corpus wasn't profiled). A busy machine could push the ratio over 2.
