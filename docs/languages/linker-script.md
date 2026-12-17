# Linker script

`src/languages/linker-script.ts`, from `prism-linker-script.js` (alias `ld`; no other component
changes it, no hook). Token types in Obsidian's order: `comment` and `identifier` (both greedy),
`location-counter` (alias `important`), `section` (alias `keyword`), `function`, `number`,
`operator`, `punctuation`. No inside grammars.

## Prism quirks reproduced

- **Comments need a space or the text's start before `/*`** (`(^|\s)`, any `\s`, U+00A0 and
  U+2028 included): `a/*b*/` and `*/*` hold no comment. The `^` has no `m` flag: only the start
  of the text (a greedy pattern searches the whole text), not of a line. The lookbehind space
  has to lie at `from` or later.
- **An unclosed comment runs to the end of the text** (`[\s\S]*?(?:$|\*\/)`, `$` without `m`);
  the closing `*/` is searched from after `/*`, so `/*/` doesn't close.
- **Identifiers (`"…"`) end only at `\r` and `\n`**: U+2028 and U+2029 stay inside. A quote with
  a line break before the next quote opens nothing, and that next quote may open one.
- **`location-counter`** is a `.` with no word character on either side (`\B\.\B`); `.text`,
  `a.b`, `.1` aren't, `. `, `=.`, `..` are.
- **`section`**: `.` + a whole `\w` run, after the start of the fragment or a character that is
  neither `\w` nor `*` (so `*.text` has no section, `(.text` has). `\w` is ASCII only: `.é` has
  none.
- **`function`** is case-sensitive: an upper-case word start, then `[A-Z_]`, then `\s*(`. Giving
  back characters never helps (what is given back is no space or `(`), so it is the word's whole
  `[A-Z_]` run or nothing; `A1(` and `Ab(` aren't functions.
- **`number`**: every character of the pattern is a word character and it ends at `\b`, so a
  number is a whole word: `0x` + hex digits or digits, then optionally `K` or `M` (upper case
  only; `0X` too). `0x1fKB`, `1KM`, `12a`, `0xG` give no number.
- **`operator`**: the alternatives in order (`>>=`, `<<=`, `->`, `--` before `-=` and `-`, `::`
  before `:`), as one switch on the first character.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught on the first try:

| Bug                                                                    | Caught by                                          |
| ---------------------------------------------------------------------- | -------------------------------------------------- |
| hex number accepts any one character after its digits (backtracking)   | `number[0]`, random input (all kinds)              |
| comment's lookbehind space allowed before `from` (lookbehind edge)     | `comment[0]` only                                  |
| U+2028 ends an identifier (line-terminator rule)                       | `identifier[0]`, random input (all kinds)          |
| `0X` not accepted as a hex prefix (case folding)                       | `number[0]`, random input (all kinds)              |
| comment's `*/` searched from right after `/` (`/*/` closes; edge rule) | `comment[0]`, random input (all kinds)             |
| `*` allowed before a section's `.` (lookbehind class)                  | `section[0]`, random input (all kinds), real files |

A review planted six more. Four were caught: a comment lookbehind that takes only ASCII
whitespace, U+00A0 and U+2028; a function lookahead `\s*` that takes only space, tab and `\n`;
an unclosed comment that ends at its line end; `0xK` as a number. Two survived, because the
pieces had no `$` and no character outside the BMP. The pieces now include `$`, `'`, `` ` ``,
`$.text`, `😀`, `😀.`, `😀.text` and a lone `\ud800`, and the suite catches both:

| Bug                                                                        | Caught by                                       |
| -------------------------------------------------------------------------- | ----------------------------------------------- |
| section's lookbehind also rejects `$` (`$.text` loses its section)         | `section[0]`, random input (all kinds)          |
| a UTF-16 surrogate before `.` counts as a word character (`😀. ` loses it) | `location-counter[0]`, random input (all kinds) |

The lookbehind-edge plant shows only in the matcher test: in a tokenize, `comment` is the first
pattern (one fragment, searched from 0), and in a rematch after an identifier the character
before the fragment is that identifier's closing `"`, never a space.

## Growth

`check-language`'s growth search flagged 12 inputs at 8.7x to 19.7x, all at 5 to 7 ms for the
larger text (the machine was loaded). Measured again by CPU time (best of 5; ms at 16k / 64k /
256k / 1M characters, Prism to 256k), they are linear, with the same step from 64k to 256k in
Prism (allocating 100k+ tokens):

