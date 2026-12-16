# hlsl

`src/languages/hlsl.ts`: prism-hlsl.js as Obsidian loads it. Prism knows it as `hlsl`, and it
has no hook. It is `Prism.languages.extend('c', …)` with `class-name`, `keyword` and `number`
replaced and `boolean` added at the end. C's matchers are reused (`cMatchers` from c.ts); only
the replaced patterns and `boolean` are new. No shared file changed (`registry.ts` is
regenerated).

## Obsidian's grammar is not prism-hlsl.js alone

`scripts/dump-grammar.ts hlsl 3`:

- The copy of C is taken after prism-cilkc.js inserted `parallel-keyword` into C (`cilk_for` is
  a keyword) and before prism-opencl.js inserted its host API (no `*-opencl-host` types:
  `cl_int`, `CL_TRUE` are plain words, `clFinish(` a function).
- `class-name` is two patterns: C's own pattern object (`Prism.languages.c['class-name']`:
  `struct S`, `enum E`, `size_t`) and HLSL's resource types (`Texture2D`, `SamplerState`, …).
- `keyword` is two patterns: HLSL's keyword list (C's keyword list is gone: `_Bool`,
  `__attribute__`, `typeof` are plain words, `__attribute__(` a function) and the scalar,
  vector and matrix types (`float`, `float4`, `float4x4`, `min16uint2x2`, …).
- `boolean` comes last, after `punctuation`; C had deleted clike's.
- `extend` clones C deeply, keeping its cycles: the clone's macro has its `expression`
  tokenized as the clone, i.e. **HLSL** (`#define V float4` has a `float4` keyword). Our grammar
  builds its own macro pattern (as objectivec.ts does) with `expression.inside = hlsl`.

## Prism quirks reproduced

- The word lists (`hlsl-words.ts`) are generated from the oracle's regexes by expanding their
  alternatives (`test/parity/hlsl-expand-words.ts`); a test checks them against the oracle.
  41 resource types, 110 keywords, 231 types (11 bases × no suffix, `[1-4]`, `[1-4]x[1-4]`). All
  words are word characters, so `\b(?:…)\b` matches a whole word in the list; the matchers look
  words up in a set (`wholeWords`). Case-sensitive: `HullShader` is no class name (Prism's list
  has `Hullshader`), `float4X4` and `Float4` no type, `float4x5` and `float0` neither.
