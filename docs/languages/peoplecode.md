# PeopleCode

`src/languages/peoplecode.ts`, from `prism-peoplecode.js` (alias `pcode`; no other component
changes it, no hook). Token types in Obsidian's order: `comment`, `string` (the only greedy one),
`variable`, `function-definition` (alias `function`), `class-name` (inside: `punctuation` for
`:`), `keyword`, `operator-keyword` (alias `operator`), `function`, `boolean`, `number`,
`operator`, `punctuation`. No other language inside.

## Prism quirks reproduced

- **`comment`** is one regex of four alternatives; at most one can start at a position.
  - `/* */` and `/+ +/` end at the first close after the opener's two characters (`/*/` and
    `/+/` are not closed by their own character). Unclosed, they are no comment.
  - `\bREM[^;]*;`: case-sensitive (the regex has no `i`: `rem x;` is no comment), `\b` only
    before it (`REMARK x;` is one, `xREM;` isn't), and it runs over line breaks to the next `;`.
    Without a `;` after it, it is no comment.
  - `<* … *>` nests one level: `<*(?:[^<*]|\*(?!>)|<(?!\*)|<\*(?:(?!\*>)[\s\S])*\*>)*\*>`. Each
    loop position takes exactly one alternative, so the body ends at the first `*>` that isn't
    inside an inner `<* … *>` (an inner one ends at its first `*>`, which must start after the
    inner `<*`: `<*>` doesn't close itself, neither as the outer nor as an inner one). An inner
    `<*` without a `*>` after it fails the whole comment (giving iterations back never lands on
    a `*>`). Deeper nesting (`<* <* <* *> *> *>`) ends at the second `*>`.
- **`string`**: `''` / `""` inside are taken in pairs; a single quote closes when it isn't
  followed by another (`(?!')`). A `\r` or `\n` leaves it unclosed (U+2028 and U+2029 don't);
  backtracking can't rescue an unclosed one (a give-back lands on a doubled quote or a plain
  character), so the next quote is tried: `'a''` + line break gives the string `''`.
- **`function-definition`** and **`class-name`**: the lookbehind is `^` (the fragment's start)
  or one character that is neither `\w` nor `-` (`-local x`, `xmethod m` give nothing). The
  keyword needs no `\b` after it but `\s+` (any ECMAScript whitespace, line breaks too), then
  the token is the `\w+` name; `class-name` adds `(?::\w+)*` (`a:b:c`, a trailing `:` left out).
  `i` without `u`: ASCII case folding only.
- **`keyword`**: `\b…\b` with `i`; `when-other` is tried before `when`, `returns` before
  `return` (`when-otherx` gives `when`). `end-if` etc. start at any `\b` (`x-end-if`).
- **`function`**: `[_a-z]\w*(?=\s*\()` has no `\b`: in `1f(` the name is `f`, in `12(` there is
  none. The lookahead's `\s*` crosses line breaks.
- **`number`**: `\b\d+(?:\.\d+)?\b`: `1.5x` gives `1` (the fraction fails `\b`, the integer part
  ends at the `.`), `12a` gives nothing, `.5` gives `5`.
- **`operator`**: `<>`, `<=`, `>=`, `!=` (a lone `!` is none), `**`, then single `-+*/|=@<>`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                  | Caught by                                                                       |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `number`: a fraction failing `\b` fails the match (no backing off to the integer)    | `number[0]`, random input (all kinds), alias                                    |
| `function-definition` / `class-name`: the lookbehind character may lie before `from` | `function-definition[0]`, `class-name[0]`                                       |
| `string`: U+2028 ends a string like `\n` (line-terminator rule)                      | `string[0]`, random input with other whitespace, long random input              |
| `function`: `[_a-z]` without the `i` flag's folding (case-folding rule)              | `function[0]`, random input (all kinds), alias, real files                      |
| `comment`: an inner `<*`'s close searched from its `*` (`<*>` closes itself)         | `comment[0]` (after adding `<* <*> *>`, `<*<*>`, `<*<*>*>`), random input (all) |
| `comment`: the whole-text memo's end not cut at the fragment's end                   | long random input                                                               |

The lookbehind plant shows only in the matcher test: in a tokenize, a pattern that isn't greedy
runs on its fragment from 0. The fragment plant shows only on long input (the memo exists from
256 characters on).

## Growth

Fixed: `<*<**>` repeated was worse than Prism (ms at 4k / 16k / 64k: 20.1 / 371.9 / 8517.3;
Prism 4.2 / 66.0 at 4k / 16k). Each `<*` opens a nested comment whose inner `<**>`s run it to the
end of the text, unclosed; the next `<**>` then is a comment, and the rest is a new fragment where
the next `<*` scans to its end again. The body scan was memoized per fragment, which dies with it.
It is now memoized on the whole text (`located`), and an end past the fragment's end is no match
there. After (ours 16k / 64k / 256k / 1M, Prism 16k / 64k / 256k, CPU ms, best of 3):

| Unit       | Ours                          | Prism                   |
| ---------- | ----------------------------- | ----------------------- |
| `<*<**>`   | 15.6 / 89.2 / 355.4 / 1449.6  | 54.6 / 895.5 / 10546.8  |
| `<*>`      | 24.0 / 106.0 / 447.2 / 1907.8 | 84.4 / 1509.0 / 25646.4 |
| `<* <* *>` | 12.6 / 53.4 / 274.8 / 1099.6  | 39.9 / 671.8 / 10350.4  |
| `'<*'`     | 1.9 / 6.6 / 35.3 / 189.0      | 91.3 / 1218.8 / 17925.0 |

Prism is quadratic on all of these (its comment regex rescans the unclosed nested comment from
every `<*`, and a string swallowing a comment opener restarts the cascade); ours is linear. They
are growth cases in `test/parity/peoplecode.test.ts`, with `<*><**>`, `=returns <* <* *>`,
`"/*"`, `'REM'`, `<*'`, `REM <*` and `x` (one long word: Prism's `function` tries
`\w*(?=\s*\()` from each letter, 452 ms at 16k; ours 1.6 ms).

Other units probed by hand at 4k / 16k / 64k (linear in ours; Prism quadratic where it says so):
`"/+"`, `'"`, `"'`, `'''"`, `"""'`, `/*'`, `REM '` (Prism 2.4 / 35.9), `/+"`, `'<*`, `'/*`,
`'REM `, `"/+`, `'a''`, `'''`, `<*'*>'`, `/*'*/'`, `'*/'/*`, `REM;'`, `'REM;'`, `'<*'<*`,
`'x\n`, `''`, `function `, `class a:`, `local `, `a(`, `1.`, `%`, `%a`, `end-`, `'<**>'`,
`"REM";`, `<*"*>"`, `a  `, `f\n`, `<* REM` (Prism 5.4 / 91.4), `/* <*`, `<* /*`.

`check-language`'s growth search: first run flagged 6 inputs, five of them the nested-comment
cascade above (fixed); the second run flagged only `.5` (ours 9.5x at 5 ms, Prism 4.0x). By hand it
is linear (ours 16k / 64k / 256k / 1M: 13.0 / 11.1 / 104.8 / 413.7; Prism 16k / 64k / 256k: 4.0
/ 6.4 / 63.5): a token-dense input (every `.` and digit run a token) where the step from 64k to
256k shows the garbage collector in both. The final run flagged none (0 of 590).

## Speed

`check-language` (9 files, 2,737 characters): one run cold ours 3.0 ms / Prism 6.9 ms, warm
1.0 / 0.8 ms (ratio 1.35); final run cold 3.9 / 6.9 ms, warm 1.0 / 0.8 ms (ratio 1.26). The
corpus is far too small for a meaningful speed figure.

## For a reviewer

- **The corpus is thin**: 2 RosettaCode solutions and Prism's 7 fixtures (9 files, 2.7k
  characters). No PeopleCode files on this machine (searched for `*.pcode`, `*.peoplecode`,
  `*.ppc`), none listed in `test/corpus/github.json`. `test/corpus/peoplecode.txt` holds only a
  comment saying so. Parity rests on the pieces (every branch reaches the 1,000-hit gate) and
  random/long/whitespace-mutated input.
- `nestedEnd` (the `<* *>` body) is the one scan memoized on the whole text; strings are greedy
  (they run on the whole text anyway) and are memoized per quote kind.
