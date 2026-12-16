# powershell

`src/languages/powershell.ts`: prism-powershell.js as Obsidian loads it. No other component
modifies it, it requires no other language and it has no hook. The effective grammar
(`scripts/dump-grammar.ts powershell 3`) is prismjs 1.30.0's file. Prism knows it only as
`powershell`. The one inside grammar is the double-quoted string's (`function`, `boolean`,
`variable`); its `function` (a `$( … )` subexpression) has PowerShell itself inside, and its
`boolean` and `variable` are the top-level pattern objects (shared, as in Prism). No shared file
changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `i` without `u` everywhere it is used: only ASCII letters fold (`ſ` and `K` don't match `s`
  and `k`; `[ſ]` is no namespace, `Get-ſ` no cmdlet).
- `comment[0]` ``(^|[^`])<#[\s\S]*?#>`` (lookbehind, not greedy): the close is the first `#>`
  from two characters after `<#` (`<#>` doesn't close itself; `<##>` does). A `<#` after a
  backtick is skipped and the next `<#` tried. Without a `#>` no later `<#` closes either, so the
  matcher stops there. `^` is the fragment's start.
- `comment[1]` ``(^|[^`])#.*``: any `#` not after a backtick, to the line end (`\r`, `\n`,
  U+2028, U+2029). `` `<# `` gives a line comment from the `#`.
- `string[0]` ``"(?:`[\s\S]|[^`"])*"`` (greedy): a backtick escapes any character, line breaks
  too.
  The units of the body are a backtick and the character after it, or one other character, so a
  unit starts after every character that isn't a backtick: a `"` is escaped exactly when the run
  of backticks before it is odd, whatever the string's start. The matcher goes from `"` to `"`
  (`nextOccurrence`) and checks the run backwards (runs over 32 are remembered per quote,
  `powershell-dq-run`); the walk is memoized (`powershell-dq`). Unclosed: no later `"` closes
  either. A backtick as the last character fails it like no close.
- `string[1]` `'(?:[^']|'')*'` (greedy): the loop takes `''` pairs greedily; unclosed, the regex
  gives the last pair back and closes on its first half (`'a''b` gives `'a''`; `'''` gives `''`).
  Walked from quote to quote, memoized (`powershell-sq`, the same encoding as SQL's quoted
  names).
- `namespace` `\[[a-z](?:\[(?:\[[^\]]*\]|[^\[\]])*\]|[^\[\]])*\]` (i): every character has one way
  through (`[` opens a level, `]` closes one, the third level `\[[^\]]*\]` runs to the first `]`,
  `[` included, across lines), and no loop can stop on a `]`, so a failure at one `[` is final
  for that start. Deeper nesting than the regex allows (`[a[b[c[d]]]]`) closes early
  (`[a[b[c[d]]]` with a `]` left over). Both levels are memoized on the whole text (see Growth),
  with an end past the fragment counting as no match.
- `boolean` `\$(?:false|true)\b` (i) and `variable` `\$\w+\b`: `$true1`, `$true_` are variables;
  `$true-` and `$TRUE!` booleans. `${x}`, `$$` and `$é` give nothing.
- `function[0]` `\b(?:Add|…|Write)-[a-z]+\b` (i): the verb is a whole `\w` run (no `\b` inside
  one), then `-`, ASCII letters, and no `\w` after them (`Get-Item2`, `Get-Item_` fail;
  `Get-Itemé` matches `Get-Item`, é not being `\w`). `ConvertFrom-` and `ConvertTo-` after
  `Convert` fails its `-`.
- `function[1]` and `keyword`: alternatives of letters between `\b`s, so a match is exactly a
  whole `\w` run equal to one of them, ignoring ASCII case (`cpx`, `ls1`, `iff` give nothing).
- `operator` `(^|\W)(?:!|-(?:…)\b|-[-=]?|\+[+=]?|[*\/%]=?)` (i, lookbehind): needs a non-word
  character before (or the fragment's start): `a-eq` and `x+1` have no operator, `1-1` neither,
  `)-` does. The word operators end in `\b`, so they are whole runs after the `-`: `-eqx` and
  `-eq1` give `-`, `-bnot` gives `-` (not in the list), `-NotMatch` folds. `---` gives `--` then
  `-` (the second `-` follows a `-`, a non-word character).
- Interpolation ``(^|[^`])\$\((?:\$\([^\r\n()]*\)|(?!\$\()[^\r\n)])*\)`` (inside
  double-quoted strings, not greedy): one level of nested `$( … )`; a nested one must close
  before any `(`, CR, LF or the end, or the whole match fails at that `$(` (the outer loop
  refuses a `$(` that isn't a nested group). Only CR and LF stop it: U+2028 is taken. A string's
  content starts with its `"`, so `^` only holds after an earlier `$( … )` token (`"$(a)$(b)"`
  gives two; after a backtick, ``"$(a)`$(b)"`` one).

## Planted bugs

Each bug was planted alone in a copy of `powershell.ts`, the suite
(`test/parity/powershell.test.ts`) run, and the file restored from the copy (`cp`, checked with
`cmp`):

| Bug                                                                      | Caught by                                            |
| ------------------------------------------------------------------------ | ---------------------------------------------------- |
| `'…`: no giving back of the last `''` when unclosed (backtracking)       | `string[1]`, random tokens (all three kinds)         |
| operator lookbehind: `_` taken as a non-word character (lookbehind edge) | `operator[0]`, random tokens (all three kinds)       |
| a run of more than 32 backticks before `"`: parity flipped (escape rule) | `string[0]`, random tokens (all three kinds)         |
| cmdlet noun: only lower-case letters (case folding)                      | `function[0]`, random tokens (all three), real files |
| interpolation: U+2028 stops `$( … )` like CR/LF (line-terminator rule)   | `string[0] > function[0]`, random tokens (all three) |
| interpolation: a `(` inside a nested `$( … )` allowed                    | `string[0] > function[0]`, random tokens (all three) |
| namespace: a root end past the fragment counts (`inFragment` relaxed)    | random tokens (all three kinds), real files          |
| namespace: both levels share one memo                                    | random tokens (all three kinds), after adding pieces |
| `'` and `"` walks share one memo                                         | not caught: equivalent (see below)                   |

The shared namespace memo survived at first: no piece made a scan longer than 64 steps (where
`memoized` starts recording), and none made the scan from one `[a` fail so that the next `[b`
inside it was tried. The pieces now have long namespaces cut off by a comment
(`[a[b` + 70 × `x` + `[[c]]#`), and it is caught.

The shared quote memo is equivalent: `memoized` keys a walk by the positions it stands on, which
for the `"` walk always follow a `"` (the opening one or an escaped one) and for the `'` walk
always follow a `'` (the opening one or a `''`), so the two never read each other's entries.
Separate names are kept anyway.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) on the first run reported a
namespace family (`[a[ſ]`, `[a[[x]`, `$_[a[[x]`, … : ours 17x, 269 ms at 16k, Prism 14x, 40 ms)
and string cascades. The namespace scan from each `[a` runs to the end (the third level jumps to
each `]` and the second never closes), and each `[x]` in between is a match that starts a new
fragment, so a memo per fragment didn't help; both levels are now memoized on the whole text
(`located`), and the result mapped back to the fragment.

Probed by hand too (units repeated, compared with Prism at 1, 2, 3, 7 and 300 repetitions: all
give Prism's tokens): `"#"`, `'#'`, `"<#"`, `'<#'`, `<#"`, `<#'`, `#"\n`, `#'\n`, `"'`, `'"`,
`"#'`, `'#"`, `<#"#>'`, `'''"`, ``"`"'``, `"$(`, `"$($(`, `"$(a)$(`, `[a"`, `"[a`, `` `" ``,
`'`, `"`, `<#`, `[a[`, `"$("#\n`, `"#\n'`, `"<#'#>`, `'$("x")'"`. Where Prism is quadratic (or
worse) and ours linear, the unit is in `test/parity/powershell.test.ts` (`growth`):

| Unit     | Prism 4k / 16k / 64k (ms) | Ours 4k / 16k / 64k (ms) |
| -------- | ------------------------- | ------------------------ |
| `"#"`    | 8.3 / 69.1 / 832.6        | 5.0 / 5.3 / 22.4         |
| `"<#"`   | see below (cubic)         | 2.9 / 3.1 / 15.1         |
| `'<#'`   | 0.5 / 6.9 / 107.8         | 0.5 / 1.1 / 4.2          |
| `<#`     | 0.9 / 13.6 / 214.7        | 0.1 / 0.3 / 1.4          |
| `<#"`    | 1.1 / 17.0 / 259.4        | 0.1 / 0.3 / 1.2          |
| `<#'`    | 1.1 / 16.8 / 257.9        | 0.1 / 0.2 / 1.1          |
| `` `" `` | 5.5 / 74.6 / 1187.4       | 0.7 / 1.5 / 7.7          |
| `[a[`    | 8.4 / 59.1 / 873.1        | 3.0 / 1.9 / 10.8         |
| `[a[[x]` | 4.0 / 42.5 / 759.4        | 2.7 / 13.6 / 73.5        |
| `[a[ſ]`  | 5.7 / 55.2 / 958.6        | 6.9 / 16.8 / 80.6        |

`"<#"` repeated is cubic in Prism (2k / 4k / 8k characters: 18.8 / 148.5 / 1162.6 ms; ours
2.0 / 2.9 / 1.4 ms, and 68.8 ms at 256k): each string swallows the line comment that starts at
its `#`, and every rematch scans that comment's `.*` to the end of the text again. Ours finds
line ends and `<#`/`#>` by lookup.

**Quadratic in both (Prism's own rematch cascade), recorded:** two greedy string kinds that
swallow each other. A `'…'` match that ends inside the next `"…"` token removes it, the rematch
finds a new `"…"` that ends inside the next `'…'` token, and so on to the end of the text: each
greedy match at the top level sets off a cascade over the rest of the text, which flips every
later token. Ours is the same algorithm (the engine is Prism's, step for step) and as quadratic:

| Unit                       | Prism (ms)                          | Ours (ms)             |
| -------------------------- | ----------------------------------- | --------------------- |
| `"'`                       | 2k / 4k / 8k: 37.3 / 164.8 / 673.0  | 52.5 / 226.1 / 986.5  |
| `'"`                       | 2k / 4k / 8k: 41.2 / 163.3 / 693.6  | 48.6 / 223.3 / 1015.8 |
| `'''"`                     | 2k / 4k / 8k: 11.1 / 43.4 / 189.3   | 10.3 / 51.2 / 208.9   |
| `"#\n'`                    | 2k / 4k / 8k: 11.0 / 45.9 / 201.6   | 12.0 / 52.4 / 253.8   |
| `"$($'`                    | 4k / 16k / 64k: 25.2 / 437.5 / 9642 | 35.8 / 544.7 / 18021  |
| ``'$x''"'`#x``             | 4k / 16k / 64k: 29.6 / 537 / 9917   | 35.8 / 657.6 / 15494  |
| `'<#\nblock\n#>"`          | 4k / 16k / 64k: 5.0 / 100.1 / 1730  | 6.9 / 109.7 / 1798    |
| ``'"'`#x`` (growth search) | 16k: 1080 (18.6x for 4x)            | 1948 (21.6x)          |

The final growth search reports two inputs, both of this family: ``'"'`#x`` (ours 21.0x, 1502 ms
at 16k; Prism 18.0x, 956 ms) and the `if … else { exit 1 }` statement followed by
`'"'<#\nblock\n#>` (ours 11.8x, 30 ms; Prism 15.2x, 22 ms). Ours is 1–1.9x Prism's time there.
A profile of `"$($'` at 16k: most of it is the engine
(`matchGrammar`, garbage collection); about a fifth is the insides (`$( … )`, variables) of
string tokens that a later swallow removes: the engine queues a token's inside when it makes the
token and tokenizes it at the end, whether or not the token survived. Prism tokenizes it at once
too. Not changing the engine (shared) for this; skipping removed tokens there would help every
language with such cascades. Making these linear would need a single-pass stage that reproduces
the cascade's result, as the JSON note in AGENTS.md says.

The other reports of the final growth search (`"$([a[[x]` 11x at 14 ms, `[a[b@"\nhere $x\n"@`
9x at 6 ms, `}ls` 8.5x at 6 ms, Prism 8.9x on the last) are timer noise at a few milliseconds:
re-timed at 64k / 256k / 1M characters they are linear (`}ls` 11.7 / 34.8 / 165.1 ms,
`"$([a[[x]` 13.5 / 60.1 / 288.9 ms).

## Speed

From `check-language` (94 corpus files, 801k characters), the final run: see the last section
below. The first version walked both string kinds character by character through `memoized`;
real files with an apostrophe in a comment (`# don't`) make long string scans, and recording
every position in the memo made `SamplePSReadLineProfile.ps1` 5.4 ms against Prism's 1.4 ms (the
corpus 2.25x Prism warm). Walking from quote to quote (`nextOccurrence`, the escape decided by
the backtick run's parity) brought the corpus to 1.4x (per-file sum 14.1 ms against 9.9 ms).

Final `check-language` speed line: warm ours 15.5 ms, Prism 11.2 ms (1.39x); cold ours 45 ms,
Prism 32.2 ms. An earlier run on a busier machine gave 33.7 / 26.4 ms warm (1.27x).

## For a reviewer

- The escape rule for `"` (parity of the backtick run before it) is an argument, not a scan: it
  is tested by the matcher comparison and by pieces with runs of 1–3 and 32–35 backticks.
- Corpus: 94 distinct files (deduplicated by content) from this machine: PowerShell 7.6.4's own
  modules (`.psm1`, `.psd1`), npm/corepack/playwright shims, Python venv `Activate.ps1`,
  installer scripts. Most `.psd1` are data files (hashtables of strings).
