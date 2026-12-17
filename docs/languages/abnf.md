# ABNF

`src/languages/abnf.ts`, from `prism-abnf.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment`, `string` (the only greedy one), `range`, `terminal`,
`repetition`, `definition`, `core-rule`, `rule`, `operator`, `punctuation`. The `<|>`
punctuation inside `definition`, `core-rule` and `rule` is one matcher.

## Prism quirks reproduced

- **Strings end only at `\n` and `\r`** (`[^"\n\r]*`): U+2028 and U+2029 stay inside a string.
  A quote with a line break before the next quote opens nothing, and that next quote may open a
  string of its own.
- **`%i` / `%s` before a string are lower case only** (no `i` flag on `string`): `%I"x"` is a
  plain `%`, a rule `I` and a string. The prefix belongs to the string only when it lies at the
  search's start or later.
- **`range` and `terminal` fold ASCII case only** (`%X41`, `%xfF`, `%B01`); `terminal` takes a
  `.` only with a digit of its base after it (`%x2.` is `%x2` then `.`).
- **`repetition`**: `\d*\*\d*` first, so digits followed by `*` take it and the digits after it;
  bare digits otherwise. The lookbehind (`[^\w-]`) can be a `*` itself (`**`: one repetition,
  the second `*` is plain).
- **`definition`** has no `i` flag: `[a-z]` is lower case only (`Rule = x` gives a `rule`
  token, not a definition). `^` is per line (`m`): after `\n`, `\r`, U+2028 and U+2029; only
  spaces and tabs may come before the name, and `\s*=` may cross line breaks (`a\n= b`).
- **`core-rule`**: `CR` comes before `CRLF` in the alternation, so `CRLF` is found only after
  `CR`'s `(?![\w-])` fails. The `<CORE>` alternative has no lookbehind group, so its token keeps
  the `<` (punctuation inside); `<SP>-` is no core rule (the lookahead applies after `>`), and
  `<SP>` then becomes a `rule`.
- **`rule`**: the `<…>` alternative is top-level (no lookbehind), and `<` is excluded from the
  lookbehind class, so `<a` without `>` leaves `a` plain.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                   | Caught by                                                                                                                                                  |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terminal` takes a `.` at the end of the text (backtracking)          | `terminal[0]`, random input (all three kinds)                                                                                                              |
| `core-rule`'s lookbehind character allowed before `from` (lookbehind) | `core-rule[0]`                                                                                                                                             |
| `%I` accepted as a string prefix (case folding)                       | `string[0]`, random input (all three kinds)                                                                                                                |
| U+2028 ends a string (line-terminator rule)                           | `string[0]`, random input (all three kinds)                                                                                                                |
| `definition` takes an upper-case first letter (case folding)          | `definition[0]`, random input, real files                                                                                                                  |
| `\r` doesn't end `<…>` (line-terminator rule)                         | first only random input with other whitespace / long input; after adding `<a\rb>`, `<\r>`, `\r` as pieces also `definition[0]`, `rule[0]` and random input |

The lookbehind plant shows only in the matcher test: in a tokenize, a non-greedy pattern runs
on its fragment from 0, so `from` never lies after a usable lookbehind character.

## Growth

`check-language`'s growth search: 0 of 537 inputs grow faster than 8x. The scans are short or
by lookup: a string's closing quote and line breaks by `nextOccurrence`, comments' ends by
`nextLineEnd`; a `<…>` scan stops at the next `<`, so those scans don't overlap. No memo was
needed.

Rematch cascades probed by hand (ms, best of 3, tsx, at 4k / 16k / 64k characters). Prism is
quadratic on these (each string swallows the comment that starts inside it, and the comment is
matched again on the rest of the line); ours is linear. They are the growth cases in
`test/parity/abnf.test.ts`:

| Unit    | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------- | ------------------- | -------------------- |
| `"a;"`  | 2.7 / 2.4 / 17.7    | 2.7 / 15.5 / 257.6   |
| `"%s;"` | 0.8 / 3.5 / 15.2    | 1.8 / 12.2 / 200.4   |
| `<";">` | 3.7 / 3.4 / 26.7    | 2.1 / 13.6 / 241.6   |
| `";<"`  | 2.7 / 2.6 / 15.5    | 2.7 / 17.5 / 246.2   |

Other units probed (unclosed strings `"\n`, `"\r"`, `%s"a\n`, `%i"\n`, a string opener before a
comment `";"\n`, `; "\n"`, unclosed `<a `, `<SP `, `a=\n`, `%x41.`, `1*`): linear in both. Ours
at 16k / 64k / 256k / 1M characters: `%s"a\n` 5.6 / 24.9 / 93.6 / 438.5, `"\r"` 3.5 / 21.8 /
81.2 / 369.1, `";"\n` 7.7 / 21.8 / 101.8 / 428.4, `a=\n` 3.5 / 22.2 / 111.2 / 459.2.

