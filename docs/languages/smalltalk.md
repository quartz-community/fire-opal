# smalltalk

`src/languages/smalltalk.ts`: prism-smalltalk.js as Obsidian loads it. No other component
modifies it, it requires no other language and it has no hook; the effective grammar
(`scripts/dump-grammar.ts smalltalk 3`) is prismjs 1.30.0's file. Prism knows it only as
`smalltalk`. Its two inside grammars (`block-arguments`, `temporary-variables`) are its own. No
shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` `"(?:""|[^"])*"` and `string` `'(?:''|[^'])*'` (greedy): a doubled quote continues,
  the first quote that isn't doubled closes; line breaks are fine inside. Unclosed, the regex
  gives the last doubled quote back and closes on its first half (`"x""` is the comment `"x"`,
  then `"`); without any doubled quote it is no match, and no later quote can match either (all
  quotes after an unclosed one are doubled pairs). The body scan reads a quote right where the
  previous doubled pair ends directly and otherwise jumps to the next one (`nextOccurrence`), and
  is memoized per quote kind from the 65th step on (`smalltalk-comment`, `smalltalk-string`),
  storing the close or, unclosed, the last doubled quote. A scan records and reads positions only
  from its 65th step on, so both the recording scan and the reader reached the position `k`
  through the doubled pair at `k - 2`: a stored last doubled quote is that pair or a later one,
  and the reader takes it unconditionally (an earlier `-v - 2 >= k` filter was dead code, see
  "Planted bugs").
- `char` `\$.` (greedy): `.` refuses LF, CR, U+2028 and U+2029 (`$` then a line break is no
  `char`; the `$` stays plain text). `$$` is one char.
- `symbol` (`i`, no `u`: only ASCII letters fold, `#é`, `#_` and `#ſ` are no symbols): `#` and
  an alphanumeric run; `#-` (never `#--`); `#` and one of `+/\*~<>=@%|&?!`, doubled when the
  same character repeats (`#++`, `#||`, but `#+-` is `#+`); `#` alone before `(`.
- `block-arguments` `(\[\s*):[^\[|]*\|` (lookbehind, not greedy): the `[` must be in the
  fragment (at `from` or later); `\s` is JavaScript's (U+00A0, U+2028, …); the argument run
  stops at the first `[` or `|`, so `[:a [ :b |` gives the block at the second `[` only. Inside:
  `:[\da-z]+` (i) and `|`.
- `temporary-variables` `\|[^|]+\|`: `||` is skipped (its second `|` may open the next one), so
  `|| a |` gives `| a |`. Inside: `[\da-z]+` (i) and `|`.
- `number[0]` `\d+r-?[\dA-Z]+(?:\.[\dA-Z]+)?(?:e-?\d+)?` has no `i` and no `\b`: `r` and `e`
  lower case, radix digits upper case only (`16rff` is no radix number; `16rFFe` takes `e` only
  with digits after it); `-` only when a digit or capital follows (`16r-x` is none); it starts
  inside a word (`x2r1` gives `2r1`). `2e-` keeps `2` (the `-?` backs off, then `\d+` fails at
  `-`).
- `number[1]` `\b\d+(?:\.\d+)?(?:e-?\d+)?`: `\b` before the digit (`x2`, `_3` give none),
  `1.` stays `1`, the exponent's `e` is lower case only.
- `operator`: `:` alone, `~` alone and a single `\` are no operators (`:` is punctuation);
  `\\`, `~~`, `~=`, `:=`, `//`, `>>`, `>=`, `<=`, `==` are two characters.

## Planted bugs

Each bug was planted alone in a copy of `smalltalk.ts` (`cp` to the scratch directory), the
suite (`test/parity/smalltalk.test.ts`) run, and the file restored from the copy (checked with
`cmp`):

