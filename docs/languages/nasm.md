# nasm

`src/languages/nasm.ts`: prism-nasm.js as Obsidian loads it. No other component modifies it, it
requires no other language and has no hook; the effective grammar (`scripts/dump-grammar.ts nasm
3`) is prismjs 1.30.0's file. **No pattern is greedy**, so there are no rematches: each pattern runs
once over the text between the tokens found before it (a new fragment after every match, where `^`
holds at the fragment's start). No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`;.*$`, `m`) comes first: a `;` inside a string starts a comment (`"a ; b"` is a
  string opener, a comment and nothing else). `.*` stops at `\n`, `\r`, U+2028 and U+2029.
- `string` (`(["'`])(?:\\.|(?!\1)[^\\\r\n])*\1`): the first unescaped quote of the same kind
closes it; a CR or LF fails it, U+2028/U+2029 don't, but a backslash before any of the four line
terminators (`.`) or at the end fails it. Units start with different characters and none is the
  quote, so backtracking never changes the end.
- `label` (`(^\s*)[A-Za-z._?$][\w.?$@~#]*:`, `m`, lookbehind): `\s*` crosses line breaks, and the
  fragment's start is a `^`, so `a:b:c:` is three labels (each match leaves a new fragment that
  starts with `^`). Neither whitespace nor `:` is a name character, so a match ends at a `:` and
  its name is the whole run of name characters before it: ours goes from colon to colon (found by
  lookup) and checks the whitespace back to a line start at `from` or later. `1x:` is no label
  (`1` can't start one, and `x` has no line start before it).
- `keyword`:
  - `\[?BITS (?:16|32|64)\]?`: case-sensitive, exactly one space; the `[` only when at `from` or
    later.
  - `(^\s*)section\s*[a-z.]+:?` (`i`, `m`): no word boundary (`sectionfoo` is a keyword);
    case-insensitive for ASCII only (the `i` flag without `u`: `ſection`, `sectıon` are not
    keywords, though `ſ`/`ı` upper-case to `S`/`I`); line by line, the search goes on after the
    first non-space character of each line.
  - `(?:extern|global)[^;\r\n]*` (`i`): no boundary, anywhere in a line (`xglobalx` holds one), to
    a `;`, CR or LF (U+2028 included in the token).
  - `(?:CPU|DEFAULT|FLOAT).*$` (`m`): case-sensitive, anywhere (`DEFAULTS` too), to the line's end.
- `register`: every alternative is word characters only and the pattern has `\b` on both sides,
  so a match is a whole word (an ASCII `\w` run): each word is checked against the alternatives
  (`r100`, `xmm100`, `eaxx`, `r8x` are none).
- `number` (`(?:\b|(?=\$))(?:…)\b`, `i`): a start is a `$`, a digit after a non-word character,
  or a `.` after a word character (`x.5` has the number `.5`). The alternatives are tried in order;
  every run (`[\da-f]+`, `\d+`, `[0-7]+`, …) only counts at its longest, since a shorter one leaves
  a word character before the next character the pattern needs, which `\b` refuses. Where it
  matters, the optional parts back off: `0x1.8z` is `0x1` (the fraction is given back so that the
  `\b` before `.` holds), `1.5z` is `1`, `1.5.e3` is `1.5.e3`, `1e3z` and `0x1p3z` are no numbers
  at that start; `$1g` holds none (the `\b` after `$1` fails, and so does `1g`).
- `operator`: `[\[\]*+\-\/%<>=&|$!]`.

## Planted bugs

Each bug was planted alone in a copy of `nasm.ts`, the suite (`test/parity/nasm.test.ts`) run, and
the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                                              | Caught by                                                                        |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| number: `\d+\.\d+` not backing off to `\d+` when the tail's `\b` fails (`1.5z`; backtracking)    | `number[0]`, random tokens (three suites)                                        |
| label: the `^\s*` lookbehind allowed to start before `from` (lookbehind edge)                    | `label[0]`                                                                       |
| string: `\` before U+2028/U+2029 taken as an escape (escape rule)                                | `string[0]`, random tokens (three suites)                                        |
| `extern`/`global`/`section`: case folded with `toUpperCase` (`ſ` → `S`, `ı` → `I`; case folding) | survived at first; after adding `ſection`/`sectıon` pieces: `keyword[1]`, tokens |
| comment: `.*` stopping only at `\n` (line terminators)                                           | `comment[0]`, `keyword[3]`, random tokens, real files                            |
| string: a memoized end past the fragment taken (fragment edge)                                   | long random input                                                                |
| register: the `mm` of `[xyz]mm\d\d?` compared case-sensitively (`XMM0`; case of later letters)   | survived at first; after adding `XMM0`/`xMm3` pieces: `register[0]`, tokens      |
| register: the `r` of `[cdt]r\d` compared case-sensitively (`CR0`)                                | real files only at first; after adding `CR0`/`Tr6` pieces: `register[0]`, tokens |

Two more plants turned out equivalent and were not kept: a check that a label's name run goes on
before `from` (the whitespace check already fails there: no line start follows a name character;
the check was removed), and allowing `r…` registers of five characters (no five-character word
passes the `r\d\d?[bwd]?` walk).

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) finds nothing above 8x. Probed by
hand at 16k → 64k characters (CPU ms, best of three; Prism is quadratic on all of these, ours
linear; all are in `test/parity/nasm.test.ts`):

| Unit repeated  | Prism                    | Ours             | Why Prism is quadratic                                                 |
| -------------- | ------------------------ | ---------------- | ---------------------------------------------------------------------- |
| `  \n`         | 120 → 1,901              | 1.1 → 3.1        | `label`/`section`: `^\s*` from every line start runs to the end        |
| `\t\r\n`       | 232 → 3,686              | 0.6 → 2.7        | the same                                                               |
| `\"`           | 160 → 2,736              | 12 → 59          | each quote's string scans to the line's end (escaped quotes) and fails |
| `\'`, `` \` `` | 181 → 3,706, 216 → 3,281 | 12 → 67, 12 → 60 | the same, per quote kind (one memo each)                               |
| `'a'\"`        | 80 → 1,301               | 4.3 → 27         | the same, and each `'a'` match cuts a new fragment (memo on the text)  |
| `\"x:`         | 102 → 1,631              | 4.7 → 21         | the same, with labels cutting the fragments                            |

Mixed openers (`"\"'a'`, `` `\`"x" ``, `"'`, `"x:`, `;"`, `"\n`) are linear in both. There is no
rematch cascade (nothing is greedy).

## Speed

`check-language`: `{"language":"nasm","files":217,"chars":1948225,"coldMs":{"ours":97.3,"prism":66},"warmMs":{"ours":56.9,"prism":40.1},"warmRatio":1.42}`.
The first version was at 1.7: `label` went line by line (now colon to colon, found by lookup),
`CPU`/`DEFAULT`/`FLOAT` and `BITS ` are found by lookup, letter sets are bit masks, and a string
is scanned in place for 32 units before the memoized scan. A memoized "next `section`" scan was
tried and was 4x slower (a memo entry per character): `section` goes line by line instead.

## Corpus

No RosettaCode language maps to `nasm`. Real code: 83 GitHub files from `test/corpus/github.json`
(mixed dialects: Linguist's "Assembly"), Prism's fixtures, and 127 local files in
`test/corpus/nasm.txt`. Very little NASM proper is on this machine: the local files are mostly
other assemblers (GAS/AT&T from musl and Go's runtime, MASM from greenlet, Hexagon from Rust's
compiler-builtins). Parity holds on any input, but real NASM is mostly the GitHub files.

## For a reviewer

- `number`'s alternatives are written out by hand in `numberAt` (no general backtracker): the
  argument that only the longest run counts is in the comments; the planted backtracking bug and
  pieces like `0x1.8z`, `1.5.e3`, `5e3dx` cover the back-off paths.
- Strings are memoized on the whole text per quote kind (`nasm-string-double`, `-single`,
  `-backtick`), mapped back to the fragment like Kotlin's `inFragment`.
