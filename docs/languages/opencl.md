# opencl

`src/languages/opencl.ts`: prism-opencl.js as Obsidian loads it. Prism knows it as `opencl` only,
and it has no hook. It is `Prism.languages.extend('c', …)` with `keyword` and `number` replaced,
`boolean` and `constant-opencl-kernel` added at the end, then `builtin-type` inserted before
`class-name`. C's matchers are reused (`cMatchers` from c.ts); `builtin-type`, `keyword`,
`number`, `boolean` and `constant-opencl-kernel` are new. No shared file changed.

## Obsidian's grammar is not prism-opencl.js alone

`scripts/dump-grammar.ts opencl 3`:

- The copy of C is taken after prism-cilkc.js inserted `parallel-keyword` into C (`cilk_for` is
  a keyword in OpenCL too) and **before** prism-opencl.js inserts its host API into C: OpenCL
  itself has no `type-opencl-host`, `boolean-opencl-host`, `constant-opencl-host` or
  `function-opencl-host` (`cl_int`, `CL_TRUE`, `CL_SUCCESS` are plain words, `clFinish(` a
  function; `CL_TRUE` is no boolean, but `CL_RGBA` and `CL_FLOAT` are kernel constants).
- prism-opencl.js's `insertBefore('c', 'keyword', …)` and `insertBefore('cpp', 'keyword', …)`
  are what give C and C++ their host API. Their dumps (`dump-grammar.ts c 1`, `cpp 1`) have it,
  and so do c.ts and cpp.ts already (their suites are green): nothing to change there.
- `class-name`, `constant`, `function`, `operator`, `punctuation`, comments, chars, strings and
  macros are C's.
- `extend` clones C deeply, keeping its cycles: the clone's macro has its `expression`
  tokenized as the clone, i.e. **OpenCL** (`#define T float4` has a `float4` keyword,
  `#define N CL_RGBA` a constant). Our grammar builds its own macro pattern (as glsl.ts and
  hlsl.ts do) with `expression.inside = opencl`; the macro's other inner patterns are C's
  matchers.

## Prism quirks reproduced

- `builtin-type`, `keyword` and `constant-opencl-kernel` (`\b(?:…)\b`, no flags): every
  alternative is made of word characters, so a match is always a whole word, and each regex
  matches exactly the words its alternation spells out (33, 178 and 170). The lists are data:
  `src/languages/opencl-words.ts`, generated from the oracle's regexes by
  `scripts/opencl-words.ts` (`--check` verifies it); the test file checks every word and every
  one-character edit of it (insert, delete, replace) against the regex, and each word alone and
  in context against Prism's tokens.
  - `CL_(?:…|A?R?G?B?[Ax]?|…)` matches `CL_` alone, `CL_x`, `CL_Rx`, `CL_ARGBA`, `CL_RGx`: all
    kernel constants (aliased `constant`), as are `CL_FLOAT`, `CL_BGRA`. `cl_A` is none
    (case-sensitive).
  - `(?:double|float)(?:16(?:x…)?|1x…|2(?:x…)?|3|4(?:x…)?|8(?:x…)?)?`: `float2x4`, `float1x16`
    are keywords, `float1`, `float5`, `float3x3` aren't (`3` takes no `x` suffix).
  - `__kernel` and `kernel`, but not `_kernel` or `___kernel`; `asm`, `_Bool` and C's other
    keywords that OpenCL's list lacks get no token.
  - `builtin-type` comes before C's `class-name`, so `size_t`, `image2d_t` are `builtin-type`
    (alias `keyword`) and `my_t` is a class name; even `struct size_t` gives `size_t` as `builtin-type` (it runs
    before `class-name`, whose `struct ` lookbehind then finds nothing after it).
