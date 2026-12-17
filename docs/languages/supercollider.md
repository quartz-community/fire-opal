# SuperCollider

`src/languages/supercollider.ts`, from `prism-supercollider.js` (alias `sclang`; no other
component changes it, no hook). Token types in Obsidian's order: `comment`, `string`, `char`,
`symbol` (all four greedy), `keyword`, `boolean`, `label` (alias `property`), `number`,
`class-name`, `operator`, `punctuation`. No `inside` grammars.

## Prism quirks reproduced

- **Block comments nest one level** (the same regex as Mata's):
  `/\*(?:[^*/]|\*(?!/)|/(?!\*)|/\*(?:[^*]|\*(?!/))*\*/)*\*/`. No backtracking: from the opener,
  the first of `*/` (the end) and `/*` (a nested comment that must close at its own first `*/`)
  decides each step. A nested comment that doesn't close fails the whole comment at that opener
  (`/* a /* b` is no comment); `/*/` opens a nested comment at its `/`.
- **Strings and quoted symbols** (`(^|[^\\])"…"`, `(^|[^\\])'…'`): a backslash takes any next
  character (line terminators too); an unclosed one is no match at that quote. The lookbehind
  character must be at the search start or later (greedy: `^` is the start of the whole text,
  and only when the search starts there). `\"` and `\'` open nothing.
- **Symbols**: `(^|[^\\])'…'|\\\w+` — leftmost wins between a quoted symbol (it starts at its
  lookbehind character, one before the quote) and a backslash symbol; at the same start the
  quoted one is tried first, but its lookbehind character can't then be a backslash. `\` alone or
  before a non-word character is no symbol.
- **Chars** (`\$(?:[^\\\r\n]|\\.)`): `$` before U+2028/U+2029 is a char (the class excludes only
  `\r` and `\n`), but `$\` before any line terminator, U+2028 included, is not (`.`).
- **Labels** (`\b[a-z_]\w*(?=\s*:)`): only lower case or `_` first; the whole word (a shorter
  `\w*` leaves a word character, which neither `\s` nor `:` accepts); any `\s` (U+00A0, U+2028)
  before the `:`. As a non-greedy pattern it sees only its fragment: a `:` in a later token
  doesn't count.
- **Numbers**: every run is taken whole, so the choices left are the optional parts, in the
  regex's order: `1.5x` is `1` (fraction, then no fraction: `\b` before `.`), `1.5e3pi`, `2pi`,
  `1epi` is no number (`e` needs digits, then `\b` fails between `1` and `e`). Radix `16rFF`,
  `36rZZ.Z` (`[0-9a-zA-Z]`, no `_`: `16rff_` is none). `1sss`/`1bb2` take up to four `s`/`b`
  (`1sssss` is none). `0x` needs a hex digit and a `\b` after the run, else the decimal
  alternatives run (`0x1g` is none). `inf` and `pi` need `\b` on both sides.
- **Operators**: alternatives in order: `+>>` before `+{1,3}`, `<[!=>]` before `<{2,3}\*?`
  (`<<<*` is one operator), `|!=|`/`|==|`/`|@|`/`||`, `@|@`/`@@`, `!==`, `!?`, `#` only when no
  `[` or `{` follows (`#[`, `#{` are punctuation). `.` alone is punctuation, `..`/`...`
  operators. `^`, `~` and `\` are nothing.

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`); every one was caught:

| Planted bug                                                         | Failed tests |
| ------------------------------------------------------------------- | ------------ |
| number: no fallback from the fraction (`1.5x` → none; backtracking) | 5            |
| string/symbol lookbehind character before `from`                    | 6            |
| char: `\\.` takes line terminators (escape rule)                    | 5            |
| char: `[^\\\r\n]` refuses U+2028 too (line terminators)             | 5            |
| label accepts an upper-case first letter (case)                     | 6            |
| `[sb]{1,4}` takes five                                              | 5            |

A review planted two more that survived at first, both on upper-case number letters: `0X` as a
hex prefix and `R` as a radix marker. Prism's regex has `0x`, `r`, `[sb]`, `pi` and `inf` in
lower case only (`0X1F`, `16RFF`, `1S`, `1PI` are plain text; `INF`, `PI` are class names), but
no piece put an upper-case `X`, `R`, `S`, `B` or `PI` after digits. The matchers were already
right; the pieces now include `0`, `0X1F`, `16RFF`, `1S`, `1SB`, `1PI`, `INF` and the bare
letters, and each of these is caught (5 failed tests each): `0X` hex prefix, upper-case radix
`R`, upper-case `S`/`B` (in both the first-letter check and the `{1,4}` loop; widening only the
first-letter check is equivalent, as the loop then takes none and `\b` fails between the digit
and the letter), upper-case `PI` suffix.

Two plants are equivalent and were not counted: advancing the block-comment search by `q + 2`
instead of `q + 1` after a failed `/*` at `q` (`q + 1` is its `*`, where no opener starts), and
one memo for string and symbol bodies (their start positions follow different quote
characters, so the keys never meet).

## Growth