| Unit                                   | Ours 16k / 64k / 256k / 1M | Prism 16k / 64k / 256k |
| -------------------------------------- | -------------------------- | ---------------------- |
| `\|`                                   | 5.0 / 6.2 / 47.9 / 168.5   | 6.0 / 6.6 / 38.8       |
| `ALIGN(:  /DISCARD/ : { *(.note.GNU-…` | 4.2 / 2.8 / 28.1 / 233.8   | 4.6 / 5.2 / 55.6       |
| `0"a"`                                 | 3.4 / 9.5 / 60.3 / 244.1   | 3.4 / 9.3 / 52.4       |
| `/<<`                                  | 0.7 / 5.5 / 38.5 / 161.7   | 1.5 / 10.1 / 52.7      |
| `>>:`                                  | 0.7 / 4.1 / 38.6 / 189.9   | 0.9 / 9.6 / 54.6       |
| `ALIGN(*.`                             | 1.1 / 4.1 / 28.8 / 203.9   | 1.2 / 5.1 / 49.7       |
| `*.`                                   | 1.5 / 13.2 / 90.6 / 412.6  | 2.1 / 16.5 / 113.6     |
| `/**/x`                                | 11.0 / 11.3 / 68.7 / 302.8 | 2.0 / 12.0 / 61.3      |
| `-=:[`                                 | 1.1 / 5.7 / 37.8 / 193.9   | 1.3 / 7.3 / 55.5       |
| `.1`                                   | 0.9 / 4.7 / 41.5 / 185.0   | 0.9 / 5.5 / 50.5       |
| `a/*`                                  | 1.1 / 5.2 / 55.6 / 240.7   | 1.1 / 10.0 / 62.3      |
| `*/*<=`                                | 1.0 / 7.6 / 46.0 / 232.6   | 1.2 / 9.7 / 63.1       |

Rematch cascades probed by hand. Prism is quadratic where an identifier swallows a comment that
starts inside it (` /*` after the opening quote): the comment is then matched again on the rest
of the text. Ours is linear (both greedy matchers find `/*`, `*/`, `"`, `\r`, `\n` by
`nextOccurrence`, and a comment's end doesn't depend on where the search started). These are the
growth cases in `test/parity/linker-script.test.ts` (CPU ms, best of 5):

| Unit        | Ours 16k / 64k / 256k / 1M | Prism 16k / 64k / 256k |
| ----------- | -------------------------- | ---------------------- |
| `" /* "`    | 3.4 / 5.7 / 39.8 / 133.4   | 23.3 / 431.4 / 6294.9  |
| `" /*";`    | 3.8 / 5.6 / 40.7 / 370.0   | 19.7 / 357.8 / 7595.9  |
| `"a /* b" ` | 1.6 / 8.9 / 38.1 / 159.6   | 28.6 / 429.1 / 6970.3  |

The final `check-language` run flagged one input, `\r"a""` (9.0x at 6 ms; Prism 0.7x at 1 ms).
Measured again (CPU ms at 16k / 64k / 256k / 1M): ours 6.7 / 4.7 / 22.4 / 117.9, Prism
3.7 / 3.1 / 18.4 (to 256k): linear.

Other units probed, linear in both (4k / 16k / 64k, then ours to 1M): `" /*"*/"`,
`" /* */" `, `"/*" /* "*/" `, ` /* " */`, `"a" /* "b`, `;" /*`, `. "x" .a /*`, ` "\n /*`,
`"\n`, `"\r`, `" "\n`, `"\n"a"`, ` /* "\n`, `A`, `A (`, `0x1G`, ` /*`, `/*\n`. On texts with no
tokens at all (`"\n`, `"\r`, `0x1G` repeated) Prism's single failing regex run is faster than
our per-quote lookups (1M `"\n`: ours ~70 to 100 ms; Prism 1.8 ms at 256k); both are linear.

## Speed

`check-language` (278 files, 3,144,403 characters): cold ours 762.1 ms / Prism 1033.7 ms, warm
208.9 / 254.2 ms (ratio 0.82). Final run: cold 210.7 / 236.9 ms, warm 155.4 / 201.1 ms (ratio
0.77).

## For a reviewer

- RosettaCode has no linker scripts. The corpus is GitHub's files (150 fetched), Prism's fixtures
  and `test/corpus/linker-script.txt`: binutils 2.46 / 2.44 `ldscripts` (`elf_x86_64`,
  `elf_i386`, `elf32_x86_64`, `elf_iamcu` variants; near-duplicates of each other) and 25 GNU ld
  script `.so` stubs (glibc `libc.so`/`libm.so`, gcc `libgcc_s.so`, ...). This machine has no
  embedded (`MEMORY`/`FLASH`) scripts: those come only from GitHub.
- The `.ld` files found on this machine are LDoc configs (Lua), not linker scripts; they are
  not listed.
