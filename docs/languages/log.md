# Log

`src/languages/log.ts`, from `prism-log.js` (no other component changes it, no hook). Token
types in Obsidian's order: `string` (greedy), `exception` (greedy, alias `javastacktrace`,
`language-javastacktrace`), `level` (five patterns), `property`, `separator` (alias `comment`),
`url`, `email` (alias `url`), `ip-address`, `mac-address`, `domain`, `uuid`, `hash` (alias
`constant` each), `file-path` (greedy, alias `string`), `date`, `time` (alias `number`),
`boolean`, `number`, `operator`, `punctuation`.

Obsidian loads `javastacktrace` before `log`, so `exception`'s inside is the Java stack trace
grammar (`src/languages/javastacktrace.ts`, tested in its own suite), not prism-log.js's
three-pattern fallback.

## Prism quirks reproduced

- **Strings**: the body stops at CR or LF only, so U+2028 and U+2029 are string characters, but
  `\` before any line terminator (U+2028 too) is no escape and fails the string. `'` opens no
  string before `s `/`t ` or before a space and a word character (`Can't `, `Susan's `,
  `' a`), case-sensitively.
- **Exceptions**: the name is a whole `[\w.]` run (start: `[a-z]`, lower case only, after `^` of
  the text or a non-`[\w.]` character) ending in `Error:` or `Exception:`. At least one stack
  line has to follow, joined by CR, LF or CRLF only: a summary line that ends in U+2028 is no
  exception. `at` needs a space or tab and at least one more character (`at ` at the end of a
  line ends the trace). The regex's last group (`... .*`) can never add anything: such a line is
  already one of the loop's `\.{3}.*` lines.
- **Levels** are case-sensitive whole words; `CRIT|CRITICAL` and `WARN|WARNING` fall through to
  the longer word by `\b`; `FINE` (debug) is not `FINER`/`FINEST` (trace).
- **Properties** (`i`, `m`): none of the name's parts can take a `:`, so the match ends at the
  first `:` and needs `\s` after it inside the fragment. A `/` is a name character only between
  two word characters (`\b\/\b`); groups start with `.` or a space (not a tab), an optional
  `(`, a word character, and may end in one `)`. Every part is decided by the next character:
  nothing that is given back can start the next part.
- **Separators**: only the first alternative has the lookbehind group: `x---` is a token at the
  dashes; `+---` and `-+---` give none (the dashes inside a run are preceded by `-`); `===`,
  `***` and `- - ` need no lookbehind. `^` holds after CR and U+2028/U+2029 too.
- **URLs** give the run back to its last character that isn't `>` or `.` (`https://x.org/a.`
  ends before the dot; `http://>.` is none).
- **E-mail and domains** are lower case only (no `i`), need whitespace before (or the fragment's
  start) and after (inside the fragment), and the domain's last label at least two characters.
- **IP addresses**: a group of four digits fails the whole address (`1234.1.1.1`,
  `1.2.3.1234`). **Hashes** are exactly 32 or 64 hex characters as a whole word.
- **File paths** (`i`, greedy): `C:\…`, `c:/…` after a non-word character, or `/`, `./`, `../`
  plus a word character after `^` of the text or one of `\s : [ ] ( > |`. `.../a` is none.
- **Dates** (`i`): `2024-01-15` is the first alternative only with `T` or whitespace followed by
  `h:` or `hh:` (the lookahead's characters are not part of the token); otherwise the second
  alternative (`\d{1,4}[-/ ](…)[-/ ]\d{2,4}T?\b`) takes it, where `T` counts only if a non-word
  character follows. Day names need whitespace after them (no `\b`): `Mon Jan 15`,
  `Mon  Jan  5`, `Mon 15`, `Jan 15`; three spaces fail.
- **Times**: a fraction whose zone and `\b` fail is dropped, and the time ends before its `.`,
  `,` or `:` (`10:20:30.5x` is `10:20:30`). `Z` is upper case only; zones are `[+-]hh:?mm` with
  at most one whitespace before.
- **Numbers** (`i`, lookbehind `[^.\w]` or `^`): `0x`, `0o`, `0b` runs, else
  `v?\d[\da-f]*(?:\.\d+)*(?:e[+-]?\d+)?[a-z]{0,3}`, then a non-word character that isn't `.`
  followed by a word character. `1e+5` is `1e` (the hex run takes the `e` and the regex is
  already done), `0b12` is a number by the last alternative, `3abcd` is none.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy of `log.ts`, restored with `cp`):

