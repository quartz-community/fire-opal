# Pascal

`src/languages/pascal.ts`: prism-pascal.js as Obsidian has it (no other component modifies it;
`objectpascal` is the same grammar). Token types in Prism's order: `directive`, `comment`,
`string`, `asm` (greedy, all four), `keyword` (four lists), `number` (two), `operator` (two),
`punctuation`.

## Prism's behaviour reproduced

- **Comments don't nest.** Both block forms are lazy (`\(\*[\s\S]*?\*\)`, `\{[\s\S]*?\}`): the
  first close ends them, so `{ a { b } c }` is a comment `{ a { b }` and then code. `(*)` is no
  comment by itself (the `*` belongs to the opener), it closes at the next `*)`.
- **Directives first.** `{$…}` is tried before comments, so `{$I x}` is a `directive` (aliases
  `marco` — sic — and `property`); a `(* … *)` around a directive swallows it (greedy rematch).
- **Strings.** `'it''s'` is one string (doubled quotes), and quoted strings and character codes
  run together into one token (`'a'#13#10'b'`, `#$0D`, `#&17`, `#%101`). A quote whose line ends
  first is no string (`[^'\r\n]`: U+2028 does _not_ end it). `^M` (a control character) is a
  string too, ASCII letters only (`/i` without `u`).
- **`asm` blocks.** `asm` (a whole word, any case) up to the first `end` (at a word start, any
  case) followed by optional whitespace and `;` or `[`: `end.` or `endx;` don't close it. The
  block's inside is Pascal without `asm`, `keyword` and `operator` (Prism's `extend` sets them
  to undefined): directives, comments, strings, numbers and punctuation. If the first `asm` has
  no close, none after it has (no later `end` either), so the matcher stops there.
- **Keywords** are case-insensitive (ASCII folding), not after `&` (`&begin` is an escaped
  identifier), and the lookbehind character must be at `from` or later. The **word operators**
  (`and`, `div`, `shl`, …) have no `i` flag: `AND` is plain text.
- **Numbers**: `$FF`, `&17` and `%101` anywhere (no `\b`: `x$1` has one), decimals at a `\b`
  with an optional fraction (`1.` keeps `1`, the `.` is punctuation; `1..2` is `1` `..` `2`) and
  exponent (`1e` keeps `1`).
- **Punctuation** `(.` and `.)` (the alternative bracket notation) come before `(` and `.`.

## Matchers

- `directive` and `comment` are lookups (`nextOccurrence`): for each kind of block, the first
  opener from `from` either has a close or no later one has. Prism's lazy loop runs to the end
  of the text from every unclosed opener instead (quadratic, see below).
- `string`: the quoted body's scan is memoized (`pascal-quoted`): where it ends doesn't depend
  on the opener. Quotes, `#` and `^` are found by lookup.
- `asm`: the search for the closing `end` is memoized (`pascal-asm-close`), jumping from one
  `e`/`E` to the next.
- Keywords: whole words compared in place with the list's words of the same first letter and
  length (ASCII-folded for the `i` lists).

## Planted bugs (all caught)

| Planted                                                             | Failed tests |
| ------------------------------------------------------------------- | ------------ |
| backtracking: `1.` keeps its dot (fraction without a digit)         | 7 of 24      |
| lookbehind: a keyword starting at `from` (lookbehind before `from`) | 5 of 24      |
| escape: a doubled quote `''` closes the string                      | 6 of 24      |
| case folding: word operators with the `i` flag (`AND`)              | 6 of 24      |
| line terminator: U+2028 ends a quoted string                        | 6 of 24      |
| `asm`'s `end` without its `\b`                                      | 5 of 24      |
| `#&17`: the `&` prefix of a character code left out                 | 6 of 24      |
| `asm` without the `\b` before it (`from` inside a word)             | 3 of 33      |

## Growth

Linear here, quadratic in Prism (`test/parity/pascal.test.ts`, 4k -> 16k characters, ms):