| Bug                                                                   | Caught by                                                  |
| --------------------------------------------------------------------- | ---------------------------------------------------------- |
| unclosed quote: no give-back to the last doubled quote (backtracking) | `comment[0]`, `string[0]`, random tokens (all three kinds) |
| exponent `e-` taken without a digit after it (backtracking)           | `number[0]`, `number[1]`, random tokens (all three kinds)  |
| `block-arguments`: `[` allowed at `from - 1` (lookbehind edge)        | `block-arguments[0]` only (see below)                      |
| `char`: only LF refused after `$` (line terminators)                  | `char[0]`, random tokens (all three kinds)                 |
| radix digits accept lower case (case folding: no `i` on this regex)   | `number[0]`, random tokens (all three kinds)               |
| `[\da-z]` with `i` doesn't fold upper case (case folding)             | `symbol[0]`, both `variable[0]`, random tokens, real files |
| `block-arguments`: `\s` only space, tab and LF (whitespace rule)      | `block-arguments[0]`, random tokens (all three kinds)      |
| one memo name for both quote kinds                                    | not caught: equivalent (see below)                         |
| memo read: the stored last doubled quote dropped (keeps its own)      | random tokens (all three kinds), since the long pieces     |
| scan: a quote at `k` taken as at `k + 1` (direct-read fast path)      | `comment[0]`, `string[0]`, random tokens, real files       |

The lookbehind bug only shows in the matcher comparison: `block-arguments` isn't greedy, so the
engine calls it on a fragment, where `from - 1` before the fragment's start doesn't exist. The
matcher keeps the regex's behaviour with `lastIndex` anyway.

