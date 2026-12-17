# xeora

`src/languages/xeora.ts`: prism-xeora.js (alias `xeoracube`) as Obsidian loads it. Xeora is
`Prism.languages.extend('markup', { … })`, made after css and javascript had added `style`,
`script` and the `style`/`on…` attributes to markup. The effective grammar
(`scripts/dump-grammar.ts xeora 3`) is markup's `comment`, `prolog`, `doctype`, `style`,
`script`, `cdata`, `tag` (greedy) and `entity`, then Xeora's own types, none of them greedy and
none with flags or lookbehinds: `constant`, `variable`, `function-inline`, `function-block`,
`directive-inline`, `directive-block-open`, `directive-block-separator`,
`directive-block-close` (the last four alias `function`). No hooks; no other component changes
it.

What is reused and what isn't:

- `comment`, `prolog`, `style`, `script`, `cdata`, `tag`, `entity`: markup's patterns (the deep
  copy is alike; the suite checks it: `inside, Prism has markup's …`).
- `doctype`: markup's matcher, but its internal subset is xeora (the copy refers to the copy):
  `doctypeInside(xeora)`, as in wiki.ts.
- `function-block`'s inside gets `function-inline`'s `variable` pattern (the same object:
  `insertBefore('inside', 'punctuation', …, function-block)`), so ours shares one pattern too.
- Nothing of markup's is mutated.

## Prism quirks reproduced

- `variable` (`\$@?(?:#+|[-+*~=^])?[\w.]+\$`): no choice is ever given back (`@`, `#` and the
  operators are no `[\w.]`). `$.$` and `$a.b.c$` are variables; `$@@a$` and `$-+a$` aren't.
- `function-inline` / `function-block` (one long regex each, the same arguments part): the
  value's body `(?:[^$=]|=+[^=])*=*` lets an `=` run take the character after it, `$` included,
  so the body runs to the first `$` that is not right after an `=` (or one right at its start).
  Backtracking then gives back whole steps:
  - inline (`…\$`): the match ends at that `$`; without one, at the **last** `$` of the text
    (fragment), each earlier `$` being after an `=` (`$F:a?b,c=$x=$y=$` ends at the last `$`,
    across lines: `[^$=]` takes line breaks).
  - block (`…\}:XF\$`): only if that first `$` is the end of `}:XF$` that starts within the
    body. `$XF:{a?b,=}:XF$` is no match (`=\S` takes the `}`), nor is one whose arguments
    contain a `$` not after an `=`.
- The arguments: groups of `@` items ending in `|` (`(?:(?:@[-#]*\w+\.[\w+.]\.*)*\|)*`) are taken
  as long as there are any (giving one back leaves `@` or `|`, where only the items alternative
  could start, and its items would end at that `|` again). Then a value (`[\w+]`,
  `[-#*.~^]+[\w+]`, `=\S`), or items with an optional value whose marks may not start with `.`,
  or nothing.
- `=\S`: `\S` excludes every JavaScript `\s` (U+00A0, U+2028, U+3000, `\v`, …).
- `directive-inline` / `directive-block-open`: `$C#1+[parent.x]:name$`; the block open tries
  `$name:{` first, then the directive form, whose `![A-Z]+` flags are upper case only (no `i`).
  `$C:a:{!` is an open without flags. The inside `attribute` (`![A-Z]+$`, no `m`) needs the
  flags to end the token, and its `!` at or after where the search starts.
- `punctuation` in directives (`\$(?:\w:|C(?:\[|#\d))?|[:{[\]]`): `$C:` (via `\w:`) before
  `$C[` and `$C#1`, else a lone `$`; `#\d` inside is `tag`.

## Planted bugs (recipe step 5)

Each was planted alone in the module (from a saved copy, restored with `cp`) and the suite run
(`test/parity/xeora.test.ts`); all were caught:

