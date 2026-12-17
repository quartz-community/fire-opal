# Arturo

`src/languages/arturo.ts`, from `prism-arturo.js` as Obsidian loads it (Prism id `arturo`, alias
`art`). No other component changes it and it has no hook. The effective grammar
(`scripts/dump-grammar.ts arturo 3`) is prismjs 1.30.0's file. Token types in Obsidian's order:
`comment`, `character` (alias `char`), `string`, `regex`, `html-string`, `css-string`, `js-string`,
`md-string`, `sql-string`, `sh-string`, `multistring` (alias `string`), all greedy except
`number` (between `character` and `string`); then `label`, `literal`, `type`, `color`,
`predicate`, `builtin-function`, `sugar`, `punctuation`, `symbol`, `boolean`. No flags apart
from `m` on the language strings and `multistring`. The only shared file that changed is
`registry.ts`, which is generated.

## Embedded languages

Each `{!lang` string has an inside grammar of `embedded` (alias `language-<lang>`) and `string`.
`embedded`'s inside grammar is the language Prism had **when prism-arturo.js ran**:
`html` → markup, `css` → css, `js` → javascript, `sql` → sql (our grammar objects for those). Prism's
`md` and `shell` weren't defined yet in Obsidian's load order, so `md-string` and `sh-string`
have an `embedded` token with no inside grammar (plain text, alias `language-md` / `language-shell`).
The suite checks this: it pairs our inside grammars with Prism's and stops at another language.

## Prism quirks reproduced

- **Language strings** (`\{!(?:html)$[\s\S]*\}`, `m`): the name has to end its line (`$` with
  `m`, so before `\n`, `\r`, U+2028 or U+2029), and the string runs to the **last `}` of the
  whole text**, swallowing everything in between (other language strings included). `{!htmlx`
  and `{!html}` are no language string. Without a later `}`, no `{!lang` matches at all.
- **`embedded`** (`(^\{!\w+\b)[\s\S]+(?=\}$)`): `^` and `$` without `m`, so it anchors to the
  token's whole text; `\w+` can't give back (`\b` inside a word fails). The rest is `string`:
  the `{!html` head and the final `}`.
- **`multistring`** (`».*|\{:[\s\S]*?:\}|\{[\s\S]*?\}|^-{6}$[\s\S]*`, `m`, greedy): the leftmost
  of the four. `{:` runs to the first `:}`, and without one falls back to the third alternative
  (the first `}`), so `{:}` is a multistring. A line of exactly six dashes (`^` and `$` with `m`,
  any line terminator) runs to the end of the text; seven dashes don't.
- **`number`** (`\b\d+(?:\.\d+(?:\.\d+(?:-[\w+-]+)?)?)?\b`): every digit run is whole; the
  optional parts are given back innermost first while the final `\b` fails. `1.2x` is `1` (the
  `\b` after `1` holds before the dot), `1.2.3x` is `1.2`, `1.2.3-+` is `1.2.3`, `1.2.3-a+` is
  `1.2.3-a` (`[\w+-]+` gives back to the last `\b`). `1x` and `a1` have none.
- **`string`** (`"(?:[^"\\\r\n]|\\.)*"`, greedy): only `\r` and `\n` end the body, so U+2028 is a
  string character, but a backslash before U+2028 (or a line end) fails it (`.`).
