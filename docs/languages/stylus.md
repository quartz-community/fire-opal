# stylus

`src/languages/stylus.ts`: prism-stylus.js as Obsidian loads it. It requires nothing, no other
component modifies it, and it has no hook. Prism knows it only as `stylus`. The effective grammar
is from `scripts/dump-grammar.ts stylus 3`.

The grammar has ten top-level types: five whole-line patterns (`atrule-declaration`,
`variable-declaration`, `statement`, `property-declaration`, `selector`; `^` with `m`, lookbehind
over the indent), then `func`, `string` (greedy), `comment` (greedy), `interpolation` and
`punctuation`. Most tokens are tokenized again with the values grammar (`inside` in
prism-stylus.js, `stylusInside` here, exported with `stylus` for Pug), merged in as `rest`; that
grammar holds `interpolation` and `func`, whose own insides have it as `rest` again.

Reused from `css.ts`: the matchers `number`, `colorFunction`, `colorFunctionName` and `entity`
(their regexes are the same as css-extras'; the pattern objects are our own, as Prism's are). The
colour names are css-extras' (`css-colors.ts`) without RebeccaPurple, which prism-stylus.js
doesn't have. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `rest` merging: a type the grammar has keeps its place and takes `rest`'s pattern. `statement`'s
  inside is `{ keyword: /^\S+/, rest: inside }`, and `inside` has a `keyword` too, so its
  `^\S+` is never used: the statement's first word is a `keyword` only by the values grammar's
  rule (`(^|\s+)(?:else|for|if|return|unless)(?=\s|$)`), which needs a space or the end after it.
  The suite compares the merged grammars, as Prism tokenizes with them.
- `variable-declaration` (`(^[ \t]*)[\w$-]+\s*.?=[ \t]*(?:\{[^{}]*\}|\S.*|$)`): `\s*` crosses
  lines (`a\n\n= 1` is one declaration). The name and `\s*` are taken whole; `.?` first takes the
  character after the spaces (`a += 1`, `a == b`: the second `=` is the one), and gives it back
  when what follows the `=` fails (`[ \t]*` then a character `\S` rejects that isn't a line end:
  U+00A0, `\v`, …). `\{[^{}]*\}` needs its `}` before any other `{`, across lines; without it,
  `\S.*` takes the `{` and the rest of the line.
- `statement` needs `[ \t]` and one more character on the line after the word (`if` alone or
  `if\n` is no statement).
- `property-declaration` (`((?:^|\{)([ \t]*))(?:[\w-]|\{[^}\r\n]+\})+(?:\s*:\s*|[ \t]+)(?!\s)
[^{\r\n]*(?:;|[^{\r\n,]$(?!(?:\r?\n|\r)(?:\{|\2[ \t])))`): it starts at a line start or after
  any `{` (at the same position, `^` first). The name can't give back usefully; `\s*:\s*` (across
  lines) is tried before `[ \t]+`, so `a :b` is first tried with the value `b`, then with `:b`.
  `[^{\r\n]*` runs to the first `{`, `\r` or `\n` and gives back to the last `;`, or to the last
  character other than `,` before a `$`: before U+2028/U+2029 inside the run (which
  `[^{\r\n]` takes but `$` stops before), or at the run's end unless the next line starts with
  `{` or with the indent (`\2`, character for character) and one more blank.
- `selector`: each line is `(?=\S)` then units: a character other than `{}\r\n:()`, a
  pseudo-class `::?[\w-]+` with an optional `(…)` (no `)` before the line's end: the unit stops
  before the `(`, where no unit starts), or `{…}`. Lines continue after `\r\n`, `\n` or `\r` (not
  U+2028, which a unit takes) with exactly the first line's indent and a non-space. The end is
  `,$`, `\{` or a lookahead for a line break followed by `{` or the indent and a blank. Order of
  tries: the deepest continuation line first, each line's longest form first, then the units
  given back one by one. Giving units back can only complete at a `,` unit before a `$` or at a
  `{…}` unit's `{` (`a{b}` repeated without an end gives the selector `a{`); a longest line ends
  at a line break, `{`, `}`, `(`, `)` or `:` without a name, so `,$` never completes there.
- `func` (`[\w-]+\([^)]*\).*`): its `)` can be lines later, and the token then runs to the end of
  that line. Inside, `function` is `^[^(]+` and the rest is the values grammar, with `func`
  again (see "Stack depth").
- `comment` (`(^|[^\\])(?:\/\*[\s\S]*?\*\/|\/\/.*)`, no `m`): `^` is the text's start only (a
  fragment's start for the values grammar's copy, which isn't greedy); an unclosed `/*` is
  nothing; `\//` and `\/*` are no comment.
- `url` (`\burl\((["']?).*?\1\)`, `i`, greedy): with a quote after `(`, the first quote and `)`
  on the line; else (the quote given back) the first `)` on the line: `url("a)` is a url.
  ASCII case folding only.
