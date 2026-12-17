# PureBasic

`src/languages/purebasic.ts`, from `prism-purebasic.js`: `extend('clike', …)` with its own
`comment`, `keyword`, `function`, `number` and `operator`, then `tag` and `asm` inserted before
`keyword`, and clike's `class-name` and `boolean` deleted. `pbfasm` is an alias (the same
grammar). No hook. Token types in Obsidian's order: `comment`, `string` (greedy, clike's regex),
`tag`, `asm` (alias `tag`, inline FASM inside), `keyword`, `function`, `number`, `operator`,
`punctuation` (clike's matcher). Only `string` is greedy at the top level, so a string's
rematch reruns `comment` alone.

The `asm` grammar inside (its own object: no other language has it): `comment`, `string`
(greedy, with backticks), `label-reference-anonymous` and `label-reference-addressed` (alias
`fasm-label`), `keyword` (two patterns), `function`, `function-inline` (alias `function`),
`label` (alias `fasm-label`), `register`, `number`, `operator`.

## Prism quirks reproduced

- **Comments** `;.*` come before strings and aren't greedy: `"a;b"` is still one string (the
  greedy string swallows the comment that starts inside it and rematches it after the string).
  `comment` also comes before `asm` at the top level, so a `;` on a `!` line starts a top-level
  comment and the `asm` token stops before it: `! mov eax ; c` is `asm` `! mov eax ` then
  `comment` `; c`.
- **Strings** are clike's (a backslash takes `\r\n` as one, U+2028 is a string character).
  Found by lookup (`nextOccurrence`) rather than clike's character loop: the pattern is greedy
  and searched again after every match.
- **asm** `(^[\t ]*)!.*` (`m`): a `!` after tabs and spaces only from a line start (the
  fragment's start counts: `"x"!mov` has an `asm` token after the string). ` ` before
  the `!` makes it an operator instead.
- **asm strings** `(["'`])(?:\\.|(?!\1)[^\\\r\n])*\1`: a backslash before U+2028/U+2029 is no
escape (`.`), so the string fails there; U+2028 alone is a string character.
- **Label references** `(!\s*j[a-z]+\s+)@[fb]` / `…[A-Z._?$@][\w.?$@~#]*` (`i`): only right
  after a `!` (the `asm` token's own first character, or another `!`): `jmp @b` is a reference,
  `@foo` gives an anonymous `@f` then `oo` (no `\b` after `[fb]`).
- **keyword** `\b(?:extern|global)\b[^;\r\n]*` (`i`) runs to a `;`, CR or LF (U+2028 included);
  `\b(?:CPU|DEFAULT|FLOAT)\b.*` is case-sensitive.
- **function** `^([\t ]*!\s*)[\da-z]+(?=\s|$)`: the first word after `!`, only if whitespace
  or the end follows (`!mov,` none). `function-inline` `(:\s*)[\da-z]+(?=\s)` needs whitespace
  after (not the end).
- **register**: every alternative is word characters between two `\b`, so a match is a whole
  word one alternative takes entirely (`mm123456…` of any length, `r15d`, `xmm15`; `eaxx` none).
- **asm number** `(?:\b|-|(?=\$))(?:…9 alternatives…)\b` (`i`): tried at each start in the
  regex's order, with the final `\b` deciding between them: `0x1.g` is `0x1` (the fraction path
  fails, the plain hex path ends at the `.`), `1.5.e-3` is one number (`\.?e` takes the second
  dot), `-0x1` includes the `-`, `$1f` matches by `(?=\$)` or `\b`. Digit runs are only taken whole (a
  shorter run leaves a digit next, which no later part takes and which is no `\b`).
- **number** `(?:\$[\da-f]+|\b-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\b` (`i`): `-` belongs to
  the number only after a word character (`\b` before `-`: `x-5` is `-5`, ` -5` is `5`); `.5`
  after a word character is a number (`a.5`), after a space not; `1.5e` is `1` (backs off to
  before the `.`).
- **function** `\b\w+(?:\.\w+)?\s*(?=\()`: `a.b.c (` is `b.c ` (the first word followed by
  `.c` would need `(` next); the trailing whitespace (line breaks too) is part of the token.
- **operator**: `@*p`, `@x`, `?lbl`, `*p$` are one operator each (`(?:@\*?|\?|\*)\w+\$?`);
  `@*` alone is `@` then `*`.
- `#\w+\$?` is a `tag` (`#PB_Any`, `#CONST$`); `#` alone is not.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy of `purebasic.ts`, restored with `cp`):

