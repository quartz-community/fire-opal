# clojure

`src/languages/clojure.ts`: prism-clojure.js as Obsidian loads it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts clojure 3`) is prismjs
1.30.0's file. Prism knows it only as `clojure`. It requires no other language and has no inside
grammars. Greedy: `comment` and `string`. The keyword list (331 names) is data in
`src/languages/clojure-keywords.ts`, generated from Prism's regex; `test/parity/clojure.test.ts`
rebuilds the regex from it and compares it with Obsidian's. No shared file changed apart from
`registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`;.*`, greedy): every `;` starts one, to the next line terminator (`\n`, `\r`,
  U+2028, U+2029). A `;` inside a string is first a comment; the string, greedy, then swallows it.
- `string` (`"(?:[^"\\]|\\.)*"`, greedy): line breaks are fine inside, but a `\` before a line
  terminator (or at the end of the text) fails the string: the search moves on to the next `"`
  (`"a\⏎"b"` holds the string `"b"`). Every unit is forced, so the scan has no choices: it is
  memoized per position (`clojure-string`), and a scan that fails at `f` fails for every `"`
  before `f` too (they are escaped), so the search continues after `f` (none at all after an
  unclosed string).
- `char` (`\\\w+`): ASCII word characters only, so `\é` and `\(` are no chars (`\(` is then
  punctuation).
- `symbol` (`(^|[\s()\[\]{},])::?[\w*+!?'<>=/.-]+`, lookbehind): `::?` gives its second `:`
  back only to fail (a `:` is no name character), so `::`, `:::x` and `x:k` are none. `^` without
  `m`: only at the start of the fragment.
- `keyword` (`(\()(?:…)(?=[\s)]|$)`, lookbehind): no keyword has whitespace or `)` in it, so at
  most one alternative passes the lookahead (the one that runs to the next `[\s)]` or the end):
  a set lookup of at most 18 characters after each `(`. Case-sensitive (`(Defn` is a function).
  `$` without `m`: the end of the fragment, so `(defn` followed by a string or comment token is a
  keyword.
- `boolean`: `\b(?:false|nil|true)\b`.
- `number` (`i`, lookbehind `(^|[^\w$@])`): every digit run is taken whole (giving a digit back
  leaves a `\w` before `(?![\w$@])`). A fraction (`.5`, `/2`) or exponent that fails later is
  given back, and the `.` or `/` then passes the lookahead: `1.5x` and `1.5e` are `1`, `1/2/3` is
  `1/2`. A suffix letter `[lmn]` (any case) must be taken (`1N`, `1.5M`); `1Nx` is nothing. Hex
  `0x`/`0X` comes after the decimal alternative fails at `0|x`; radix `[1-9]\d?r…` takes a second
  digit or none (`2r1010`, `36rZZ`, `0r1` and `123r4` are none). Case folding is ASCII only (no
  `u` flag).
- `function` (`((?:^|[^'])\()[\w*+!?'<>=/.-]+(?=[\s)]|$)`, lookbehind): any character but `'`
  before the `(` (or the fragment's start), so `'(foo)` has no function and `x(foo)` does; the
  name is taken whole and must be followed by whitespace, `)` or the fragment's end.
- `operator` `[#@^`~]`, `punctuation` `[{}\[\](),]`.

## Planted bugs

Each bug was planted alone in a copy of `clojure.ts`, the suite (`test/parity/clojure.test.ts`)
run, and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                             | Caught by                                                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| number: a failed fraction not given back (`1.5x` → nothing; backtracking)       | `number[0]`, random tokens (all kinds)                                                      |
| function: lookbehind character allowed before `from` (lookbehind edge)          | `function[0]`                                                                               |
| string: `\` before U+2028/U+2029 taken as an escape (escape / line terminators) | random tokens (all kinds)                                                                   |
| number: exponent `E` not folded to `e` (case folding)                           | `number[0]`, random tokens (all kinds), real files                                          |
| keyword: candidate one character too short (`(clear-agent-errors`)              | survived at first; after adding the longest keywords as pieces: `keyword[0]`, random tokens |
| string: neither memoized nor skipping past a failed scan                        | growth: unclosed strings with escaped quotes (16x for 4x the text)                          |

The function lookbehind bug only shows in the matcher comparison: `function` isn't greedy, so the
engine calls it from the start of a fragment, where `from - 1` is outside the fragment anyway.

The string's memo and its skip past a failed scan each keep unclosed strings with escaped quotes
linear on their own (removing one of them is not caught; removing both is).

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) reported nothing in the final runs
(0 of 1015). One run of `check-language` reported `(.toUpperCase "s")a1""` at 10.5x, at 4-5 ms
(noise: by hand it is linear, Prism 0.5 / 0.5 / 2.0 ms, ours 0.8 / 1.0 / 2.8 ms at 4k / 16k / 64k).

Probed by hand (units mixing string and comment openers, unclosed strings, escaped quotes, `\`
before line breaks, brackets, names; repeated to 4k / 16k / 64k characters, tokens compared with
Prism's at 1, 2, 3, 7 and 300 repetitions: all identical). Times in ms (ours from source via
tsx, best of three):

| Unit      | Prism 4k / 16k / 64k | Ours 4k / 16k / 64k |
| --------- | -------------------- | ------------------- |
| `";"`     | 2.8 / 22.0 / 302.4   | 0.8 / 2.2 / 10.7    |
| `"\n;"`   | 1.6 / 11.1 / 167.7   | 1.1 / 1.1 / 5.3     |
| `";"(foo` | 1.6 / 8.8 / 128.3    | 0.6 / 1.5 / 7.6     |
| `"\`      | 0.7 / 0.6 / 2.5      | 1.2 / 1.0 / 3.6     |
| `;"⏎"`    | 3.5 / 3.3 / 16.3     | 3.0 / 4.6 / 23.6    |
| `"\⏎"`    | 0.1 / 0.4 / 2.7      | 0.2 / 0.7 / 3.6     |

The cause of Prism's quadratic cases is a rematch cascade: a string swallows the comment that
starts inside it, and the comment pattern is tried again from there, its `.*` running to the
end of the (single) line each time. Ours looks the line's end up (`nextLineEnd`). These units are
in `test/parity/clojure.test.ts` (`growth`), with `"\` and `"a\⏎` for the string's skip and memo.
No input stays quadratic.

Linear in both, ours slower in absolute terms on inputs made only of tiny tokens or failed
starts (64k characters, ours / Prism): `(` 18.1 / 6.7 ms, `((` 18.5 / 7.4 ms, `:` 7.2 / 0.4 ms,
`\` 6.5 / 0.3 ms. Real files are within 1.2x (warm).

## Speed

From `check-language` (250 corpus files, 142k characters), the final run: warm ours 5.3 ms,
Prism 4.9 ms (1.07x); cold ours 23.4 ms, Prism 18.3 ms. An earlier run: warm 6.0 / 5.1 ms
(1.17x), cold 33 / 16.7 ms.

## For a reviewer

- Local files are few (4 distinct Clojure/EDN files on this machine: Neovim plugin test samples
  and clojupyter's `deps.edn`); RosettaCode gives 947 Clojure solutions (300 used) and Prism's
  fixtures the rest. `test/corpus/github.json` lists no Clojure files (the two mentions are other
  languages' entries: a `.bat` and a `.bnf`), so GitHub contributes nothing; real-world project code (ns forms, reader
  conditionals, metadata-heavy code) is thin.
- `keyword` checks a set instead of trying the 331 alternatives in order; that relies on no
  keyword containing whitespace or `)` (the data test would catch a change in Prism's list, not
  in this property).
