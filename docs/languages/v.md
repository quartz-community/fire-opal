# v

`src/languages/v.ts`: prism-v.js as Obsidian loads it. It extends clike, inserts `char` before
`string`, `attribute` and `generic` before `operator`, and `generic-function` before
`function`. No other component modifies it, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts v 3`) is prismjs 1.30.0's file. Prism knows it only as `v`.

## Reused from clike

`comment[0]`, `comment[1]`, `boolean[0]`, `function[0]` and `punctuation[0]` are clike's patterns
(`extend` copies the regexes), so `v.ts` uses `clikeMatchers` for them. V's string body is
clike's exactly (`\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n]`), so the `string` matcher uses clike's
exported `quotedEnd` (memoized as `string-dq` / `string-sq`) and adds the `r?` prefix. No other
file changed apart from `registry.ts` (generated).

Inside grammars: `generic`'s inside (`punctuation`, `class-name`) is one object in Prism, shared
by `generic-function`'s inner `generic` (`inside: Prism.languages.v.generic.inside`); `v.ts`
shares it the same way (`genericInside`). An interpolation's `interpolation-expression` is V
itself (`expression.inside = v`, as dart does).

## Prism quirks reproduced

- `string` is `r?(["'])…\1` with no `\b` before the `r`: `bar"x"` gives the string `r"x"` (the
  `r` of `bar`). A quote that doesn't close fails at the `r` before it too, and the `r` only
  counts at `from` or later.
- `interpolation` (`((?:^|[^\\])(?:\\{2})*)\$…`, not greedy): `^` is the fragment's start, so
  after `"$a` the rest `$b"` starts a new fragment and `$b` matches via `^`. An odd run of
  backslashes before `$` escapes it; an even one doesn't (`'\\$a'` interpolates). `$$a` gives
  `$a` (the first `$` is the lookbehind character).
- The interpolation's tail `\w+(?:\.\w+(?:\([^\(\)]*\))?|\[[^\[\]]+\])*` has nothing after it,
  so no quantifier gives back: `$a.b(x` stops at `$a.b` (the call is optional), `$a[]` at `$a`,
  `$a.` at `$a`, and `${a{b}` is no interpolation (`[^{}]`). The bracket and paren bodies take line
  breaks.
- Inside an interpolation: `$name…` is one `interpolation-variable` (alias `variable`) for the
  whole token (`^\$\w[\s\S]*$`, so `$a.b(x)` too); `${…}` is `${` and `}` punctuation (`^\$\{`
  at the fragment start, `\}$` at the end) with V in between.
- `char` (`` `(?:\\`|\\?[^`]{1,2})` ``, alias `rune`, not greedy): `` `\`` ``(3 characters) is a
char (the backslash is a `[^`]`);`` `\ab` `takes the backslash and two characters;` `abc` `` is none, and the search moves on to the next backtick. `[^`]` takes line breaks.
- `class-name` (`(\b(?:enum|interface|struct|type)\s+)(?:C\.)?\w+`): no `\b` after the keyword,
  but `\s+` needs a space (`typeof` gives nothing). `struct C.` gives `C`; `struct C.Foo` gives
  `C.Foo`.
- `keyword`: the list is tried in the regex's order with `\b` after each, so `as` failing leaves
  `asm`, `assert`; `go(?:to)?` tries `goto` first. `$if`, `$else`, `$for`, `#flag`, `#include`
  need no `\b` before (`a$if` gives `$if`).
- `number` (`i` flag, ASCII-only folding): the prefixed forms take only word characters, so a word
  character after fails them (`0x1g`, `0b12`, `0o8`, `1_`); a decimal's fraction is dropped when
  a word character follows it (`1.5x` gives `1`).
- `attribute` (`(^[\t ]*)\[…\]`, `m` flag, alias `annotation`): only tabs and spaces between a
  line start (LF, CR, U+2028, U+2029, or the fragment's start) and the `[`.
- `generic` needs `)` or `{` after optional space; `generic-function` a `(` right after the `>`.
- `operator`: `~`, `?`, `..` and `...` are operators (unlike Go, `..` is one); `:` alone is
  punctuation.

## Planted bugs

Each bug was planted alone in a copy of `v.ts`, the suite (`test/parity/v.test.ts`) run, and the
file restored from the copy (`cp`):

| Bug                                                                     | Caught by                                                |
| ----------------------------------------------------------------------- | -------------------------------------------------------- |
| number: no fallback dropping the fraction (`1.5x`; backtracking)        | `number[0]`, random tokens (all three kinds), real files |
| interpolation: the lookbehind may start before `from` (lookbehind edge) | `interpolation[0]`                                       |
| char: no escaped-backtick alternative (escape rule)                     | `char[0]`, random tokens (all three kinds), real files   |
| number: only lower-case `0x`/`0b`/`0o` (case folding)                   | `number[0]`, random tokens (all three kinds)             |
| attribute: a line starts only after LF (line terminators)               | `attribute[0]`, random tokens (all three kinds)          |
| string: the `r` prefix may lie before `from`                            | `string[0]`                                              |
| interpolation: three backslashes before `$` count as even (escape rule) | `interpolation[0]`, random tokens (all three kinds)      |
| interpolation: an empty call `()` is not taken                          | `interpolation[0]`, random tokens (all three kinds)      |

All were caught on the first run, so no pieces had to be added.

## Growth

`check-language.ts` flagged none of 710 inputs. Probes by hand (units mixing openers of different
greedy kinds, and long single strings full of interpolation openers, 4k to 16k characters, tokens
equal at 7 and 300 repetitions):

Prism is quadratic and ours is linear for these (ours, then Prism); they are `growth("v", …)`
cases:

| Unit repeated | Ours       | Prism        |
| ------------- | ---------- | ------------ |
| `"/*`         | 2.0x, 4 ms | 12.6x, 49 ms |
| `"/*"`        | 3.5x, 3 ms | 15.7x, 65 ms |
| `r"/*`        | 2.3x, 3 ms | 16.7x, 32 ms |
| `"//"` LF     | 3.9x, 4 ms | 12.7x, 26 ms |
| `'//'` LF     | 2.7x, 7 ms | 8.3x, 36 ms  |
| `` "` ``      | 4.4x, 11ms | 13.5x, 37 ms |
| `` `" ``      | 3.8x, 15ms | 13.2x, 38 ms |

Quadratic in both (clike's families, recorded in `docs/languages/clike.md`): a block comment
that ends inside the next unit's string or comment, swallowed by a greedy match, and the rematch
finds the next one, once per unit:

| Unit repeated | Ours          | Prism         |
| ------------- | ------------- | ------------- |
| `'/*/'`       | 17.9x, 677 ms | 17.7x, 521 ms |
| `"/*/"`       | 18.6x, 711 ms | 16.7x, 513 ms |
| `*/*"`        | 15.8x, 384 ms | 18.4x, 275 ms |
| `"//*/` LF    | 17.1x, 451 ms | 13.9x, 360 ms |

The engine follows Prism's algorithm step for step there, about 1.3x Prism's time (as clike's
records show for the same units). `CASCADES` in `test/parity/v.test.ts` checks the tokens at 1,
2, 5 and 300 repetitions, with no timing test.

Linear in both: long strings of `$a.b(`, `${a$`, `$a[x`, `\\$a`, `$$`, `${"` (the paren, bracket
and brace scans of one interpolation stop at the next opener of their kind, so they don't
overlap), `\n[`, `<a>`, `a <a>(`, `struct `, `$if$`, backticks. Ours has a higher constant on a
256k-character string of `$` (38 ms against Prism's 2 ms): most of it is clike's memoized string
body recording each position of a long string.

## Speed

From `scripts/check-language.ts v`, on 211 corpus files (1.01 M characters):
`{"coldMs":{"ours":100.7,"prism":64.4},"warmMs":{"ours":60.8,"prism":48.4},"warmRatio":1.26}`.

## For a reviewer

- The corpus is RosettaCode's 64 V solutions, 138 files from GitHub (`test/corpus/github.json`)
  and Prism's 9 fixtures. No V files exist on this machine (the `.v` files in `/nix/store` and
  `~` are Verilog and Coq), so `test/corpus/v.txt` lists none.
- The interpolation's lookbehind (`^` at the fragment's start, the backslash parity) is the least
  obvious part; the planted bugs for it were caught by the matcher test.
