# DAX

`src/languages/dax.ts`, from `prism-dax.js`. Obsidian's effective grammar is the file's own: no
component modifies it, it has no `inside` grammars and no hooks. One greedy pattern (string); the
rest run on the fragments between tokens. The comment is the only lookbehind.

## Prism quirks reproduced

- **comment** (`(^|[^\\])(?:\/\*[\s\S]*?\*\/|(?:--|\/\/).*)`): a comment opener right after a
  backslash is none (`\//x`, `\--x`); the character before must lie in the same fragment (or the
  opener is at the fragment's start). An unclosed `/*` is no comment at all, and no line comment
  either (`/*` doesn't start with `//`). A line comment stops at any line terminator (`\r`,
  U+2028, U+2029 too).
- **Quoted names and strings** (`'(?:[^']|'')*'(?!')`, `"(?:[^"]|"")*"(?!")`): a doubled quote
  continues, the first lone quote closes; no backslash escapes (`"a\"b"` is the string `"a\"`,
  then `b` and an unclosed `"`). Without a lone quote up to the end, the loop's back-off never
  finds a match (each earlier stop is before a doubled quote, where `Q(?!Q)` fails): no token, so
  `'a''` is not a data field. Bodies span lines.
- **data-field**: the optional column `\[[ \w\xA0-\uFFFF]+\]` right after the closing quote
  (`'x' [a]` gives the data field `'x'` and the measure `[a]`); the class takes space, `\w` and
  everything from U+00A0 up (U+00A0, U+2028, non-ASCII letters), but not tabs or line breaks.
  The second alternative `\w+\[…\]` can't give back (a `\w` is no `[`), so it takes the whole run
  of word characters before the `[` from where the search starts (`a.b[c]`: the data field is
  `b[c]`), with no `\b` before it.
- **function** (`\b(?:ABS|…)(?=\s*\()`, `i`): no `\b` after the name, but the lookahead needs
  `\s*\(`, so a name is the rest of a `[\w.]` run right before the spaces before a `(`:
  `IF.EAGER(` is one name, `IF.(` none, `X.SUM(` gives `SUM` (a word start after a `.`),
  `SUM_(` none. The `\s*` crosses lines and takes U+00A0. `TRUE(`/`FALSE(` are functions (before
  boolean). ASCII-only case folding (`i` without `u`).
- **keyword**: `ORDER\s+BY` and `START\s+AT` take any whitespace (line breaks, U+00A0) and need
  `\b` after the second word.
- **number** (`\b\d+(?:\.\d*)?|\B\.\d+\b`): `1.` takes its dot; `.5a` is no number; digits inside
  a word aren't at a `\b`.
- **operator**: `|` alone and `:` alone are none (`||`, `:=` are); `<=>` is one operator. `IN` and
  `NOT` as words, any ASCII case; `İN` (U+0130) is none.

## Planted bugs (recipe step 5)

Each planted alone in a copy of `dax.ts`, the parity suite run, the file restored from the copy.

| Bug                                                               | Kind           | Result     |
| ----------------------------------------------------------------- | -------------- | ---------- |
| quoted text: unclosed after a final `''` closes on its first half | backtracking   | caught     |
| comment: lookbehind character taken from before `from`            | lookbehind     | caught     |
| string: a backslash escapes the next `"`                          | escape         | caught     |
| line comment ends only at `\n`                                    | line endings   | caught     |
| `lower()` folds non-ASCII (`İ` to `i`)                            | case folding   | caught     |
| data-field: `\w+` run extended before `from`                      | search start   | caught     |
| number: `1.` needs a digit after the dot                          | optional group | caught     |
| keyword: no `\b` after `ORDER\s+BY` / `START\s+AT`                | boundary       | caught     |
| measure class without U+00A0                                      | character set  | caught     |
| function: `\s*` before `(` only space, tab, `\n`                  | whitespace     | caught     |
| string and quoted name share one memo                             | memo           | equivalent |
| measure / column class without surrogates (U+D800–U+DFFF)         | character set  | caught     |
| function: no `\b` before the name (`XSUM(` gives `SUM`)           | boundary       | caught     |
| operator: `<=>` as `<=`                                           | optional group | caught     |
| keyword: `ORDER\s*BY` / `START\s*AT`                              | quantifier     | caught     |
| function: longest names never tried (window off by one)           | search window  | caught     |
| comment: block close searched from the `*` (`/*/` closes)         | overlap        | caught     |
| number: no `\b` after `\B\.\d+` (`.5a` gives `.5`)                | boundary       | caught     |
| data-field: column accepted after a space (`'x' [a]`)             | adjacency      | caught     |

The case-folding plant first survived: the only word starts it could affect are ASCII (they are
found through an ASCII table), so it needed a keyword with an `i` after its first letter:
`DEFİNE` and `defİne` were added. The surrogate plant (a reviewer's) also first survived: no
piece had a character outside the BMP. Without the `u` flag `\xA0-\uFFFF` is a range of UTF-16
code units, surrogates included, so Prism gives `[😀]` as a measure and `'x'[😀]`, `t[a😀]` as
data fields; pieces with an emoji and lone surrogates (in brackets, a comment, a string) were
added. The shared memo is equivalent: memo entries are recorded at
the position right after a doubled quote (the scan hops from quote pair to quote pair), and a
position can't follow both a `""` and a `''`; scan starts (right after an opening quote) are
never recorded (only positions after the 64th step are).

## Growth

`scripts/growth.ts`: 0 of 627 inputs grow faster than 8x. The first run found one input family
where ours was quadratic and Prism linear: quoted table names with columns (`'Sales'[Amount]`
repeated: 19.6x for 4x the text). The data-field matcher looked for the next `[` after a word
character through every `[` up to the end of the text on each call (every `[` there follows a
`'`); it now looks only up to the next quote. Fixed, and a `growth()` case.

Probed by hand (best of three, ms; built package), mixing greedy and comment openers:

| Unit       | Prism 4k | Prism 16k | Prism 64k | ours 4k | ours 16k | ours 64k |
| ---------- | -------- | --------- | --------- | ------- | -------- | -------- |
| `"/*"`     | 0.5      | 7.1       | 119.0     | 0.9     | 1.1      | 3.2      |
| `"/*`      | 1.8      | 11.5      | 164.2     | 1.4     | 2.6      | 9.1      |
| `'/*`      | 0.9      | 11.9      | 155.5     | 0.6     | 1.8      | 6.7      |
| `/*'`      | 0.8      | 10.4      | 159.4     | 0.4     | 1.8      | 8.0      |
| `"--" `    | 3.2      | 12.9      | 141.4     | 3.2     | 2.1      | 8.9      |
| `''"/*`    | 1.0      | 6.7       | 105.1     | 1.6     | 1.9      | 14.4     |
| `'' "" /*` | 0.5      | 4.9       | 68.2      | 0.4     | 1.6      | 19.0     |
| `"//" `    | 2.0      | 12.2      | 180.0     | 2.6     | 2.1      | 8.4      |
| `x("/*`    | 0.9      | 7.3       | 90.2      | 0.4     | 2.2      | 5.3      |

Prism is quadratic wherever unclosed `/*`s repeat (each is scanned to the end of the text by the
comment regex) and on `"--" ` and `"//" ` (a rematch cascade: each string swallows the line comment that
starts inside it). Ours finds `*/` and line ends by lookup and memoizes the quoted bodies
(`dax-sq`, `dax-dq`), and is linear on all of them (checked further at 256k and 1M characters
for `'' "" /*`, `''"/*`, `"/*`, `[a"`, `'[`: about 4x per 4x; `"//" ` at 256k: Prism 3033 ms, ours
64 ms). The spaced forms matter: without the space after the closing quote (`"--"`, `"//"`) the
next string's opening quote directly follows, and Prism is linear. Also probed, linear for both:
`"--"`, `"//"`, `'"--`, `"'--`, `x['`, `'a[b]`, `a[b]'`, `[a"`, `'[`, `"[a] `, `'--\n`,
`"-- "`, `x.y.z`, `a[b`. The Prism-quadratic ones and the data-field fix are `growth()` cases in
`test/parity/dax.test.ts`.

## Speed

First measurement 2.42x Prism warm. The quoted-body scan now hops from quote to quote instead
of calling a step per character, keyword and boolean skip whole words and try only words whose
first letter starts one of theirs, number and operator skip words, and function goes from `(`
to `(` (a name must end right before one). Final speed line from `check-language`:

    {"language":"dax","files":159,"chars":446051,"coldMs":{"ours":69.6,"prism":30.3},"warmMs":{"ours":16.2,"prism":11},"warmRatio":1.47}

(1.22 in the last run, `{"ours":18.9,"prism":15.5}` warm: the machine was busy.)

Linear but far slower than Prism on long runs of quotes: `'` repeated, ours 15.8 ms at 256k
characters (83 ms at 1M), Prism 0.3 ms; `"//"` repeated, ours 9.8 ms at 256k, Prism 0.3 ms.
Prism's regex runs natively over the run once; ours steps through the quoted body pair by pair
and records a memo entry per pair after the 64th step. Taking a whole run of doubled quotes in
one step would make it quadratic instead: a start inside the run (the other parity, tried after
a start fails) would scan the rest of the run again with nothing recorded on the way. Left as
is: below the growth gate and not seen in real files.

## Corpus

No DAX files on this machine (`.dax`, `.msdax` under `/nix/store`, `/usr/share`, `~`) and no
RosettaCode language: the corpus is the 150 GitHub files of `test/corpus/github.json` and Prism's
9 fixtures.

## For a reviewer

- `fn` searches by `(`: the runs before successive `(`s are in text order and disjoint, so the
  leftmost match is the first word start (from `from` on) in the first run whose rest is a name.
  The backward scans stop at `from`.
- `dataField` interleaves the next quote and the next `[` after a word character; a run before
  a `[` past the next quote starts past that quote (the run holds no quote).