| Bug                                                                        | Caught by                                                         |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| backtracking: inline body without a free `$` doesn't fall back to the last | `function-inline[0]`, random input (4 kinds)                      |
| backtracking: items without a value don't try the close                    | `function-inline[0]`, `function-block[0]`, random input (4 kinds) |
| backtracking: the `…\|` groups not taken (loop stops at once)              | `function-inline[0]`, `function-block[0]`, random input (4 kinds) |
| edge: a `$` at the body's start after an `=` not counted as the first `$`  | `function-inline[0]`, random input (3 kinds)                      |
| edge: `attribute`'s `!` may lie before `from`                              | `directive-block-open[0] > attribute[0]`                          |
| escape: `=` doesn't take the `$` after it                                  | `function-inline[0]`, `function-block[0]`, random input (4 kinds) |
| whitespace: `=\S` rejects only U+0020                                      | `function-inline[0]`, `function-block[0]`, random input (4 kinds) |
| case folding: `[A-Z]` in the flags takes lower case                        | `directive-block-open[0]` (and its `attribute[0]`), random input  |

A reviewer's later plants:

| Bug                                                              | Caught by                                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `lastDollar` searches one character past the fragment's end      | caught                                                                                       |
| `directiveHeadEnd` drops the optional `+` after `#\d+`           | caught                                                                                       |
| an item's `[\w+.]` doesn't accept `+`                            | caught                                                                                       |
| `function-inline`'s punctuation `\$\w:` takes only ASCII letters | `function-inline[0] > punctuation[0]`, random input (4 kinds)                                |
| `directive-block-open`'s `\$\w+:\{` also takes `-` and `.`       | caught                                                                                       |
| directives' punctuation `\$\w:` takes only ASCII letters         | `directive-inline[0]` and `directive-block-open[0] > punctuation[0]`, random input (4 kinds) |

The first `\$\w:` plant survived and the second was caught only by long random input: no piece
put `$`, a digit or `_` and `:` together (in a call's body that takes an `=` before them:
`$F:a?b,c=$1:x$` has punctuation `$1:`). Pieces `=$1:`, `=$_:`, `$F:a?b,c=$1:x$`, `$9:a$`,
`$_:a$` and others were added, after which both are caught by the matcher tests.

The whitespace bug first survived: the pieces had no `=` followed by other whitespace. Pieces
`,= `, `,= `, `,=\t`, `,=\v`, `$F:a?b,= x$` and `$XF:{a?b,=　}:XF$` were added,
after which it is caught.

## Growth

The growth search (`scripts/growth.ts`, in check-language) finds no input above 8x. Probed by
hand (unclosed calls, `|` groups, `@` items, unclosed comments and tags mixed with calls and
directives, at 4k, 16k and 64k characters), three are quadratic in Prism and linear here
(`test/parity/xeora.test.ts`):

| Repeated unit  | 4k: Prism / ours | 16k: Prism / ours | 64k: Prism / ours |
| -------------- | ---------------- | ----------------- | ----------------- |
| `=$XF:{a?b,c`  | 3.9 / 5.3 ms     | 48.5 / 12.5 ms    | 759 / 44 ms       |
| `=$XF:{a?b,=x` | 4.6 / 3.4 ms     | 65.3 / 13.7 ms    | 947 / 48 ms       |
| `$C:a:{<p `    | 9.6 / 3.3 ms     | 116 / 14.2 ms     | 2293 / 60 ms      |