`scripts/check-language.ts` growth search: the first run flagged 6 of 588 inputs, all one
rematch cascade (below: `$"`, `$"{`, `,$"`, `$"-/`, `\r\n|!=$"`) except `)$a`, which grew 10.9x
on 8 ms timings (noise: its matcher-call count is linear, 1,334 per matcher at 4k and 5,334 at
16k). A later run at a load average of ~30 flagged a dozen more inputs at 8-11x on 5-6 ms
timings (`;]`, `@*`, `_x)`, …: Prism grows as much on most of them); none of them involves a
scan longer than its own token. The final run flagged `{1.x$'` (10.2x, 11 ms) and `a""` (9.6x,
5 ms); by hand, 4k / 16k / 64k: 3.8 / 2.9 / 16.5 ms and 1.3 / 3.2 / 17.5 ms, linear. After the review
(609 inputs with the new pieces) it flagged only members of the `$"` cascade: `$"` (ours 17.5x,
4,293 ms; Prism 47.4x, 22,014 ms), `<$"` (18.5x, 2,089 ms; Prism 44.9x, 9,492 ms), `$"<<<`
(18.7x, 732 ms; Prism 44.5x, 3,456 ms) and `$"` before a line of real code (15.1x, 18 ms;
Prism 33.6x, 99 ms).

**Known quadratic, as in Prism: `$"` (and `"$`) repeated.** Strings `"$"` are found first; then
each char `$"` overlaps the next string, swallows it, and the rematch of `comment`/`string`
re-finds a string that overlaps the next one, to the end of the text: a cascade per char. The
number of matcher calls is Prism's own: at 4k / 16k characters, `string` is called 1.0M / 16.0M
times here and Prism's regexes run 2.0M / 32.0M times. Each call is O(1) here (memoized string
bodies, quote lookups); the count comes from the engine reproducing Prism's algorithm, so
fixing it needs a change to the engine (or a single-pass stage), not to this language.

| Unit | Ours 4k / 16k / 64k (ms) | Prism 4k / 16k (ms) |
| ---- | ------------------------ | ------------------- |
| `$"` | 310 / 5,250 / 89,000     | 819 / 44,700        |
| `"$` | 250 / 4,750 / 100,900    | 768 / 39,900        |

The same cascade with other openers mixed in (found in review; repeated, best of two, ms, at a
load average of ~7; Prism once, its 4k / 16k from the review except `$"'`). Prism is far worse
on each (its `/*` mixes about 16x per doubling, roughly quartic), and ours is quadratic in
matcher calls for the same reason as `$"` above:

| Unit   | Ours 4k / 16k | Prism                                   |
| ------ | ------------- | --------------------------------------- |
| `"'$`  | 139 / 2,018   | 892 / 24,318 (4k / 16k)                 |
| `'$"`  | 111 / 1,970   | 540 / 21,214 (4k / 16k)                 |
| `$"'`  | 205 / 2,288   | 496 / 10,527 (4k / 16k)                 |
| `$"/*` | 76 / 1,285    | 1,100 / 13,300 / 220,000 (1k / 2k / 4k) |
| `/*$"` | 72 / 1,263    | 800 / 13,300 / 199,000 (1k / 2k / 4k)   |

Other cascades probed by hand (repeated, best of three, ms; measured while other tests ran):

| Unit       | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ---------- | ------------------- | -------------- |
| `"/*`      | 2.7 / 1.3 / 7.1     | 7.9 / 97.8     |
| `/*"`      | 0.4 / 1.4 / 10.2    | 8.8 / 120.5    |
| `'/*`      | 0.6 / 2.5 / 10.0    | 6.7 / 106.2    |
| `/*'`      | 0.4 / 2.1 / 10.8    | 7.3 / 110.5    |
| `$/*`      | 0.4 / 1.5 / 7.0     | 5.7 / 89.1     |
| `'"`       | 4.0 / 4.5 / 16.0    | 4.6 / 35.0     |
| `/* /*`    | 11.5 / 51.7 / 221.5 | 7.4 / 110.3    |
| `/*/**/`   | 5.6 / 23.5 / 108.4  | 2.9 / 42.1     |
| `/**/"/*`  | 6.9 / 30.0 / 136.8  | 3.9 / 57.1     |
| `"\`, `'\` | 0.4 / 1.8 / 7.0     | 0.0 / 0.1      |

All linear here and in `test/parity/supercollider.test.ts` as `growth` cases. `"\` repeated is
one string to the end in both; ours is slower there in absolute terms (the body is scanned in
steps of one backslash, ~7 ms at 64k) but linear. `"'`, `$'`, `'$`, `\"`, `\'`, `"//`, `//"`
are linear in both.

## Speed

`scripts/check-language.ts supercollider` (195 files, 990k characters), final run (after the
review, load average ~7):
`{"coldMs":{"ours":74.7,"prism":38.6},"warmMs":{"ours":39.7,"prism":27},"warmRatio":1.47}`.
Earlier runs on a busier machine (load average 20-30) gave 1.84 and 1.53, and 1.24 with
`scripts/compare-speed.ts` alone.

The first measurement was 2.28: string and symbol bodies were scanned one character per
`memoized` step; they now jump from backslash to backslash by lookup.

## For a reviewer

- Real code is thin locally: the only SuperCollider file on this machine is nixpkgs'
  `supercollider/tests/sc3-plugins.scd` (the other `.scd` files in `/nix/store` are scdoc man
  pages, not SuperCollider). The corpus is 63 RosettaCode solutions, 120 GitHub files and
  Prism's fixtures (195 files, ~1M characters).
- The `$"` cascade above (with its mixes `"'$`, `'$"`, `$"'`, `$"/*`, `/*$"`) is the one
  superlinear family; it is Prism's own algorithm, and Prism is slower on every member.