- `number` (`(?:(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[eE][+-]?\d+)?|\b0x[\da-fA-F]+)[fFhHlLuU]?\b`)
  differs from C's: one suffix at most, `h`/`H` accepted, no `0x` floats, `0x` lower case only,
  and a `\b` at the end, which makes the regex back off:
  - `1.5x` is `1.` (the fraction's `\d*` gives back all its digits: `\b` between `.` and `5`),
  - `1.fx` and `1.x` are `1.` (the suffix given back; `\b` between `.` and a letter), `12ab`
    no number, `1uu` none,
  - `1e5x` is none (the exponent given back leaves `1` before `e`), `1.e2x` is `1.`,
  - `0x1fg` none (`f` as hex digit or suffix, `g` after it either way), `0X1` none (a word with
    no `\b` after its `0`), `0x1.5` is `0x1` and `.5`, `0x1h` is one number,
  - `.5` needs no word character before the `.` (`\B`): `a.5`, `_.5` have none; `1..5` is `1`,
    punctuation, `.5` (no `\b` between two dots).
- Everything else is C's (`docs/languages/c.md`): comments, chars (at most 32 units), macros
  (`^[\t ]*#`), strings, C's `class-name`, `constant`, `function`, `operator`, `punctuation`.

## Planted bugs (recipe step 5)

Each planted alone in `hlsl.ts`, the suite run, the file restored from a copy:

| Planted bug                                                                    | Caught by                                               |
| ------------------------------------------------------------------------------ | ------------------------------------------------------- |
| backtracking: the fraction's `\d*` never gives its digits back (`1.5x` as `1`) | `number[0]`, random, other whitespace, long (both)      |
| lookbehind edge: `\B` before `.` not checked when the `.` is at `from`         | `number[0]`                                             |
| case folding: `0X` accepted like `0x`                                          | `number[0]`, random, other whitespace, long (both)      |
| suffix taken without the `\b` after it (`1fx` as `1f`)                         | `number[0]`, random, other whitespace, long, real files |
| `\b` edge: a word that starts before `from` treated as a word start at `from`  | `class-name[1]`, `keyword[0]`, `keyword[1]`             |

HLSL's own patterns have no escape or line-terminator rules: those are C's (`quotedEnd`,
comments, chars, macros), planted and tested in C's suite, and compared again here on every
input (random with other whitespace, long, real files).

## Growth

The growth search (`check-language`, REVIEW) finds C's char/string rematch cascade only, where
Prism is worse (4k → 16k characters, time at 16k, dist build):

| unit                             | ours          | Prism           |
| -------------------------------- | ------------- | --------------- |
| `"it's"`                         | 16.5x, 297 ms | 46.0x, 2,809 ms |
| `"it's"InputPatchvertexfragment` | 13.6x, 17 ms  | 26.4x, 106 ms   |

Probed by hand (`'"`-mixes, a string opener before a comment opener and the reverse, unclosed
constructs, macros):

| unit     | ours          | Prism           |
| -------- | ------------- | --------------- |
| `'"`     | 16.6x, 660 ms | 51.4x, 8,316 ms |
| `"'`     | 17.0x, 710 ms | 50.0x, 8,463 ms |
| `"'"'`   | 18.0x, 774 ms | 41.2x, 7,791 ms |
| `true'"` | 17.4x, 108 ms | 41.0x, 840 ms   |
| `"*/*`   | 13.4x, 216 ms | 13.5x, 184 ms   |
| `*/*"`   | 18.6x, 219 ms | 16.5x, 196 ms   |
| `#a'"'`  | 14.5x, 488 ms | 15.0x, 554 ms   |

All are C's cascades (`docs/languages/c.md`): Prism's own, as quadratic in Prism; tokens tested
equal at 300 repetitions in the test file, no timing asserted. Linear in ours (and mostly
quadratic in Prism): `"//"` (3.4x; Prism 14.5x), `//"` LF `"`, `'/*'`, LF `#a"/*"*/`, `"/*`,
`/*"`, `"` LF, `'`, `struct __attribute__((a)) ;`, `enum __attribute__((`, `#x "/*"*/`, and
HLSL's own patterns (`Texture2D`, `float4x5 `, `1.5x`, `.5e3x`, `0x1fg`), each in
`growth("hlsl", …)`.

No fix was needed: HLSL's new patterns are not greedy and scan forward from word to word.

## Speed

`scripts/check-language.ts hlsl`, 240 files, 1.98 MB: warm ours 141.2 ms, Prism 91 ms (1.55x);
cold ours 289.1 ms, Prism 150.5 ms (cold varies with the machine's load).

## Corpus

No RosettaCode language for HLSL. 120 files from GitHub (`test/corpus/github.json`, prepared
centrally), Prism's fixtures, and `test/corpus/hlsl.txt`: 114 local files from the Nix store:
ReShade shaders shipped with gamescope (`.fx`, `.fxh`, lilium's HDR tools), Flutter's Impeller
fixtures, and every third of glslang's HLSL front-end test shaders (`Test/hlsl.*`: small but
varied, covering most of the language's syntax: resource types, semantics, attributes,
`cbuffer`/`tbuffer`, templates).

## For a reviewer

- `wholeWords` (in hlsl.ts) replaces `words()` from core/match.ts for the three long lists:
  a set lookup per word instead of `startsWith` per candidate; only valid because every listed
  word is made of word characters (checked by the generated lists).
- `numberAt` handles every way the final `\b` makes the regex back off; the cases are listed
  above and in the pieces.