- `number`: C's regex with `[fuhl]{0,4}` instead of `[ful]{0,4}` (`i` flag, ASCII folding):
  `1.5h`, `2.5H`, `0x1p3h`, `1fulh` (four suffix letters at most: `1hhhhh` is `1hhhh`). No `\b`
  after: `1fulhx` is `1fulh`, `0xg` is `0`, `12ab` is `12`, `1e+` is `1`.
- `boolean` comes after `punctuation` (it was added at the end by `extend`); `true(` is still a
  `function` (`function` comes first), as Prism has it.

## Planted bugs (recipe step 5)

Each planted alone (the file copied first, restored from the copy with `cp`), the suite run:

| Planted bug                                                                               | Caught by                                                    |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| backtracking/bound: `[fuhl]{0,5}` (one suffix letter too many)                            | `number[0]`, random, other whitespace, long (x2)             |
| case folding: an upper-case `H` suffix not taken (`2.5H`)                                 | `number[0]`, random, other whitespace, long (x2), real files |
| lookbehind edge: a word reaching `from` from before counts as a word start (`\b` ignored) | `builtin-type[0]`, `keyword[0]`, `constant-opencl-kernel[0]` |
| backtracking: `e[+-]?` kept when no digit follows (`1e+` as `1e+` instead of `1`)         | `number[0]`, random, other whitespace, long (x2)             |
| hex rule: `0x.` taken as hex without a hex digit after the `.`                            | `number[0]`, random, other whitespace, long (x2)             |

The lookbehind plant is caught only by the matcher-vs-regex test, as in GLSL: Prism runs these
patterns on whole fragments, and no earlier token ends in a word character followed by one, so
the tokens can't show it. The line-terminator and escape rules (macros, chars, comments) are
C's matchers, planted and caught in C's and GLSL's suites.

## Growth

`scripts/check-language.ts opencl` (growth search) flagged 12 inputs, every one at under 10 ms
for 16k characters (`"{"`, `bool ok = true && !false;`, `unsigned_kernel<<`, `image3d_t-=#define
N CL_RGBA\n`, `struct S {`, `#define F (x)`, …): timer noise at that size. Measured again at
4k / 16k / 64k / 256k characters (best of five, dist build):

| Unit                           | Ours                      | Prism                     |
| ------------------------------ | ------------------------- | ------------------------- |
| `bool ok = true && !false;`    | 1.2 / 1.7 / 7.9 / 40 ms   | 1.3 / 1.3 / 5.5 / 25 ms   |
| `unsigned_kernel<<`            | 0.2 / 1.0 / 4.3 / 17.6 ms | 0.1 / 0.6 / 2.4 / 10.4 ms |
| `image3d_t-=#define N CL_RGBA` | 0.4 / 1.4 / 4.8 / 12.3 ms | 0.2 / 0.7 / 1.8 / 7.5 ms  |
| `{`                            | 0.4 / 1.4 / 6.6 / 72 ms   | 0.3 / 1.4 / 11.5 / 67 ms  |

Linear (`{` at 256k: one token per character, allocation-bound in both).

A second run of the growth search (1,173 inputs) flagged three others: `"it's"` (ours 17.5x,
322 ms; Prism 55.5x, 3,888 ms: the first cascade in the table below), and two C pieces repeated
on one line, `#include <stdio.h># ` (ours 13.5x, 46 ms; Prism 9.0x, 51 ms; at 4k / 16k, best of
five: ours 3.9 / 37 ms, Prism 2.7 / 35 ms) and `        #pragma omp parallel for` (ours 10.1x,
35 ms; Prism throws). Both are C's nested macros (docs/languages/c.md, "Stack depth"): a macro's
expression is OpenCL again, and the `#` in it starts another macro, one level per unit, each
level tokenizing the rest of the line. Quadratic by the nesting itself, as in Prism; beyond
Prism's stack limit Prism throws and ours highlights (`OpenCL: deeply nested macros` checks
Prism's tokens at 500 levels and no overflow at 5,000).