| Bug                                                                            | Caught by                                                               |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| url: no give-back to the last character that isn't `>`/`.` (backtracking)      | `url[0]`, random input (all three kinds), real files                    |
| exception: lookbehind character at `from - 1` accepted (lookbehind edge)       | `exception[0]`                                                          |
| string: `\` before U+2028/U+2029 an escape (escape / line-terminator rule)     | `string[0]`, random input (all three kinds)                             |
| time: lower-case `z` accepted as the zone (case rule)                          | `time[0]` (after adding `10:20:30z`), random input (all three kinds)    |
| separator: `^` only after LF (line-terminator rule)                            | `separator[0]` (after adding `\r---`, U+2028/U+2029 pieces)             |
| word starts: a fragment's first word, after a word character of the text, lost | random input (all three kinds), real files                              |
| number: `[\da-f]*` never gives back (backtracking)                             | not caught: equivalent (below)                                          |
| string: `'(?![st] …)` case-insensitive (`'S x'` no string)                     | `string[0]` (after adding `'S x'`, `'T a'`, `'S `, `'T `), random input |
| date: day of month after up to three spaces (`sp < 3`)                         | `date[0]` (after adding `Jan   5`, `Mon   15`), random input            |

A second review's plants: the case-insensitive `'S ` lookahead survived the whole suite (no
piece had an upper-case `S`/`T` after `'`); the pieces `'S x'`, `'T a'`, `'S ` and `'T ` make
`string[0]` and the token tests catch it. The three-space day of month was caught by the long
random token tests only; `Jan   5`, `Mon   15` and `Jan\t\t\t5` make `date[0]` catch it.

The time plant was at first caught by the token comparisons only; the pieces `10:20:30z` and
`1:2:3.4z` make `time[0]` catch it too.

The separator plant first survived: at a line start the class branch `[^-+]` (the line
terminator before) gives the same token, so only a search from right after a CR or U+2028 can
tell. The pieces `\r---`, `\u2028---`, `\u2029----` and `\r- - ` were added; it is caught by the
matcher test only (the engine calls non-greedy patterns from a fragment's start, where `r === 0`
covers it).