The dropped memo give-back was found by a review: it survived the first suite (22/22), because
no input was 256 characters or longer (the index's minimum) with an unclosed chain of more than
64 doubled quotes that a second scan, started from inside the chain by a rematch, reads from the
memo. The pieces now have such chains (66 pairs of each quote kind, alone, after an opener `"`,
`'`, `$"`, `$'`, `'"'`, `"'"`, and with a letter after each pair); with them the suite fails on
the plant (random input, with other whitespace, long random input), and on the reviewer's
256-character input ours ended the last comment one doubled pair early. The review's other plant,
the filter `-v - 2 >= k` loosened to `>= 0`, survived and is equivalent: as above, a stored last
doubled quote below `k` can only be `k - 2`, which the reader already holds, so the filter was
removed.

The shared memo is equivalent: every position the quote scan visits (and records) is right after
a quote of its own kind (after the opener, or after a doubled pair), so the comment scan's and the
string scan's keys can never be the same position. Separate names are kept for clarity.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) reported 11 of 589 inputs above 8x
between 4k and 16k characters on the first run. All are rematch cascades of the three greedy patterns
(`comment`, `char`, `string`) where Prism is quadratic as well, e.g. `$"` (Prism 20.5x), `""'"`
(17.8x), `'x''"` (15.3x). For `$"` repeated: `comment` matches `"$"`, `"$"`, …; `char` then
matches `$"` at the first `$`, which overlaps the first comment and leaves `$"` as text; the
rematch of `comment` finds `"$"` starting at that `"`, which overlaps the next comment, and so on
to the end of the text; then `char`'s next match does it all again. Our engine runs Prism's
algorithm step for step, so it does the same work. Where the growth search's ratio for Prism
was below 8x (`'"#!!` 6.9x, `$"""| a |` 11.4x vs ours 20.7x, and two short ones at 7–28 ms),
re-timing at larger sizes shows Prism quadratic too:

| Unit          | Prism 4k / 16k / 32k (ms) | Ours 4k / 16k / 32k (ms) |
| ------------- | ------------------------- | ------------------------ |
| `$"`          | 123.4 / 3846.6 / 13650.8  | 213.4 / 4636.2 / 17893.3 |
| `""'"`        | 19.7 / 240.2 / 886.1      | 48.0 / 714.9 / 2757.5    |
| `'"#!!`       | 9.3 / 148.4 / 596.9       | 12.7 / 227.4 / 1013.8    |
| `$"""\| a \|` | 12.2 / 130.6 / 536.1      | 19.3 / 324.2 / 1524.1    |
| `'x''"`       | 9.7 / 190.4 / 678.4       | 13.2 / 230.2 / 1088.8    |

Probed by hand (4k / 16k, Prism then ours): `"'` 56 / 1132 vs 103 / 1729; `'"` 66 / 995 vs
84 / 1633; `"$` 159 / 2839 vs 245 / 4871; `$"'` 75 / 1327 vs 113 / 2059; `"'$`, `'$"`,
`"""'`, `'''"`, `"x\n'`, `'x\n"`: all quadratic in both, the same cascade. Ours is 1.2x to 3x
slower than Prism on them: the profile of `"$` at 16k is the engine's `matchGrammar` and the
garbage collector (about 60%), the quote matchers about 30% (one `nextOccurrence` lookup per
rematch step, where Prism's regex reads two characters). Fixing them needs a single-pass stage
that reproduces the cascade's result (as noted for JSON in AGENTS.md); not done here.

Where Prism is quadratic and ours linear (in `test/parity/smalltalk.test.ts`, `growth`): the
second `check-language` run flagged `'''16r1F.e""""` (8.5x at 5 ms), and `'''x""""` behaves
alike. Both put a doubled single quote before a comment of doubled double quotes, so strings and
comments keep overlapping and Prism rescans; ours finds quotes by lookup (`nextOccurrence`) and
memoizes the quote scans:

| Unit             | Prism 16k / 64k / 256k / 1M (ms) | Ours 16k / 64k / 256k / 1M (ms) |
| ---------------- | -------------------------------- | ------------------------------- |
| `'''16r1F.e""""` | 3.6 / 37.9 / 577.9 / 8915.7      | 2.2 / 5.7 / 28.1 / 135.9        |
| `'''x""""`       | 4k–64k: 1.0 / 4.0 / 60.0         | 4k–64k: 1.0 / 1.5 / 6.8         |

The same run flagged `#~` (16.7x) and `#\` (9.0x) at 6–9 ms: re-timed at 16k / 64k / 256k / 1M
characters both are linear in both (`#~` ours 1.9 / 9.7 / 58.4 / 245.0 ms, Prism 1.3 / 5.5 /
51.0 / 227.3; `#\` ours 1.4 / 12.3 / 57.2 / 251.0, Prism 0.9 / 6.8 / 46.1 / 227.0): timer
resolution and garbage collection at a few milliseconds.

Linear in both (no growth test): every single piece, unclosed `"x`, `'x`, `[:`, `[:x`, `[:x [`,
`|`, `| a`, `||`, `#`, `$\n`, `1r`, `16r1`, `1e-`, long doubled-quote chains (`""""""""$`,
`$''''`, `""""""'x`, `'''x`, `"""x`, `'''""""`, `"""''''`), `#"`, `[:"`, `| "`, `[:'x|`,
`|'|`. `'''x"` is quadratic in both (4k / 16k / 64k: Prism 8.9 / 122.1 / 2633.4 ms, ours
11.3 / 182.4 / 3835.8), the same kind of cascade as above.

The growth search's REVIEW list changes from run to run (its pairs and triples are drawn at
random), so the units above are examples of the cascade, not a complete list. Later runs and a
review flagged these, all quadratic in both, the same cascade (ms, Prism then ours):

| Unit                            | Sizes          | Prism                 | Ours                  |
| ------------------------------- | -------------- | --------------------- | --------------------- |
| `'"'[ :a :b \| a + b]\|é ſ x\|` | 4k / 16k / 64k | 2.8 / 20.9 / 343.7    | 3.9 / 26.7 / 461.0    |
| `'"'//'`                        | 4k / 16k / 64k | 5.0 / 74.0 / 1432.7   | 6.9 / 130.7 / 2294.8  |
| `"'`                            | 4k / 16k / 64k | 49 / 746 / 16036      | 80 / 1394 / 26017     |
| `'"`                            | 4k / 16k / 64k | 45 / 764 / 17329      | 76 / 1408 / 27310     |
| `"""'`                          | 4k / 16k / 64k | 12 / 211 / 3843       | 31 / 636 / 11726      |
| `'''"`                          | 4k / 16k / 64k | 12 / 201 / 3781       | 20 / 360 / 6193       |
| `"$`                            | 4k / 16k / 64k | 138 / 2545 / 51874    | 239 / 4383 / 82313    |
| `$">>`                          | 4k / 16k / 32k | 46.1 / 489.4 / 2008.1 | 51.8 / 862.6 / 3519.0 |
| `'$''"x""`                      | 4k / 16k / 32k | 20.6 / 316.9 / 1469.5 | 37.4 / 709.3 / 2976.5 |
| `x1'"'`                         | 4k / 16k / 32k | 21.3 / 329.6 / 1512.1 | 30.1 / 566.0 / 2446.2 |
| `'"'#\[`                        | 4k / 16k / 32k | 15.1 / 260.7 / 1092.6 | 22.0 / 429.1 / 1735.0 |
| `^2e10'"'`                      | 4k / 16k / 32k | 9.1 / 141.4 / 555.6   | 12.1 / 221.4 / 944.5  |
| `"""'42`                        | 4k / 16k / 32k | 5.4 / 80.5 / 342.0    | 8.4 / 154.3 / 680.1   |
| `'''"'"2r1e-`                   | 4k / 16k / 32k | 6.2 / 132.0 / 376.1   | 10.2 / 187.8 / 690.9  |
| `'"'` + 66 × `""`               | 4k / 16k / 64k | 0.4 / 2.4 / 26.3      | 2.3 / 6.3 / 88.4      |
| `'"'` + 66 × `""` + `36rZZ.AB`  | 4k / 16k / 32k | 0.1 / 1.5 / 5.8       | 0.4 / 4.6 / 18.0      |
| `#~~'"'` + 66 × `""` + `-1`     | 4k / 16k / 32k | 0.1 / 1.6 / 6.0       | 0.4 / 4.9 / 19.3      |

The `"'` to `"$` rows are the review's probes, from before the direct-read fast path below
(`"""'` was 3.05x Prism at 64k there); the other rows are after it. Also flagged, and linear in
both: `$` + 66 × `""` (4k / 16k / 32k: ours 0.1 / 0.8 / 1.8 ms, Prism 0.0 / 0.0 / 0.1) and
`'"'` + 66 × `""` + `$` + 66 × `""` + `16r1F` (ours 1.9 / 4.0 / 9.0, Prism 0.2 / 0.6 / 2.0): a
fixed cost of a few milliseconds (the index and the memo), not growth. `$ 'x"x`, `"""'x1.e`,
`'"16r-x` and `$"#<=[:x | x]` (flagged in the review's run), and `$ '"'""` (the final run: ours
18.8x, Prism 16.6x) are further combinations of the same
cascade. Linear in both, by hand: `[:[:[:`, `[:a [:b`, `[ :x`, `| |x`, `|x`, `#`, `16r1F.`,
`"x""`, `'x''`, `$'`, `'$`, `[:x ['`. No input was found quadratic in ours where Prism is linear.

The long doubled-quote pieces (added for the memo, see "Planted bugs") made the growth search
flag `'"'` + 66 × `""` at 14.7x against Prism's 3.4x at 2 ms: in that cascade nearly every scan
runs its 64 steps before reaching the memo, and each step was one `nextOccurrence` lookup (a
binary search in the occurrence table), where Prism's regex reads two characters. The scan now
reads the quote right at `k` directly and looks up only when it isn't there: 64k characters of
that unit went from 591 ms to 78 ms (Prism 24 ms), and the cascade rows timed after it are at
most about 3.4x Prism (the chain units) and 2.4x (the others).

## Speed

From `check-language` (220 corpus files, 69k characters), the final run: warm ours 3.3 ms,
Prism 2.7 ms (1.21x); cold ours 48.2 ms, Prism 21.0 ms (cold moves with the machine's load: the
run before gave 20.8 / 11.7 ms). Before the review: warm 4.3 / 3.2 ms
(1.33x), cold 24.8 / 19.6 ms. Earlier runs gave warm 4.2 / 3.3 ms and 3.8 / 4.2 ms
(0.9x), cold 19.5 / 18.9 ms: at these sizes the ratio moves with the machine's load.

## Corpus

No Smalltalk files exist on this machine (`/nix/store`, `/usr/share`, `~`), so
`test/corpus/smalltalk.txt` lists none. The corpus is 209 of RosettaCode's 625 Smalltalk
solutions, plus Prism's 11 fixtures. `test/corpus/github.json` has no `smalltalk` entry; the
Smalltalk repositories it does list (OpenSmalltalk/opensmalltalk-vm, dolphinsmalltalk/Dolphin,
bonzini/smalltalk) are under `iecst`, by the shared `.st` extension.
