# EBNF

`src/languages/ebnf.ts`, from `prism-ebnf.js` (no other component changes it, no hook). Token
types in Obsidian's order: `comment` (`\(\*[\s\S]*?\*\)`), `string` (greedy,
`"[^"\r\n]*"|'[^'\r\n]*'`), `special` (greedy, alias `class-name`, `\?[^?\r\n]*\?`),
`definition` (lookbehind, `im` flags, alias `rule keyword`,
`^([\t ]*)[a-z]\w*(?:[ \t]+[a-z]\w*)*(?=\s*=)`), `rule` (`\b[a-z]\w*(?:[ \t]+[a-z]\w*)*\b`, `i`),
`punctuation` (`\([:/]|[:/]\)|[.,;()[\]{}]`), `operator` (`[-=|*/!]`). No inside grammars, no
other languages.

## Prism quirks reproduced

- **Comments don't nest and aren't greedy**: `(* (* *)` is one comment; `(*)` is no comment (the
  close has to start after the opener). A string or special that overlaps a comment swallows it
  (greedy), and the comment is matched again on what is left (rematch).
- **Strings and specials end only at `\r` or `\n`**: U+2028 and U+2029 are part of the body. A
  quote that meets a line break before its closing quote opens nothing; the search moves on to
  the next quote of that kind (the one after the line break), which may then open a string.
- **`[a-z]` with `i` and no `u` is ASCII only**: the Kelvin sign (U+212A), `ſ` and `ı` are not
  letters (they would be under `iu`). `é` is neither a letter nor `\w`, so `aé` gives the rule `a`.
- **A run of words is all or nothing.** `(?:[ \t]+[a-z]\w*)*` needs a letter after its blanks
  (`a 1b`: rule `a`; `a _b`: rule `a`, `_b` plain). A word's end is always `\b` and never followed
  by a letter, so neither definition nor rule ever backtracks to a shorter run: the longest run
  matches, or (definition's `(?=\s*=)` failing there) nothing at that line start does. Blanks
  are only space and tab: `a b` (U+00A0) is two rules, but `\s*` in the lookahead takes U+00A0
  and line breaks (`x\n=` is a definition).
- **Definitions start at a line start of their fragment** (`^` with `m`, so also after `\r`,
  U+2028, U+2029). The fragment is the text between tokens found before, so a fragment's start
  counts: `(* c *) a = b` has the definition `a`, although `a` follows a comment on its line. The
  lookbehind (`[\t ]*`) is dropped from the token.
- `(:`, `:)`, `(/`, `/)` are punctuation; a lone `:` is nothing and a lone `/` is an operator.
  `(/` wins over `(` (first alternative at the same start).

## Matchers

- `comment`: the first `(*`, then the first `*)` two or more characters later (both by
  `nextOccurrence`). If the first opener has no close, no later one does.
- `string`/`special`: one helper per quote character. The first quote opens a string if the next
  quote of its kind comes before the next `\r`/`\n` (scanned directly for bodies up to 32
  characters, by lookup beyond). Which quote is the first to open one, from a given quote on,
  doesn't depend on where the search started: memoized per quote kind (`ebnf-double`,
  `ebnf-single`, `ebnf-special`). `string` first looks a few characters ahead for a quote that
  opens a short string, directly: a rematch cascade searches thousands of times, a short way each,
  and lookups there cost more than Prism's regex (this took the `*)"a?` cascade from 1.8x Prism
  to 0.8x).
- `definition`: from line start to line start (`nextLineEnd`), blanks, a letter, the run of
  words, then `\s*` and `=`.
- `rule`: from run of word characters to run; a run that starts with a letter (and has no word
  character before it) matches.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                        | Caught by                                                        |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| B1 backtracking: a failed word iteration keeps its blanks (`a  1` → `a  `) | `definition[0]`, `rule[0]`, random input (all kinds), real files |
| B2 boundary edge: `from` taken as a `\b` (rule inside a word run)          | `rule[0]`                                                        |
| B3 line terminator: U+2028 ends a string/special                           | `string[0]`, `special[0]`, random input (all kinds)              |
| B4 case folding: Kelvin sign (U+212A) taken as a letter                    | `definition[0]`, `rule[0]`, random input (all kinds)             |
| B5 line break rule: a `\r` far (>32 chars) inside a string body not seen   | `string[0]`, `special[0]`, random input (all kinds)              |

B4 first survived: the pieces had an ASCII `K` where U+212A was meant; fixed (pieces with
U+212A). Two more plants survived and are equivalent, not gaps:

- the fast path in `string` reporting "no string" where its short scan was merely too short: the
  lookup path then finds the same match;
- single quotes sharing the double quotes' memo: the memos are keyed by quote positions, which
  never coincide between the two kinds. (Separate names are kept anyway.)

## Growth