Probed by hand for rematch cascades (4k → 16k characters, best of three, dist build): C's
families with OpenCL's words and `h` numbers mixed in, and openers of different greedy types
after each other:

| Unit                    | Ours                        | Prism                       |
| ----------------------- | --------------------------- | --------------------------- |
| `"it's"`                | 25 / 323 ms, 12.9x          | 69 / 3,282 ms, 47.9x        |
| `'"`                    | 68 / 896 ms, 13.2x          | 224 / 11,756 ms, 52.4x      |
| `"'`                    | 56 / 1,171 ms, 21.1x        | 334 / 12,049 ms, 36.1x      |
| `*/*"`                  | 15.7 / 304 ms, 19.4x        | 15.7 / 244 ms, 15.5x        |
| `"*/*`                  | 16.5 / 277 ms, 16.7x        | 15.5 / 268 ms, 17.3x        |
| `'/*/'`                 | 33 / 652 ms, 19.8x          | 34 / 727 ms, 21.4x          |
| `#a'"'`                 | 53 / 589 ms, 11.1x          | 41 / 726 ms, 17.8x          |
| `__kernel'"`            | 2.3 / 39 ms, 16.7x          | 12.5 / 421 ms, 33.7x        |
| `"CL_RGBA'`             | 2.8 / 50 ms, 17.6x          | 10 / 416 ms, 41.5x          |
| `1.5h"'`                | 6.3 / 101 ms, 16x           | 23 / 1,047 ms, 46x          |
| `"\` + line break + `'` | 16.4 / 283 ms, 17.2x        | 53 / 2,412 ms, 45.2x        |
| `#define T float4 "'`   | 206 / 4,316 ms (64k → 256k) | 193 / 4,426 ms (64k → 256k) |

These are Prism's own rematch cascades (C's, docs/languages/c.md): a greedy match swallows a
token that starts inside it, the rematch finds the next one from the rest, once per unit. The
engine follows Prism step by step, so they stay quadratic, as in Prism (which is as quadratic or
worse, and slower). They are in the test file's `CASCADES` (tokens compared, no timing).
Linear in both: `"/*`, `'//`, `/*"`, `\n#a"/*"*/`, `//"\n"`, `enum __attribute__((`,
`struct __attribute__(("`, `\n#if /*\n'` (these and OpenCL's own words, numbers and macros are
`growth()` cases in the test file).

## Corpus

No OpenCL file exists on this machine (`*.cl`, `*.clh`, `*.ocl` under `/nix/store`,
`/usr/share`, `~`), and RosettaCode has no OpenCL category: `test/corpus/opencl.txt` lists none.
The corpus is the 150 GitHub files `test/corpus/github.json` lists for opencl plus Prism's 5
fixtures (155). About a third of the GitHub files are not OpenCL: `.cl` is also Common Lisp
(franzinc/aserve, eriktmueller/daydreamer, woodrush/lambdalisp, mathematical-systems/clml,
nikitadanilov/3-lisp, eratosthenesia/lispc), and some are other languages (ab25cq/clover2,
KeplerGO/pyke's IRAF CL, tromp/AIT's lambda calculus). They still compare tokens (Obsidian
highlights them as OpenCL all the same), but about 95 files are real OpenCL kernels.

## Speed

`check-language` (155 files, 2.1M characters), final run: warm ours 232.6 ms, Prism 176 ms
(1.32x); cold ours 369.3 ms, Prism 270.2 ms. (A first run on a busier machine: warm 374.7 /
278.5 ms, 1.35x.)

## For a reviewer

- `number` duplicates C's number code (about 60 lines of c.ts) with `h` added to the suffix
  class, instead of a factory exported from c.ts: no shared file changed. A shared
  `numberMatcher(suffixes)` in c.ts would remove the copy.
- `wholeWords` is the same as hlsl.ts's (plus a shortest-length check); both could move to
  `core/match.ts`.