| Bug                                                                     | Caught by                                                         |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| asm number: no plain-hex fallback once `0x1.` has a dot (backtracking)  | `asm > number[0]`, random input (all kinds), `pbfasm`             |
| asm: the `^[\t ]*` lookbehind may start before `from` (lookbehind edge) | `asm[0]`, `asm > function[0]`, `asm > label[0]`                   |
| asm string: `\` before U+2028 an escape (escape / line-terminator rule) | `asm > string[0]`                                                 |
| label references: `j` case-sensitive (case folding)                     | both label-reference matchers, random input (all kinds), `pbfasm` |
| comment: `.*` stops at `\n` only (line-terminator rule)                 | `comment[0]` (both), random input (all kinds), `pbfasm`           |
| function: a word that starts before `from` accepted (`\b` edge)         | `function[0]`                                                     |

After review, the register alternatives got pieces for every list member and near misses (`fs`,
`es`, `ds`, `ss`, `di`/`rdi`, `esp`/`rsp`/`rbp`, `cx`/`dx`, `ch`/`dl`, `st7`, `ymm9`, `dr0`,
`tr0`, `r8b`/`r8w`/`r8d`, `r99`, `mm7`; `as`, `ex`, `rbh`, `st10`, `xmm100`, `cr10`, `r100`,
`r8x`). Before them, dropping `f` from `[cdefgs]s` passed every test. Now each of 29 single
edits of `isRegister` (one letter dropped from `xyz`, `cdt`, `bwd`, `cdefgs`, `abcd`; one of
`bp`/`di`/`si`/`sp`, `h`/`l`, `e`/`r` dropped; `r\d\d?[bwd]?` or `[xyz]mm\d\d?` shortened) fails
`asm > register[0]` and the random-input tests.

## Growth

`check-language`'s growth search flags a different handful each run, all at 5-6 ms for 16k
characters (the timer's and the garbage collector's range), on a loaded machine. The first run
flagged `}.5`, the last `! @@:0d99r123` (4.9 / 8.1 / 36.2 / 187.5 ms at 16k / 64k / 256k / 1M),
another one twelve: `! jmpx @EndProcedure\n`, `! jmpx @0b101`, `-11.`, `-0x1`,
`! jne label1`, `18*p$;        x`, `'c'2.5t2.5t`, `1.5e10`, `0x1p+st0`, `! j @b`, `2.5t`,
`!j @b0t12#$`. Probed by hand at 16k / 64k / 256k / 1M (ours, ms) all are linear, e.g. `}.5`
9.3 / 11.6 / 65.9 / 251.9, `0x1p+st0` 7.4 / 28.3 / 61.7 / 328.8, `! j @b` 7.9 / 16.2 / 105.5 /
430.9. The steepest, `-11.` (three tokens per four characters), grows about 7x from 256k to 1M,
exactly as Prism does on it (64k / 256k / 1M: ours 35.6 / 130.2 / 710.0, Prism 37.5 / 145.7 /
711.8): the cost of a million tokens, not of a scan (`a(`, `2.5t`, `x.y` alike for both).

After the review's fixes, the search flagged twelve more at 5-8 ms for 16k (`f (`, `&&`, `.a(`,
`-5`, `! x: inc eax`, `!jz\t@B!ENDIF`, mixed corpus lines). By hand, 64k / 256k / 1M (ms, best
of 3, load average near 20): `&&` ours 12.0 / 155.1 / 285.7, Prism 53.0 / 140.2 / 700.1; `-5`
ours 56.5 / 241.4 / 1,047.6, Prism 32.7 / 165.0 / 693.1; `.a(` ours 55.8 / 353.6 / 727.8, Prism
48.7 / 195.5 / 785.6. Both are linear: a token every one or two characters, and each step is
noise from the load.

Probed by hand (ms, best of 3, ours / Prism), the rematch cascades and unclosed constructs:

| Unit        | 4k        | 16k        | 64k          | ours 256k / 1M |
| ----------- | --------- | ---------- | ------------ | -------------- |
| `";"`       | 7.6 / 3.6 | 2.9 / 42.6 | 9.8 / 454.6  | 59.3 / 219.5   |
| `';'`       | 3.7 / 3.5 | 2.0 / 27.1 | 10.4 / 370.9 | 46.0 / 224.9   |
| `"a\`       | 1.5 / 8.5 | 3.1 / 201  | 19.6 / 2,919 | 61.9 / 320.8   |
| `"#x;"`     | 0.3 / 1.2 | 1.0 / 14.5 | 5.0 / 212.2  |                |
| `";'"`      | 0.3 / 1.5 | 1.3 / 19.0 | 5.9 / 259.3  |                |
| `"\";`      | 0.9 / 1.6 | 3.0 / 18.0 | 13.5 / 254.8 |                |
| `!";"`      | 6.2 / 6.8 | 4.9 / 32.5 | 36.7 / 358.5 | 136.9 / 583.9  |
| `! jmp ";"` | 1.1 / 2.9 | 3.2 / 10.0 | 15.0 / 129.2 | 86.5 / 339.1   |

Prism is quadratic on these (a string swallows the comment that starts inside it, and the
comment is matched again to the end of the line from after the string; or each quote's string
scans to the end of the line). Ours is linear: the comment finds `;` by lookup and its line end
from the line-end table, and string bodies are memoized per quote kind (clike's for the top
level, three `pbfasm-string-*` memos inside `asm`). These eight are `growth` cases in
`purebasic.test.ts`.

Also probed, linear for both: `;x\n`, `a(`, `"\n;`, `'"\n;`, `!"`, `!"a\`, ``\n!`a\``,
`\n!';"`, `` \n!"` ``, `\n! jmp `, `\n!:`, `\n!1`, `\n!-`, `!!\n`, `x`, `";(`, `";!`, and
(fast for both: everything after the first `;` is one comment) `";`, `';"`, `"a;`, `";'`,
`'a;"`, `"a;'`, `` !`;` ``, ``!`;'``, `!'a;"`.

## Speed

From `check-language` after the review's fixes: `warmMs {"ours":19.9,"prism":18}`, ratio
1.11 (cold 179.6 / 91.8 on the loaded machine). Before them (292 corpus files, 235,324 characters):
`warmMs {"ours":22.5,"prism":18.4}`, ratio 1.22; cold 108.2 ms against 60.5 ms (other runs on
this loaded machine: 25.5 / 19.2, ratio 1.33; 17.1 / 11.4, ratio 1.5). Linear everywhere, within 2x of
Prism warm.

Constant factor: top-level `operator` and `number` are tried at every character of a run with no
token. A review measured them 30-50x Prism and 10-20x `basic` on such runs (16k spaces: 37 ms),
from a closure that `operatorLength` allocated per call and the rest array of `firstBounded`
(and a closure per `decimalAt` call). With those gone (best of 5, warm, ours / `basic` / Prism,
ms): 16k spaces 1.5 / 1.7 / 0.2, 256k `$` 21.1 / 24.4 / 4.0, 256k `f ` 26.0 / 75.7 / 4.2, 256k
`a` 17.3 / 23.2 / 4.8, 16k `0x1.` 3.7 / 3.7 / 1.4: on par with `basic`, still about 5x Prism
on text with no tokens (Prism's one native regex search per pattern against our character loop).

## For a reviewer

- The corpus is RosettaCode's PureBasic solutions (284 files) and Prism's 8 fixtures.
  `test/corpus/github.json` lists no PureBasic files, and no PureBasic sources exist on this
  machine (the only `.pb` files are protobuf binaries), so `test/corpus/purebasic.txt` lists
  none. Real inline-FASM (`!` lines) is rare in RosettaCode: the `asm` grammar rests mostly on
  the fuzz pieces and the per-matcher regex comparison.
- `operator`'s `@\*?` branch: `@*` followed by no word character falls back to `@` alone (then
  `*` on its own), as the regex's `\*?` gives the `*` back and `\w+` fails at it.