Linear here, quadratic in Prism (added to `test/parity/ebnf.test.ts` as `growth` cases): unclosed
comment openers (`(*\n`: 16k characters, ours 1.6 ms, Prism 26.6 ms), `(*"`, `"(*` (Prism 316 ms
at 64k, ours 3.2 ms), `(*?`, `?(*?*)`, `(*a"b`, `a = "`.

Quadratic in both: **rematch cascades between `string` and `special`**. Strings and specials
overlap (`?"?"?"…`: the string pass finds `"?"`, then each special `?"?` starts in one string
and ends inside the next, swallowing it; the string is matched again on what is left, which
overlaps the next string, and so on to the end of the text, once per special). This is Prism's
own algorithm; reproducing its result in one pass would need a single-pass stage. Ms, best of 3,
built package (ours) and the oracle, at 4k / 16k characters:

| Unit        | Ours 4k / 16k | Prism 4k / 16k |
| ----------- | ------------- | -------------- |
| `?"`        | 56.6 / 1001.9 | 71.2 / 1428.7  |
| `"?`        | 49.8 / 866.8  | 61.1 / 1348.5  |
| `?'"`       | 21.4 / 335.8  | 37.0 / 500.9   |
| `'?"`       | 32.4 / 504.5  | 47.3 / 810.5   |
| `?"'?`      | 66.0 / 1126.9 | 98.7 / 1655.0  |
| `\t?'?`     | 41.5 / 711.1  | 65.3 / 922.7   |
| `*)"a?`     | 10.3 / 168.5  | 11.2 / 223.1   |
| `:)?a"?"`   | 19.1 / 329.4  | 20.6 / 398.2   |
| `Rule?'?*)` | 16.1 / 170.3  | 15.2 / 176.4   |
| `'*)?`      | 15.8 / 290.3  | 22.1 / 337.1   |

At 64k: `?"` ours 15.0 s, Prism 29.0 s; `*)"a?` (before the fast path) ours 19.7 s, Prism 10.3 s.

The growth search's other REVIEW lines (`aé`, eight U+00A0, `\na =`, `??`, `?a\nb?`, `\nx\n=`,
`"a\nb"`, `a=`, `\nx _ =`, `'"'?a   ? `: 5 to 17 ms for the larger text) are linear when
measured again (ms at 16k / 64k / 256k / 1M, ours): `aé` 15.7 / 8.4 / 67.0 / 268.1, `\na =`
2.2 / 7.3 / 54.5 / 273.6, `??` 7.8 / 5.5 / 46.3 / 259.5, `a=` 6.7 / 11.8 / 73.1 / 278.2,
`\nx _ =` 1.2 / 6.7 / 35.2 / 177.7 (the step from 64k to 256k is allocation of 100k+ tokens).

Mixed openers probed by hand (4k / 16k, ours and Prism), all linear here: `"'`, `'"\n`,
`"a'b"c'`, `(*"*)`, `"(*"*)`, `?\n"`, `"\n?`, `(*\n`, `?"\n`, `"?\n'`, `?'a\n`, `"\n'`,
`'\n"\n?\n`, `\na = `, `a b c d e f `, `\n a b c d`, `\na ="?`.

A second `check-language` run (load average near 60) reported another 12 inputs at 9x to 23x,
all at 5 to 10 ms for the larger text and with no quote chains (`|;`, `[!`, `(/[`, `(a ::= bA`,
`/"a\nb"`, …; `|;` and `(/[` were 11.6x and 19.6x in Prism too). Measured again (ms at 16k / 64k /
256k / 1M, ours, still under that load): `|;` 3.1 / 21.0 / 172.0 / 749.1, `[!` 2.1 / 19.1 / 283.9 /
1340.7, `(/[` 7.9 / 17.4 / 140.8 / 754.6, `/"a\nb"` 16.7 / 31.3 / 218.3 / 613.8, `"a]syntax = { rule
} ;\n"` 1.4 / 24.5 / 156.9 / 960.3. These are punctuation and operator tokens one after another
(the matchers are single forward scans; nothing is searched twice); the steps above 4x come with
the token count (allocation and GC of a million tokens on a loaded machine), not with any scan.

## Speed

`check-language`, first run: 166 files, 1,553,460 characters; cold ours 485.7 ms / Prism
368.2 ms, warm ours 92.3 ms / Prism 80.2 ms (ratio 1.15). Final run (machine loaded): cold
909.6 / 642.8 ms, warm 226.0 / 268.7 ms (ratio 0.84).

## For a reviewer

- RosettaCode has no EBNF. The corpus is GitHub's 150 files (`github.json`), Prism's fixtures,
  and 9 local files: semver's `range.bnf`, Python's lib2to3 and black's pgen grammars, Nim's
  `doc/grammar.txt`, and four PEG.js grammars (not EBNF, but real grammar text with strings,
  rules, `=`, `/` and comments of another kind).
- The cascades above are recorded, not fixed: ours is at or below Prism there.
