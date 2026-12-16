# clike

`src/languages/clike.ts`: prism-clike.js as Obsidian loads it. No other component modifies it.
Prism knows it only as `clike`, and it has no hook. It is the base of 33 Prism languages
(`Prism.languages.extend('clike', …)` copies it), so its matchers are exported as
`clikeMatchers` (and `quotedEnd`, the string body scan) for C, C++, Java, C#, Go, Kotlin, Dart, …

## Obsidian's grammar is not prismjs 1.30.0's file

`node_modules/prismjs/components/prism-clike.js` has
`class-name: /(\b(?:class|extends|implements|instanceof|interface|new|trait)\s+|\bcatch\s+\()[\w.\\]+/i`.
Obsidian's bundle has the older pattern
`/(\b(?:class|extends|implements|instanceof|interface|new)\s+)[\w.\\]+/`, which has no `i` flag,
no `trait`, and no `catch (`. We follow the bundle (`scripts/dump-grammar.ts clike 3`, the
oracle). Pieces such as `trait T`, `catch (E`, `Class A` and `NEW A` check this.

## Shared with JavaScript

prism-javascript.js extends clike. JavaScript's `comment[0]`, `comment[1]`, `string` and
`class-name[0]` are clike's patterns: the regexes are the same, and Prism's `class-name[0]` is
even the same object. Those four matchers, and `quotedEnd`, moved from `javascript.ts` to
`clike.ts`. `javascript.ts` now imports them and re-exports `quotedEnd`, because `css.ts` and
`fast/javascript.ts` import it from there. That import is the only change to another language's
file. `class-name`'s inside grammar (`punctuation: [.\\]`) is a separate object in each
language, so each suite tests its own copy. The JavaScript, TypeScript, JSX, TSX and CSS suites
pass.

`classNameAfterKeyword` changed from trying every position with `search` to stepping through
words: only a word start can be `\b` before a keyword. It returns the same matches, and the
clike and JavaScript suites confirm this.

## Prism quirks reproduced

- `function` (`\b\w+(?=\()`): only the whole word right before a `(` can match. `é(` gets no
  token, but `aé(` doesn't make `a` one either. The matcher jumps from `(` to `(` and walks back
  over the word. A word that runs back past `from` has no `\b` at `from`.
- `number`, with `i` (ASCII-only folding without `u`):
  - `0x1g` backtracks to the decimal alternative and gives `0`. `0x1.` is a hex number, because
    `\b` holds before `.`.
  - `1.` and `1.e2` are numbers. `1e`, `1e+` and `1ex` back off to `1`.
  - `.5` needs `\B` before the dot, so `a.5` gives `5` (after `.`), not `.5`. `..5` gives `.5`.
  - `1_000` and `1a` give `1`, because the decimal alternative has no trailing `\b`.
- `string`: a backslash takes `\r\n` as one escape and any other character alone (U+2028 too).
  `\r` and `\n` end a string unclosed, and U+2028/U+2029 don't.
- `comment[1]` (`(^|[^\\:])\/\/.*`): `http://x` has no comment. Because it is greedy, the `:` or
  `\` has to be inside the fragment.
- `class-name`: `\s+` includes U+00A0 and line breaks (`class\n  C`). The name is `[\w.\\]+`,
  so `new é` gets no class name and `new 1` gets `1`.
- `keyword`: `in` is tried before `instanceof`. Under `\b`, `ins` fails and `instanceof` matches
  whole.

## Planted bugs

Each bug was planted alone in a copy of `clike.ts`. The suite (`test/parity/clike.test.ts`) was
run, then the file was restored from the copy:

| Bug                                                                                 | Caught by                               |
| ----------------------------------------------------------------------------------- | --------------------------------------- |
| hex number: no `\b` check after the digits (backtracking to the decimal `0`)        | `number[0]`, random tokens (both kinds) |
| function: a word that continues before `from` counts as starting there (lookbehind) | `function[0]`                           |
| string: `\` before `\r\n` takes only the `\r` (escape rule)                         | `string[0]`, random tokens (both kinds) |
| number: the exponent only takes a lower-case `e` (case folding)                     | `number[0]`, random tokens (both kinds) |
| string: U+2028 ends a string like `\n` (line terminator)                            | `string[0]`, random tokens (both kinds) |
| class-name: a keyword inside a word (`aclass X`) matches (no `\b`)                  | `class-name[0]`                         |
| line comment: `:` allowed before `//` (lookbehind)                                  | `comment[1]`, random tokens             |
| number: `1.` backs off to `1` (`\.\d*` treated as `\.\d+`)                          | `number[0]`, random tokens              |

All of them were caught on the first run, so no pieces had to be added.

A reviewer planted eleven more, and the suite caught each: `\s` after a class keyword without
U+00A0 or U+2028; a line comment ending only at LF; no `\B` check before `.5`; one string memo for
both quote kinds; no backslash in a class name; a backslash allowed before `/*`; an exponent
sign of `+` only; a hex prefix of lower-case `x` only; a lone CR not ending a string; `$` taken
as a word character by `function`; `===` split into `==` and `=`.

## Growth

The growth search (`scripts/growth.ts`, 592 inputs) flagged one quadratic input. Probes by hand,
and a reviewer's search over all pairs and triples of 14 atoms (2,740 units, more than 30
quadratic), found more. They fall into four families, all quadratic in Prism too. Times from 4k
to 16k characters (64k where given), ours then Prism, tokens equal:

| Family                                                    | Unit repeated                  | Ours                     | Prism                    |
| --------------------------------------------------------- | ------------------------------ | ------------------------ | ------------------------ |
| string swallows a block comment ending in the next string | `'/*/'`                        | 17.1x, 383 ms            | 17.0x, 323 ms            |
|                                                           | `'/*/*'`                       | 18.0x, 242 ms            | 16.8x, 231 ms            |
|                                                           | `'//'/*/`                      | 18.1x, 213 ms            | 17.0x, 145 ms            |
|                                                           | `'a\` CR `b''/*/` (search)     | 14.8x–15.4x, 36 ms       | 13.8x–16.1x, 29 ms       |
|                                                           | `'a\rb''/*/` (backslash, `r`)  | 17.7x, 28 ms             | 16.9x, 29 ms             |
|                                                           | `'/*/'"/*/"` (both quotes)     | 17.7x, 382 ms; 6.9 s 64k | 15.9x, 350 ms; 7.0 s 64k |
| line comment swallows a block comment (no quote)          | `*/` LF `//`                   | 17.7x, 413 ms; 7.0 s 64k | 16.0x, 332 ms; 5.7 s 64k |
|                                                           | `//*/` LF, LF `//*/`           | 16.7x, 395–431 ms        | 15.6x, 308–340 ms        |
|                                                           | `*/` CR `//`, CR `//*/`        | 17.6x–18.4x, 393–417 ms  | 14.9x–16.0x, 314–316 ms  |
|                                                           | `*/` U+2028 `//`               | 17.6x, 413 ms            | 14.7x, 313 ms            |
| block comment and string start inside each other          | `*/*'`                         | 16.2x, 200 ms; 3.6 s 64k | 15.8x, 166 ms; 3.3 s 64k |
|                                                           | `'*/*`, `/*'*`, `*'*/`, `*"*/` | 16–18x, 202–232 ms       | 15–17x, 166–194 ms       |
| string swallows a line comment holding a block opener     | `'//*/`, `"//*/`               | 17x, 130–148 ms          | 15–16x, 92–104 ms        |

All of these are Prism's own rematch cascades. A greedy match swallows a token that ends inside
the next unit (a string swallows a block comment that started inside it; a line comment `//*/`
swallows the block comment that starts at its second `/` and ends on the next line). The rest of
the swallowed token is plain text again, the rematch runs the comment patterns over it, and they
find a new token that reaches into the unit after. That one is swallowed in turn, and so on to
the end of the text, once per unit. Each family needs only a block comment and a greedy pattern
that starts before it: the line comment family has no quote at all. The engine follows Prism's
algorithm step by step, so it reproduces the cascades: ours is as quadratic as Prism and runs at
1.0x–1.4x Prism's time. A fix would need a single-pass stage that reproduces the cascades'
result, the same situation as the SQL and JSON cases in AGENTS.md. `CASCADES` in
`test/parity/clike.test.ts` lists a unit of each kind and checks that the tokens match Prism's at
1, 2, 5 and 300 repetitions. It has no timing test.

Prism is quadratic and ours is linear for these (4k to 16k characters, ours, then Prism):

- `'/*'`: 3.3x / 15.1x
- `"//"`: 3.7x / 14.7x
- `'"/*`: 4.1x / 14.9x
- `a//'` LF `'`: 1.2x / 13.4x
- `'\`: 3.4x / 16.0x (145 ms for Prism at 16k)
- `"/*"/*/`: 4.0x / 13.1x
- `/*//*/new\X`: one line, where every `//` inside a block comment is tried as a line comment
  whose `.*` runs to the end of the line. Ours 1.1 / 4.5 / 20 ms at 16k / 64k / 256k, Prism 5.3 /
  78 / 1230 ms.

These all go through `growth("clike", …)`. The comment scans are lookups (`nextBlockClose`,
`nextLineEnd`), and the string body scan is memoized per quote kind. Replacing `nextLineEnd` with
a plain scan fails the `/*//*/new\X` case (15x from 16k to 64k).

`check-language.ts` once reported `/*//*/new\X` as REVIEW (ours 11.3x, Prism 5.6x from 4k to
16k). That was timing noise: our time at 16k is about 1 ms, so a fraction of a millisecond moves
the ratio a lot. By hand it is linear (above), and it is now a `growth()` case, measured from 16k
to 64k.

## Speed

From `scripts/check-language.ts clike`, on 228 corpus files (1.95 M characters):
`{"coldMs":{"ours":106.3,"prism":62.4},"warmMs":{"ours":68,"prism":39.3},"warmRatio":1.73}`.

Most of the time goes to the engine itself (`matchGrammar` and `tokenizeText`, about 28%).
`words` (keyword, boolean) and `oneOf` (punctuation) each take 13–14%. Two changes helped:

- `function` jumps to each `(` and walks back. Before, it scanned every word, and the warm
  ratio was 1.95.
- `class-name` steps through words instead of trying every position.

## For a reviewer

- The corpus is C, C++ (`.cc`, `.cpp`, `.h`), Go, Dart, Java, C# and Kotlin files from
  `/nix/store` and `~/Repos`. None of them is "clike" as such, because nothing is written in
  clike. They exercise every pattern on real code.
- `javascript.ts` changed: the moved matchers, the import, and the `quotedEnd` re-export.
- `classNameAfterKeyword` is now used by both languages, and the way it searches changed (see
  "Shared with JavaScript").