- **`regex`** (`\{\/.*?\/\}`): the first `/}` after `{/`, on the same line (`{//}` is a regex,
  `{/}` isn't).
- **`predicate`** (`\b(?:all|…)\?`): the `?` is part of the token, and only a whole word from the
  list can be it. **`label`** (`\w+\b\??:`) needs no `\b` before it, so it can start where a
  fragment starts in the middle of a word.
- **`character`** (`` `.` ``): one UTF-16 code unit, so an astral character is no character.

## Planted bugs (recipe step 5)

Each planted on its own in a saved copy of the module, then restored with `cp`. All caught:

| Bug                                                                       | Caught by                                      |
| ------------------------------------------------------------------------- | ---------------------------------------------- |
| number: `[\w+-]+` never gives back to an earlier `\b` (backtracking)      | `number[0]`, random input (all four)           |
| number: the `\b` before a digit at `from` ignores the text before `from`  | `number[0]`                                    |
| string: a backslash escapes U+2028/U+2029 (escape rule, line terminators) | `string[0]`, random input (all four)           |
| language strings: `$` only before `\n` (line terminators)                 | all six `*-string[0]`, random input (all four) |
| predicate: the `\b` at `from` ignores the text before `from`              | `predicate[0]`                                 |
| multistring: `{:` without `:}` doesn't fall back to the first `}`         | `multistring[0]`, random input (all four)      |
| embedded: `[\s\S]+` allowed to be empty                                   | all six `*-string[0] > embedded[0]`            |
| multistring: six dashes followed only by `\n` (line terminators)          | `multistring[0]`, random input (three)         |

A reviewer planted eight more, all caught: `character` accepting U+2028/U+2029 between the
backticks; `label` without the `?:` ending; `symbol`'s `<:` always `<`; `{/…/}` crossing line
ends; `number`'s `1.2x` giving no number (the fallback to the first digits); `embedded` needing
2 characters instead of 1; the sigil words' optional `?` never taken; `------` at the very end
of the text not accepted.

(Arturo's grammar has no `i` flag, so there is no case folding to plant.)

## Growth

The growth search (`check-language`) flagged 12 inputs as REVIEW, all at 5 to 7 ms. Timed again
on the built package (best of 3, ms, ours / Prism) they are linear in both, or linear in ours
where Prism isn't:

| Unit                                       | 4k        | 16k        | 64k         | 256k (ours) |
| ------------------------------------------ | --------- | ---------- | ----------- | ----------- |
| `loop 1..10 'x [ print x ]`LF              | 3.4 / 1.7 | 1.6 / 1.2  | 6.6 / 5.2   | 39.5        |
| `{!a}`                                     | 2.0 / 1.4 | 1.3 / 0.9  | 9.5 / 3.0   | 34.8        |
| `1.2.3x`                                   | 0.6 / 0.3 | 1.5 / 1.1  | 5.3 / 4.9   | 25.8        |
| `{!css`LF + 8 spaces                       | 0.2 / 0.7 | 0.8 / 10.4 | 2.9 / 182.5 | 11.7        |
| `{!sh`LF`f: function [a b][ a + b ]`LF`''` | 0.4 / 0.5 | 1.1 / 6.4  | 5.0 / 92.2  | 20.1        |
| `{//}`                                     | 1.1 / 0.3 | 2.0 / 1.3  | 8.5 / 5.1   | 42.8        |

Rematch cascades, probed by hand (repeat units mixing the greedy openers `;`, `` ` ``, `"`, `{/`,
`{!lang`, `{`, `{:`, `»`, `------`, unclosed ones included), 4k and 16k characters, ms, ours /
Prism. Linear in ours, quadratic in Prism (these are the `growth()` cases in
`test/parity/arturo.test.ts`, which also has `{/{`, `{:` and `{`):

| Unit      | 4k        | 16k       |
| --------- | --------- | --------- |
| `{;}`     | 34 / 31   | 8.1 / 286 |
| `"a;"`    | 6.6 / 9.1 | 4.1 / 64  |
| `` `;` `` | 1.3 / 3.3 | 3.8 / 45  |
| `{/;/}`   | 0.9 / 11  | 5.4 / 98  |
| `{:;:}`   | 0.7 / 5.4 | 2.6 / 101 |
| `{/`      | 0.5 / 5.7 | 2.3 / 50  |
| `"\`      | 1.8 / 6.5 | 6.1 / 91  |
| `{`       | 0.3 / 2.2 | 1.0 / 32  |

Ours stays linear on these up to 1M characters (the last `}`, the next `/}`, `}`, `:}` and the
string bodies are lookups or memoized scans; the walks over rejected starts of every greedy
pattern are memoized too).

**Superlinear in both: a `{…}` multistring and a `"…"` string (or a `{/…/}` regex) whose
matches overlap, on one line.** `{"}` repeated: the string `"}{"` is found first, then the
multistring `{"}` swallows it, the rematch finds the string `"}{"` one unit on, which swallows
the next string token, and so on: Prism's own rematch cascade, which our engine reproduces step
for step (the profile is the engine's `matchGrammar` and the garbage collector, not the
matchers). ms, ours / Prism:

| Unit        | 2k       | 4k          | 8k          | 16k            |
| ----------- | -------- | ----------- | ----------- | -------------- |
| `{"}`       |          | 358 / 2,219 |             | 9,717 / 46,483 |
| `{/"/}`     |          | 118 / 562   |             | 3,487 / 40,717 |
| `{"} `      | 44 / 142 | 195 / 1,042 | 826 / 7,117 |                |
| ``{`"}``    | 42 / 131 | 163 / 1,428 | 803 / 9,159 |                |
| `` `{"}` `` | 29 / 96  | 122 / 732   | 646 / 6,255 |                |
| `{:":}`     | 29 / 119 | 106 / 540   | 719 / 5,331 |                |
| `{:"}:}`    | 22 / 59  | 61 / 331    | 271 / 2,453 |                |
| `{"/}{/`    | 21 / 56  | 175 / 395   | 529 / 2,787 |                |

Ours is 3x to 10x faster than Prism there but grows about 5x per doubling (Prism about 7x).
Fixing it would mean an engine that reaches the cascade's result without replaying it (shared
code), so it is recorded here, like SQL's and JSON's cascades in AGENTS.md. Such a line is
unlikely in real Arturo (a `{` block holding an unbalanced `"` on the same line, repeated).

**Superlinear in both: characters and strings that overlap, on one line, with no `{` at all.**
`` `" `` repeated (a backtick then a double quote; found by the reviewer, not by the growth
search): the `character` pass leaves `` `"` `` tokens with a lone `"` between them; the string
``"`"`` that starts at such a quote ends inside the next character token and swallows it, and
the rematch's character `` `"` `` then overlaps the character token after that, and so on to the
end of the line. Each string re-aligns every token after it, so the cascade runs again from each
of them. The result alternates `character` and `string` (`` `"` ``, ``"`"``, …), as in Prism;
`` "` `` repeated is the same cascade starting with a string. Our engine replays Prism's steps
(the profile is `matchGrammar` and the garbage collector; the matchers are a few percent).
Built package, best of 3, ms, ours / Prism (a loaded machine; the reviewer measured ours at
1,748 ms at 16k and 71,728 ms at 64k, Prism 15,245 ms at 16k):

| Unit     | 1k          | 2k          | 4k        | 8k          | 16k   | 32k    |
| -------- | ----------- | ----------- | --------- | ----------- | ----- | ------ |
| `` `" `` | 17.4 / 45.0 | 36.7 / 87.3 | 147 / 567 | 789 / 5,161 | 3,983 | 19,960 |
| `` "` `` | 5.9 / 11.9  | 26.0 / 63.7 | 108 / 392 | 495 / 2,549 | 1,762 | 9,780  |

Ours grows about 4.5x to 5x per doubling (Prism 6x to 9x) and stays 2.5x to 6x faster than
Prism. It is the same kind of cascade as `{"}` above and needs the same engine change, so it is
recorded, not fixed. A line of alternating backticks and quotes is unlikely in real Arturo.
Linear variants (checked by the reviewer): `` `" `` + space, `` {/` ``, `` ;` ``, ``"`"``,
`{:"`, `{/"`, `{!js`LF`"`, `{{{{`, `{!sh`LF`{!css`LF.

**Quadratic in both: a `{` before a `{!lang` string.** `{/{!sh`LF`echo hi`LF`}` repeated (found by
the final growth search, REVIEW: ours 12.9x, Prism 10.1x; again after the review fixes: ours 12.3x to 13.6x, Prism 9.9x to 10.4x): the `sh-string` runs from its `{!sh` to
the last `}` of the text, the multistring `{/{!sh…}` that starts before it swallows it, and the
rematch finds the next `{!sh` running to the end again, one unit on: each step makes a string
token as long as the rest of the text, in Prism as in ours. ms, ours / Prism: 1.9 / 2.4 (2k),
5.6 / 3.5 (4k), 10.7 / 14.0 (8k), 40.7 / 60.1 (16k). The same search's other REVIEW,
`{!x `LF`}if x > 2 -> print "big"`LF, was noise: 1.5 / 0.9, 1.2 / 1.8, 1.4 / 1.0 and 2.7 / 1.9 ms
at 2k, 4k, 8k and 16k.

A later growth search's REVIEW, `""{:}é` repeated (ours 8.7x), is noise too: built package,
best of 3, ms, ours / Prism: 4.0 / 1.7 (2k), 4.0 / 3.6 (4k), 3.9 / 7.3 (8k), 3.9 / 30.4 (16k),
17.2 / 446 (64k), 53.6 (256k, ours). Linear in ours (the small sizes are a few milliseconds,
where the timer decides the ratio); Prism grows superlinearly from 16k.

## Speed

`check-language` (292 files, 110,109 characters):
`{"coldMs":{"ours":50.9,"prism":45.2},"warmMs":{"ours":12.2,"prism":9.2},"warmRatio":1.32}`

(An earlier run on a busier machine gave cold 146.4 / 70.4 ms and warm 21 / 14.6 ms, 1.44x.)

## For a reviewer

- The rematch cascades above (`{"}` repeated: 9.7 s at 16k characters, Prism 46 s; `` `" ``
  repeated: 1.7 s to 4 s at 16k, Prism 15 s) and the quadratic `{` before `{!lang` (as Prism).
- `{!js` + LF + `"}` repeated is linear but ours is 5x to 10x Prism (the whole text is one
  js-string whose embedded JavaScript is tokenized by our JavaScript engine): under 10 ms at 8k.
- Warm 1.32x Prism on the corpus (cold 1.1x to 2x between runs).
- The corpus is RosettaCode's 827 Arturo solutions (300 taken) and Prism's 16 fixtures: no
  Arturo files on this machine, none listed for `arturo` in `test/corpus/github.json`.