The first two: every `$` follows an `=`, so each block call's arguments run to the end of the
text and fail; the first free `$` is memoized on the whole text (`located`), since
`function-block` isn't greedy and each match leaves a new fragment. The last is markup's tag
attributes without a `>` (markup's memoized `attributes` scan). The inline form of the first
(`=$F:a?b,c`) is linear in Prism too: its first call matches up to the last `$`.

A reviewer found twelve more that are quadratic in Prism, mostly cascades of markup's greedy
types (`comment`, `prolog`, `cdata`, `style`, `script`, the doctype's subset) and unclosed tags or
attribute values inside Xeora. Each is linear here and in `test/parity/xeora.test.ts` (best of
three, one run):

| Repeated unit       | 4k: Prism / ours | 16k: Prism / ours | 64k: Prism / ours |
| ------------------- | ---------------- | ----------------- | ----------------- |
| `<?$`               | 2.6 / 4.4 ms     | 21.5 / 2.1 ms     | 353 / 8.9 ms      |
| `<!--<?`            | 0.4 / 0.2 ms     | 5.1 / 0.8 ms      | 89.6 / 3.2 ms     |
| `<?<!--`            | 0.3 / 0.2 ms     | 5.3 / 0.8 ms      | 80.6 / 3.4 ms     |
| `<?<![CDATA[`       | 0.4 / 0.4 ms     | 6.8 / 0.5 ms      | 102 / 4.9 ms      |
| `<style>$F:`        | 8.5 / 4.1 ms     | 41.5 / 5.8 ms     | 596 / 22.5 ms     |
| `<script>$F:`       | 2.4 / 1.1 ms     | 41.9 / 8.1 ms     | 619 / 23.5 ms     |
| `<!DOCTYPE x [<!--` | 3.7 / 2.9 ms     | 71.3 / 11.4 ms    | 976 / 38.1 ms     |
| `<!DOCTYPE x [<?`   | 4.8 / 2.6 ms     | 99.9 / 11.2 ms    | 1503 / 58.8 ms    |
| `<p a="`            | 6.7 / 8.7 ms     | 94.0 / 21.6 ms    | 1176 / 75.2 ms    |
| `<p a='$F:a?b,c`    | 2.3 / 4.5 ms     | 30.9 / 13.8 ms    | 488 / 56.7 ms     |
| `<p $XF:{a?b,c`     | 3.1 / 4.5 ms     | 52.7 / 18.1 ms    | 932 / 69.7 ms     |
| `$XF:{a?b,@a.b=`    | 1.4 / 2.4 ms     | 20.3 / 7.7 ms     | 361 / 31.3 ms     |

check-language's growth search later reported `$C#1[Parent]:Ctl$<!DOCTYPE x [` (ours 9.2x at
7 ms, Prism 11.8x): Prism is quadratic (2.2 / 24.8 / 408 ms at 4k / 16k / 64k), ours linear
(8.3 / 17.4 / 39.1 ms; 3.8x, 4.5x and 4.0x from 16k to 1M characters). The 9.2x came from timing
noise at 7 ms. The case is in the test file too.

On a busy machine the search flags other inputs at 5 to 7 ms (a run flagged twelve, such as
`$XF:{Lib?Cls.Fn,a}:XF$$`, `==$F:a?b,c==$d=$#` and `$^a$.&amp;`, between 8.0x and 10.9x). Taken
to 1M characters, each of them grows 2.5x to 5.3x per 4x: they are noise, not growth.

## Speed

From check-language (68 files, 1.55M characters: 8 Prism fixtures, one GitHub file and 59 HTML
pages from /nix/store):

```
{"language":"xeora","files":68,"chars":1551887,"coldMs":{"ours":396.4,"prism":253.2},"warmMs":{"ours":211.9,"prism":153.9},"warmRatio":1.38}
```

An earlier run gave a warm ratio of 1.1 (185.6 / 169.2 ms): the machine was busy, so the ratio
varies between runs. Most of the time is markup's (the corpus is mostly HTML).

## For a reviewer

- Real Xeora code is thin: the GitHub file listed in `test/corpus/github.json` is a copy of
  prism-xeora.js itself (JavaScript, not Xeora templates), RosettaCode has no Xeora, and this
  machine has no `.xchtml` files. The corpus is Prism's 8 fixtures plus 59 real HTML pages that
  contain `$` (Xeora templates are HTML with `$…$` directives): they test markup inside Xeora
  and `$` handling in real text, not real Xeora directives. The directives are covered by the
  fuzz pieces and the matcher-against-regex tests.
- `function-inline` / `function-block` are the one place with real reasoning about
  backtracking; the comments on `bodyEnd` and `argumentsEnd` give the argument.