- `interpolation` (`\{[^\r\n}:]+\}`) takes `{` inside (`{{a}`), not `:`; its `delimiter`
  (`^\{|\}$`, no `m`) is the text's first `{` and last `}` only.
- `keyword` (values) `(^|\s+)…`: `^` is the start of the token's text; the `\s+` has to start at
  `from` or later. `$` in `(?=\s|$)` is the end of the text (no `m`).
- `unit` (`(\b\d+)(?:%|[a-z]+)`, no `i`): lower case only, no boundary after (`12px3` has `px`);
  unlike css-extras' (`(?![\w-])`).
- `hexcode` (`#[\da-f]{3,6}`, `i`): no boundaries (`#ABCDEF0` gives `#ABCDEF`).
- `operator`: `[-:]=` before `\B-\B`; `is` tries ` a`, ` defined`, ` not`, `nt`, then nothing,
  each with `\b` after (`is ab` is `is`). Case-sensitive (no `i`).
- `color` names: `\b(?:…)\b` with `i`: a whole word that is a name (`Gold` vs `GoldenRod`:
  the alternative that ends at the word's end).

## Planted bugs

Each bug was planted alone in a copy of `stylus.ts` (saved with `cp`, restored from it and
checked with `cmp`), and the suite run:

| Bug                                                                            | Kind         | Caught by                                                                        |
| ------------------------------------------------------------------------------ | ------------ | -------------------------------------------------------------------------------- |
| `variable-declaration`: the `=` at the spaces' end tried before `.?` taking it | backtracking | tokens on random input (3 tests)                                                 |
| values `keyword`: the `\s+` allowed to start before `from` (`k >= from`)       | lookbehind   | every `keyword[0]` matcher test (6 tests)                                        |
| `string`: `\\` + `\r\n` taken as `\\` + `\r` (no `\r\n` alternative)           | escape       | every `string[0]` matcher test and tokens on random input (7 tests)              |
| `property-declaration`: `$` before U+2028 only, not U+2029, inside the run     | line end     | `property-declaration[0]` and tokens with other whitespace and on long input (3) |
| `url`: `url` matched case-sensitively                                          | case folding | every `url[0]` matcher test (9 tests)                                            |
| `string`: one memo for both quotes (`stylus-dq` for `'` too)                   | memo         | tokens on random input (3 tests), after the review (see below)                   |

The shared string memo survived the first suite: its pieces only made short string bodies, so no
scan ran past the memo threshold (64 steps) over a quote of the other kind. A review found it
(`"` + 70 `a` + `'` + 100 `b` + `'`: Prism has the string `'bbb…'`, the plant none); the pieces now
have string bodies over 64 characters with the other quote inside (both kinds), and the plant
fails 3 tests.

Equivalent (kept, but no input separates it): in `selectorLine`'s memo hit, dropping
`if (l >= e) last = l`. A hit with `l >= e` needs an earlier scan, in the same memo, that passed
`e` and then a completing unit (`l >= e`, so `alt > c`). That makes its line, and every line
before it in that `selectorFrom` call, resolve to an end (a shorter line's `,$` or `{` always
completes), so the selector matches at that call's first line, ending at or after `l + 1 > e`.
`selector` is not greedy, so Prism goes on in the fragment after the match, which is a shorter
string with its own memos and can't reach `e`; a later fragment with the same content makes the
same `selectorFrom` calls in the same order and hits the `stylus-selector` memo first, before any
`selectorLine` scan. The guard stays: it is what a hit means, and it costs nothing. The review's
3,000 long fuzz inputs (with doubled texts) and hand-built repeated fragments did not separate it.

## Growth

Fixed (ours linear; `growth()` cases in `test/parity/stylus.test.ts`). Ours / Prism, ms, one
process, warm, at 16k and 64k characters:

| Unit (repeated) | What was quadratic                                                               | Ours        | Prism       |
| --------------- | -------------------------------------------------------------------------------- | ----------- | ----------- |
| `{`             | a declaration after every `{`, each unclosed `{…}` scanned to the line's end     | 6.2 / 11.4  | 363 / 5,769 |
| `a{{a}`         | a declaration after every `{`, its name of `{…}` units scanned to the line's end | 20.4 / 74.2 | 51 / 753    |
| `in{a}`         | the same (Prism is linear on this one; ours was 8.6x before)                     | 6.5 / 30.3  | 6.1 / 29.5  |
| U+2028 `a b,`   | a declaration's value at every line start, each scanned back over the whole line | 6.6 / 25.7  | 79 / 1,254  |
| `a` U+2028      | a selector line at every line start, each scanned to the end                     | 8.0 / 35.7  | 203 / 3,446 |

The fixes: `{…}`, `(…)` and line ends by lookup (`nextOccurrence`), the declaration name memoized
(`stylus-declaration-name`), the value's last stop memoized on the text the fragment is part of
(`located`, `stylus-declaration-stop`), and the selector line's end and last completing unit
memoized by unit start (`stylus-selector-end`/`-last`). The selector's continuation lines are
memoized by line too (`stylus-selector`): a run of same-indent lines with no end is otherwise
quadratic in Prism (`a\n` repeated: Prism 25 / 389 ms at 4k / 16k, ours 3.1 / 4.3).

Probed by hand (string, comment and url openers of each kind mixed, unclosed constructs followed
by others, at 4k, 16k and 64k): `"/*`, `/*'`, `'/*`, `"\`+LF, `url('"//`, `url("/*`, `"url(`,
`'//"`, `/*"'`, `\"`, `"\"`, `a = {/*`, `"{`, `f("/*`, `"x\n/*`, `url(a//`, `//url("`,
U+2028 `"`, `/*` U+2028 `'` and others: all linear in ours (64k: 2 to 41 ms); Prism is
quadratic on most of them (up to 3.8 s at 64k).

REVIEW (the growth search, `check-language`): four inputs, all nested calls on one line (below):

| Unit                   | Ours 4k / 8k / 16k / 32k | Prism 4k / 8k / 16k / 32k |
| ---------------------- | ------------------------ | ------------------------- |
| `URL(x) - or`          | 12 / 26 / 98 / 324       | 4.1 / 9.1 / 30 / 112      |
| `URL(x))a ?= b`        | 5.1 / 21.5 / 71 / 243    | 2.0 / 6.9 / 24 / 94       |
| `AliceBlueURL(x)`      | 4.3 / 15.6 / 60 / 210    | 1.6 / 5.9 / 22 / 85       |
| `url(a.png)\123456789` | 4.2 / 10.4 / 42 / 110    | 3.4 / 5.5 / 18 / 62       |

Both are quadratic: each level's text is the rest of the line, and every level runs the values
grammar over it. Ours is about 3x Prism's time there (the text index is made per level: hashing
each level's text is most of it; making that linear needs the engine to share indexes between a
token's text and its inside, a core change).

## Stack depth

A call runs to the end of its line and its inside has `func` again, so `f(x)f(x)…` on one line
nests one `func` per call. Prism recurses per level and overflows its stack between 3,000 and
4,000 levels of `f(x)` (here: 1,000 levels 14 ms, 3,000 39 ms, 4,000 overflow). Ours tokenizes
insides from a work list (`core/tokenize.ts`): 3,000 levels 31 ms, 20,000 levels 158 ms, no
overflow. `stylus: deeply nested calls` in `test/parity/stylus.test.ts` checks Prism's tokens at
500 levels (`f(x)`, `a()`, `{a}f(x) `) and no overflow at 5,000. The fuzz pieces with a call end
with a line break, so the growth search doesn't repeat a lone call on one line (Prism overflowing
on such a unit made `scripts/growth.ts` crash, which `check-language` reports as a growth FAIL);
pairs of pieces can still build nests, which are the four REVIEW inputs above.
After the review (machine load average 25), `check-language` listed `$a-xurl(a.png)` and
`trueishurl(a.png)` (ours 13.8x / 14.4x, Prism 6.8x / 5.0x): nested calls on one line again
(`url(a.png)` is a call whose line holds the next one). A run before it, under the same load,
listed twelve units at 6 ms with Prism under 1 ms, none of them in the next run: timer noise.

Two changes made nesting cheaper: `url` looks up `l(`/`L(` instead of every `(` (418 → 129 ms at
4,000 levels), and `func`'s `.*` finds the line end by a native lookup per terminator instead of
`nextLineEnd`, which lists every level's line ends in JavaScript (`URL(x) - or` at 16k: 463 →
117 ms).

## Speed

From `scripts/check-language.ts stylus`, on 164 corpus files (334k characters):
`{"language":"stylus","files":164,"chars":334340,"coldMs":{"ours":126.7,"prism":67.6},"warmMs":{"ours":57.9,"prism":40.9},"warmRatio":1.42}`.
Earlier runs gave 1.35 and 1.38; after the review, 1.35 (load average 25).

## Corpus

No `.styl` files on this machine (`/nix/store`, `/usr/share`, `~`), and RosettaCode has no Stylus
solutions: the corpus is the 150 GitHub files from `test/corpus/github.json` and Prism's 14
fixtures (164 files). `test/corpus/stylus.txt` lists no paths, only a comment saying so.

## For a reviewer

- The selector's backtracking (`selectorFrom`): the reasoning that only the longest form of a
  line can continue to the next line, and that a shorter form completes only at a `,` before a
  `$` or a `{…}` unit's `{`, is in the comments; the suite agrees on 10,000 random inputs, the
  long inputs and the corpus.
- `stylusInside`'s patterns are tested once per grammar they are merged into (the suite walks
  each merged inside), so the matcher tests list them several times.