The number plant is equivalent: for a start `h` before the end of the hex run to match, the
match has to end where the word ends (only a `.` group or an exponent's sign could leave the
word, and neither can start inside the hex run except as `e` right before the run's end, where
the full run already matches). What lies between the run's end and the word's end is then at
most three letters (behind an exponent's digits, which are hex characters too), which the full
run's `[a-z]{0,3}` takes as well. A random search of two million inputs with an atomic version
of the regex found no difference. The loop stays as the regex's own order.

## Growth

`check-language`'s growth search: 0 of 788 inputs grow faster than 8x.

A reviewer's run of the same search came back REVIEW: 12 inputs at 8.0x to 10.7x, each about
5-6 ms at the larger size (among them `1E-5`, `a.b: a@b`, `http://>.FINEhttp://a|b`). At a few
milliseconds on a busy machine the ratio is noise: measured at 64k, 256k and 1M characters they
grow ~4x per 4x (`1E-5` 47.7 ms to 185.1 ms, `a.b: a@b` 34.4 ms to 173.5 ms from 256k to 1M),
and the next run of the search flagged none of them.

Probed by hand (repeat units mixing the greedy openers: quotes of both kinds, summaries, paths,
drive letters, unclosed constructs), ms, best of 3, ours (tsx) / Prism:

| Unit            | 4k        | 16k        | 64k         |
| --------------- | --------- | ---------- | ----------- |
| `aError: `      | 0.6 / 1.2 | 3.7 / 20.5 | 13.3 / 280  |
| `aError: "`     | 3.3 / 1.9 | 6.0 / 18.2 | 10.3 / 254  |
| `"aError: `     | 1.7 / 1.8 | 2.4 / 17.7 | 11.4 / 275  |
| ` /a aError: "` | 1.4 / 1.2 | 3.4 / 13.8 | 12.3 / 197  |
| `'aError: "`    | 1.7 / 1.5 | 2.1 / 15.1 | 9.6 / 225   |
| `(/a"aError: `  | 0.7 / 1.2 | 2.1 / 12.5 | 9.0 / 183   |
| `\"\'`          | 2.4 / 4.4 | 9.8 / 71.4 | 40.6 / 1161 |

Prism is quadratic on these: on one long line every `aError:` is an exception candidate whose
`.*` runs to the end of the line before the candidate fails for want of a stack line, and each
search tries them all again (the first six rows). Ours finds line ends by lookup and keeps, per
text, each candidate's result and the way from a candidate to the next one that matches
(`log-exception-*` memos). On `\"\'` (backslash, double quote, backslash, single quote) every
quote opens a string whose escapes run to the end of the line and then fail, so one Prism search
alone is quadratic; ours keeps each quote's string end per text (`log-string-dq`/`-sq`) and the
walk to the next quote that opens a closed string. Ours at 256k / 1M characters: 189 / 867 ms
(`\"\'`), 45 / 208 ms (`'aError: "`), 58 / 245 ms (`(/a"aError: `). All seven are `growth` cases in `log.test.ts`, with six more units that are linear in both (unclosed
strings, single quotes, paths before quotes, drive letters, stack lines, properties after `]`).

Also probed, linear in both (ours checked to 1M characters on the slowest): `"`, `'a`, `/a"`,
`(/a`, `" /a`, `a/`, `C:\\`, `]a b`, `a@b.cc`, `"'`, `'"`, `" '`, `aError:\n\tat x"`,
`aError: x\n\tat ` + U+2028, `"\\`, ` ./`, ` a.bc`, `a: `, `] a: `, `---+`, `- -`, `1.2.3.4 `,
`10:20:30 `, `2024-01-01 `, `Mon Jan 1 `, `0x1g `, `1e+5 `, `"a" /b `, `' /a`,
`aException:\n...\n`, ` /a'b"`, `"/"'`. On some of these pathological units ours is 3-6x slower
than Prism in absolute terms (`'a` at 64k: 41 ms against 12 ms), all linear.

`check-language`'s growth search once flagged an Apache access-log line followed by `null'x`
(8.8x for 4x, 7 ms): each `'` there fails at its line's end, and every string search walked from
the first quote after it through the failed ones, the first 64 steps of each walk without the
memo (`memoized` records only after 64 steps), each step scanning a line. The walks now look up
and record their start too (`walk`): ours went from 21.7 to 7.2 ms at 64k characters (Prism
2.2 ms) and is linear (256k: 29.7 ms, Prism 14.6 ms).

The greedy patterns are memoized on the whole text: a string body per quote kind
(`log-string-dq`/`-sq`), the walk to the next quote that opens a closed string
(`log-next-dq`/`-sq`), a path's character run (`log-path-run`) and the walk from a path anchor
(`/` or the `:` of `:\`) to the next window holding a match (`log-path-next`).

## Speed

From `check-language` (320 corpus files, 3,627,413 characters):
`warmMs {"ours":239.8,"prism":135.5}`, ratio 1.77; cold 347.7 ms against 171.2 ms.

A first version was at 3.6: it scanned every fragment character by character once per pattern
(Prism's regexes do the same, natively). Now:

- The thirteen patterns that start at a word start (levels, IP and MAC addresses, UUIDs,
  hashes, dates, times, booleans, numbers, domains, properties) share one pass over a long text
  (`located(text)`: the text the fragments are part of) that lists each pattern's word starts by
  its first character; a fragment looks its starts up by binary search. A fragment's first
  character after a word character of the text starts a word only in the fragment: it is
  tested on its own. Short texts are scanned directly.
- `separator` finds `---`, `===`, `***` and `- - ` by lookup (`nextOccurrence`).
- Date names are compared as one number per three letters.

## For a reviewer

- `atWordStarts` keeps the lists of the last long text in module state (`listsRoot`, `lists`)
  between tokenizes: it holds one text and its lists until the next long text replaces them. It
  is keyed by the text's value, so a stale entry can't give wrong answers.
- The property and domain matchers rely on the lookbehind ending right before a word start (the
  name's first character is a letter or `_`, and `[ \t]`, `]`, `|`, `\s` are no word
  characters); names in word-start order are lookbehinds in order.
- The corpus: no RosettaCode task has log files; the 100 GitHub files already in
  `test/corpus/github.json` and Prism's fixtures, plus 195 local logs in `test/corpus/log.txt`
  (npm debug logs, dev-mode build and test logs, turbo logs, Steam/Proton, Wine, Godot and
  MelonLoader game logs, editor and language-server logs, Playwright console logs). No build
  logs from `/nix/var/log` (they are bzip2-compressed); one `/nix/store` test log.