| Repeated | Prism       | Ours       |
| -------- | ----------- | ---------- |
| `{$ `    | 3.8 -> 50.2 | 0.5 -> 0.8 |
| `{ `     | 2.4 -> 34.8 | 0.2 -> 0.8 |
| `(* `    | 3.5 -> 24.1 | 0.9 -> 1.5 |
| `(*{`    | 4.9 -> 72.8 | 0.6 -> 1.8 |
| `{$(*`   | 2.9 -> 43.8 | 0.3 -> 1.3 |
| `' (*`   | 3.5 -> 14.4 | 2.2 -> 1.9 |
| `asm `   | 8.9 -> 84.2 | 1.1 -> 1.9 |
| `asm {$` | 4.8 -> 73.7 | 0.3 -> 1.1 |
| `asm (*` | 4.0 -> 68.9 | 0.3 -> 1.3 |

**Recorded (Prism's own rematch cascade, quadratic in both):** a quote and a `(*)` repeated on one
line, in either order and with anything between (`'(*)`, `(*)'`, `'(*)_begin` from the growth
search, `{(*)'`, `{$(*)'`, `asm (*)'`, …). Each `(*)` comment runs to the next unit's `*)`,
each string `'…'` swallows the comment that starts inside it, and every swallow rematches the
comment pattern over the rest of the cascade's reach. The number of comment searches is the
same in both (`'(*)_begin`: Prism 13,667 regex runs at 4k and 214,667 at 16k, ours 13,535 and
214,135; `asm (*)'`: 21,418 / 335,668 against 20,919 / 333,669), so ours is quadratic too, at
an O(log n) lookup per search where Prism's regex is slower:

| Repeated     | 4k: Prism / ours | 16k: Prism / ours | 32k: Prism / ours       |
| ------------ | ---------------- | ----------------- | ----------------------- |
| `'(*)`       | 40 / 21 ms       | 1,834 / 391 ms    | 13,616 / 1,667 ms       |
| `(*)'`       | 37 / 21 ms       | 1,826 / 387 ms    | 13,847 / 1,667 ms       |
| `asm (*)'`   | 12 / 5.5 ms      | 482 / 90 ms       | 3,612 / 400 ms          |
| `'(*)_begin` | 13 / 8.7 ms      | 627 / 89 ms       | (64k) 20,485 / 1,445 ms |

Fixing it needs the cascade's result without replaying it (as for SQL and JSON in AGENTS.md).

The growth search's other findings in earlier runs were timer noise on a loaded machine (load
average 20+): `" {$R *.res}\n{ comment } (* other *) // line\n"` (10.8x at 5 ms), and, in
one run, a dozen inputs at 5 to 13 ms (`{$mode objfpc}`, `^`, `=`, `'x''`, …). Re-measured at
16k / 64k / 256k characters they grow about linearly (e.g. `{$mode objfpc}` 6.3 / 8.9 / 9.8 ms,
`'x''` 3.6 / 9.9 / 45.3 ms, `{$x''` 5.7 / 11.4 / 38.9 ms); one token per character inputs
(`=`, `/$ff}`) grow 6x to 11x from 64k to 256k, which is allocation and GC, as in Prism (`=`:
8.0x in the same search). The final run flags only `'(*)_begin`.

## Speed

`check-language`: 236 files, 619,796 characters: warm ours 33.4 ms, Prism 22.7 ms (1.47x); cold
67.7 / 64.5 ms. (A first version at 1.83x spent most of its time making a lower-cased string of
every word for the keyword sets; the words are now compared in place, by first letter, and
`asm` skips whole words.)

## For a reviewer

- `test/corpus/pascal.txt` lists the only real Pascal files on this machine (7: zlib's Pascal and
  Delphi bindings, CMake's Inno Setup script, gettext's example, nvim-treesitter's highlight
  test); RosettaCode gives the bulk (and Prism's 7 fixtures). No GitHub files are listed for
  Pascal in `test/corpus/github.json`, so real-world Delphi/Free Pascal code (units with
  `asm` blocks, generics, `{$IFDEF}` jungles) is thin.
