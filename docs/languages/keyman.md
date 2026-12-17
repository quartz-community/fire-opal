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
quotes, at 4k, 16k and 64k characters, and with `growth()` up to 1M): `"c '`, `'"c `, `[ALT "`,
`[SHIFT 'c `, `"[K_A]`, `['`, `"[`, `["]"`, `["x"\n`, `[ '"' `, `"x" [`, `[ `, `"\n'`. All
linear, Prism too (none of them is quadratic in Prism either, so `test/parity/keyman.test.ts` has
no `growth()` block). Each greedy matcher finds its characters by lookup (`nextOccurrence`):
quotes, `\r`/`\n`, `c `/`C `, `[`. A `[`'s outcome doesn't depend on where the search started, so
long virtual-key scans (over 64 characters of spaces and modifiers) are memoized on the text;
short ones are recomputed (memoizing every `[` cost more than it saved on `['` repeated).

On these inputs ours is slower than Prism by a constant (e.g. `['` repeated, 16k characters:
about 3 ms against 2 ms): the text is almost all one-character tokens, and the time is in the
engine's token list, not the matchers.

## Corpus

No RosettaCode language for Keyman, and no `.kmn` files on this machine (`/nix/store`,
`/usr/share`, `~`), so there is no `test/corpus/keyman.txt`: the corpus is the 23 GitHub files in
`test/corpus/github.json` and Prism's fixtures (34 files in all). Keyman's real code is thin.

## Speed

`scripts/check-language.ts keyman` (34 files, 40,970 characters), last run: warm 2.9 ms against
Prism's 1.8 ms (ratio 1.62), cold 17.5 ms against 10.7 ms (an earlier run: 4.1 against 2.1 ms,
1.9). Within 2x but not by much: the files are small and made of short tokens, where the
engine's per-token cost weighs most (on `['` repeated the profile is mostly the engine's token
list, not the matchers; the corpus wasn't profiled). A busy machine could push the ratio over 2.