On texts with no tokens at all (`<a ` or `"\n` repeated) Prism's single failing regex run is
much faster than our per-position loops (16k: 0.1 against ~1 ms); both are linear.

A second `check-language` run, with the machine loaded (load average 30; cold timings three
times the first run's), reported 12 of 537 inputs at 8.4x to 9.8x, every one at 6 ms for the
larger text (`]` and `rule = ` among them, which have nothing to rescan). Measured again by CPU
time (best of 5; ms at 16k / 64k / 256k / 1M characters), they are linear, with the same step
from 64k to 256k in Prism (allocating 100k+ tokens):

| Unit           | Ours 16k / 64k / 256k / 1M | Prism 16k / 64k / 256k |
| -------------- | -------------------------- | ---------------------- |
| `]`            | 4.1 / 17.7 / 105.5 / 452.1 | 9.8 / 11.5 / 85.6      |
| `rule = `      | 3.6 / 15.6 / 98.7 / 463.9  | 8.2 / 8.0 / 69.4       |
| `"<a>"0<CRLF>` | 3.3 / 33.4 / 117.3 / 503.4 | 1.6 / 15.6 / 89.9      |
| `%alpha`       | 2.7 / 14.3 / 84.8 / 350.8  | 1.3 / 11.2 / 61.5      |
| `1a = %S`      | 4.3 / 17.3 / 105.7 / 474.4 |                        |
| `"%i"`         | 3.0 / 13.2 / 97.4 / 391.9  |                        |
| `<CR>%b01-`    | 3.2 / 15.1 / 104.8 / 438.7 |                        |
| `%B1-0<a\rb>`  | 3.2 / 14.9 / 91.2 / 396.5  |                        |

The others (`DIGITa1-b = <old> = <SP>\n`, `DIGIT1a1-b = %x"y"`,
`%b0.1.%i"if"baz =/ 2*3( SP / HTAB )\n`, `<rulename = 1*(ALPHA / DIGIT)\n/`) measure alike (1M:
390 to 594 ms).

A third and a fourth run (load average 23) flagged four others at 8.0x to 10.7x (5 to 8 ms), again linear
from 64k on, as Prism's (CPU ms at 16k / 64k / 256k / 1M; Prism to 256k):

| Unit             | Ours                        | Prism               |
| ---------------- | --------------------------- | ------------------- |
| `<SP"a\nb""x y"` | 12.0 / 41.0 / 183.6 / 797.7 | 11.0 / 46.2 / 162.8 |
| `a"`             | 3.4 / 33.1 / 199.0 / 810.9  | 1.8 / 46.6 / 183.0  |
| `%x`             | 10.4 / 35.5 / 158.5 / 653.2 | 7.4 / 28.0 / 126.8  |
| `BIT)`           | 2.0 / 11.8 / 94.6 / 473.1   | 2.9 / 14.5 / 89.0   |

The growth search's REVIEW lines change from run to run on this machine (other jobs running);
each flagged input so far measured linear. No growth case was added for them (nothing to fix).

## Speed

`check-language` (123 files, 1,074,337 characters). First run, before the `core-rule`
first-letter table: warm ours 107.3 ms / Prism 64.1 ms (ratio 1.67). After it (machine loaded):
cold 455.1 / 406.9 ms, warm 169.9 / 174.6 ms (ratio 0.97). Third run: cold 156.9 / 111.1 ms, warm 98.8 / 70.6 ms (ratio 1.40). Final run: cold 186.8 / 134.7 ms, warm 96.9 / 63.0 ms (ratio 1.54).

## For a reviewer

- RosettaCode has no ABNF. The corpus is GitHub's files (108 fetched) and Prism's fixtures;
  this machine has no `.abnf` files, so `test/corpus/abnf.txt` lists five RFC/MIB texts (zlib's
  RFC 1950-1952, net-snmp's RFC1155-SMI and RFC-1215): mostly prose, not ABNF.
- `core-rule` is searched by the position of the name (only the start of a `[\w-]` run can
  follow a lookbehind character), with the core rules indexed by first letter.
