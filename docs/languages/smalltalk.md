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
  quotes after an unclosed one are doubled pairs). The body scan jumps from quote to quote
  (`nextOccurrence`) and is memoized per quote kind after 64 steps (`smalltalk-comment`,
  `smalltalk-string`), storing the close or the last doubled quote as in sql.ts.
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

The lookbehind bug only shows in the matcher comparison: `block-arguments` isn't greedy, so the
engine calls it on a fragment, where `from - 1` before the fragment's start doesn't exist. The
matcher keeps the regex's behaviour with `lastIndex` anyway.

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

## Speed

From `check-language` (220 corpus files, 69k characters), the final run: warm ours 4.3 ms,
Prism 3.2 ms (1.33x); cold ours 24.8 ms, Prism 19.6 ms. Earlier runs gave warm 4.2 / 3.3 ms and 3.8 / 4.2 ms
(0.9x), cold 19.5 / 18.9 ms: at these sizes the ratio moves with the machine's load.

## Corpus

No Smalltalk files exist on this machine (`/nix/store`, `/usr/share`, `~`), so
`test/corpus/smalltalk.txt` lists none. The corpus is 209 of RosettaCode's 625 Smalltalk
solutions, plus Prism's 11 fixtures. `test/corpus/github.json` has no `smalltalk` entry; the
Smalltalk repositories it does list (OpenSmalltalk/opensmalltalk-vm, dolphinsmalltalk/Dolphin,
bonzini/smalltalk) are under `iecst`, by the shared `.st` extension.
