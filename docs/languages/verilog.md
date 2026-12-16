# Verilog

`src/languages/verilog.ts`, from `prism-verilog.js` (no other component changes it, no hook, no
`inside` grammars). Token types in Obsidian's order: `comment` (greedy), `string` (greedy),
`kernel-function` (alias `property`), `constant`, `function`, `keyword`, `important`, `number`,
`operator`, `punctuation`. Only `number` has a flag (`i`, without `u`).

## Prism quirks reproduced

- **Block comments need their `*/`**: an unclosed `/*` is no comment, and then no later `/*` has a
  close either, so only line comments are left from there. `/*/` doesn't close itself (the close
  is searched from after `/*`); `//*` is a line comment.
- **Strings end only at `\r` and `\n`** (`[^"\\\r\n]`): U+2028 and U+2029 are inside a string. A
  backslash escapes any character, and `\r\n` as a pair (`"a\⏎b"` with CRLF is one string; with a
  lone `\r` it is too, `\` then `\r`). An unclosed string is no string; the search goes on at the
  next `"`, an escaped one included (the body scan from there is memoized, see Growth).
- **`$name` and `` `name ``** need no word character before the `$`/`` ` `` (`\B`): `a$b` has no
  kernel function, `$1` and `$_x` are ones (digits and `_` are `\w`).
- **`function`** is a whole word directly before `(`: `foo (` is no function, `$foo(` is a kernel
  function (tried first), `a1(` is one.
- **`important`** takes `always…` and then `(?: *@)?`: only U+0020 spaces before the `@`
  (`always\t@` is `always` only; `always   @` all of it).
- **`number`**, three alternatives tried at each position in order:
  - `\B##?\d+`: `##1`, `#1`; after a word character the first `#` has no `\B`, but a second `#`
    does (`a##3` gives `#3`).
  - `(?:\b\d+)?'[odbh] ?[\da-fzx_?]+`: the size digits only at a word start (`a8'hf` gives `'hf`);
    one optional U+0020 after the base, which needs a digit after it (`'h g` is nothing; `'h ` too);
    base letters and digits fold case (ASCII only); `'hffg` is `'hff`.
  - `\b(?:\d*[._])?\d+(?:e[-+]?\d+)?`: the `[._]` group is given back when no digit follows
    (`1._` is `1`, `1__0` is `1`); the `\b` at the start holds at a `.` after a word character, so
    `a.5` has the number `.5`, and at `_` only at a word start (`_5`). The exponent is taken whole
    or not at all (`1e+` is `1`). No `\b` at the end: `12abc` gives `12`.
- `operator` is a run of `-+{}^~%*/?=!<>&|` (`<<<`, `!==` and `|->` are one operator each);
  `'`, `#`, `@`, `\` alone are nothing.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                         | Caught by                                                  |
| --------------------------------------------------------------------------- | ---------------------------------------------------------- |
| decimal: the `[._]` group never given back (`1._` no number instead of `1`) | `number[0]`, random input (all three kinds)                |
| kernel function / constant: `\B` not read before `from` (lookbehind edge)   | `kernel-function[0]`, `constant[0]`                        |
| string: `\` + CRLF takes only the `\r` (escape rule)                        | `string[0]`, random input (all three kinds)                |
| based number: `[odbh]` lower case only (case folding)                       | `number[0]`, random input (all three kinds), real files    |
| string: U+2028 ends a string (line-terminator rule)                         | `string[0]`, random input (all three kinds)                |
| important: a tab accepted before `@` (` *` is U+0020 only)                  | `important[0]`, random input (all three kinds)             |
| string body scan not memoized                                               | the growth tests (`\"` repeated: 175 ms at 16k, 2.7 s 64k) |

## Growth

`check-language`'s growth search: 0 of 575 inputs grow faster than 8x.

By hand (best of 3, ms; `probe` script, a busy machine), linear in ours and quadratic in Prism,
now growth tests in `test/parity/verilog.test.ts`:

| Unit repeated | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------------- | ------------------- | -------------- |
| `\"`          | 1.8 / 5.7 / 19.1    | 4.8 / 76.1     |
| `a\"`         | 0.9 / 3.3 / 17.1    | 4.0 / 60.9     |
| `\"/*`        | 1.0 / 3.0 / 12.2    | 4.9 / 66.0     |
| `"//"; `      | 3.8 / 2.1 / 8.2     | 2.4 / 8.6      |
| `"/*" `       | 0.3 / 1.1 / 5.8     | 0.7 / 8.4      |
| `/*"`         | 0.3 / 1.1 / 5.5     | 1.2 / 16.9     |
| `"/*`         | 0.3 / 1.1 / 4.8     | 1.2 / 18.1     |
| `"//*/" `     | 0.3 / 1.4 / 7.0     | 0.6 / 6.9      |

The escaped-quote units need the string body's memo: every `"` in `\"\"\"…` is tried as an
opener and scans to the end of the line; without the memo ours was 17.5 / 175.6 / 2,657 ms.

### Known quadratic inputs: Prism's rematch cascades

Block comments and strings that start inside each other, on one line, with no line break to stop
the string. In `/*/*"` repeated, the comments are `/*/*"/*/`, then a string `"/*/*"` starts in
the gap between two comments and swallows the start of the next comment; the rematch finds a new
comment from the rest, which swallows the start of the next one, and so on to the end of the
text, once per unit. The engine runs Prism's algorithm step for step, so this stays quadratic.
Tokens are identical (`CASCADES` in `verilog.test.ts`, at 1, 2, 5 and 120 repetitions; no timing
test):

| Unit repeated | Ours 4k / 16k / 64k  | Prism 4k / 16k |
| ------------- | -------------------- | -------------- |
| `/*/*"`       | 11.1 / 181.9 / 3,466 | 7.0 / 97.1     |
| `/*/*"a`      | 7.8 / 127.2 / 2,310  | 5.0 / 69.1     |
| `"/*/*"`      | 20.4 / 382.1 / 7,357 | 13.3 / 205.3   |
| `/*/"`        | 17.8 / 348.3 / 5,699 | 11.0 / 162.8   |

Ours is about 1.7x to 2.1x Prism's time here, growing the same (16x to 19x per 4x). A profile
of `"/*/*"` at 32k characters: 37% garbage collection and 27% the engine's `matchGrammar` (the
cascade's swallowed nodes), 35% the comment matcher and its occurrence lookups, called a
quadratic number of times (~30 ns a call, about what Prism's `exec` costs). A cache of the
greedy matchers' last answer (valid for any later `from` up to the match) changed nothing: the
cascade asks from past the last match. A fix would need a single-pass stage that reproduces the
cascade's result, as for JSON's `/*/*"a` and clike's comment/string cascades (AGENTS.md,
`docs/languages/clike.md`).

## Speed

From `check-language` (212 corpus files, 1,954,949 characters), the final run:
`warmMs {"ours":63.1,"prism":40.4}`, ratio 1.56; cold 102.1 ms against 55.8 ms. An earlier run:
warm 71.3 / 47 ms (1.52), cold 146.4 / 86.8 ms. Within the 2x target; not tuned further.

## For a reviewer

- Greedy matchers find `"`, `//`, `/*`, `*/` by lookup (`nextOccurrence`, `nextBlockClose`) and
  line ends with `nextLineEnd`. The rest are not greedy and scan their fragment forward once.
- `number` decides each position in O(1) apart from the digit/based-digit runs it then returns,
  so it is linear; `function` skips whole words.
- Corpus: 53 RosettaCode solutions, 146 GitHub files (`test/corpus/github.json`), Prism's
  fixtures and 4 local files (`test/corpus/verilog.txt`: nvim-treesitter-context's and
  netlistsvg's `test.v`, rainbow-delimiters' SystemVerilog sample, evil-matchit's `hello.v`):
  no other Verilog sources exist on this machine.
