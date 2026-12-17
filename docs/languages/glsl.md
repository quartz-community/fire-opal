# glsl

`src/languages/glsl.ts`: prism-glsl.js as Obsidian loads it. Prism knows it as `glsl` only, and
it has no hook. It is `Prism.languages.extend('c', …)` with `keyword` replaced. C's matchers are
reused (`cMatchers` from c.ts); only `keyword` is new. No shared file changed.

## Obsidian's grammar is not prism-glsl.js alone

`scripts/dump-grammar.ts glsl 3`:

- The copy of C is taken after prism-cilkc.js inserted `parallel-keyword` into C (`cilk_for` is
  a keyword in GLSL too) and before prism-opencl.js inserted its host API (no `*-opencl-host`
  types: `cl_int`, `CL_TRUE` are plain words, `clFinish(` a function). The same as Objective-C.
- `class-name` (C's: `struct S`, `enum E`, `size_t`-style `_t` words), `constant` (`NULL`,
  `__FILE__`, `stdin`, …), `function`, `number`, `operator` and `punctuation` are C's.
- `extend` clones C deeply, keeping its cycles: the clone's macro has its `expression`
  tokenized as the clone, i.e. **GLSL** (`#define T vec3` has a `vec3` keyword; in C it would
  be a plain word). Our grammar builds its own macro pattern (as objectivec.ts does) with
  `expression.inside = glsl`; the macro's other inner patterns are C's matchers.

## Prism quirks reproduced

- `keyword` (`\b(?:active|asm|…|[ibdu]?vec[234]|…|d?mat[234](?:x[234])?|…|writeonly)\b`, no
  flags): every alternative is made of word characters, so a match is always a whole word, and
  the regex matches exactly the 201 words its alternation spells out. The list is data:
  `src/languages/glsl-words.ts`, generated from the oracle's regex by `scripts/glsl-words.ts`
  (`--check` verifies it); the test file checks every word and every one-character edit of it
  (insert, delete, replace) against the regex. The matcher takes the whole word at a word start
  and looks it up.
  - Case-sensitive: `Vec3`, `Image2D` are no keywords; the type names' capitals are exact
    (`sampler2DMS`, `samplerCubeArrayShadow`).
  - `mat2x5`, `vec22`, `mat2x`, `int2`, `in_` are no keywords (no `\b` where a shorter
    alternative ends).
  - The list holds GLSL's reserved words that aren't used (`asm`, `class`, `goto`, `half`,
    `fvec3`, `hvec2`, `superp`, `input`, `output`, `template`, …), and C's keywords that GLSL
    lacks are gone: `char`, `auto`, `register`, `_Bool`, `__attribute__` get no token (C's
    `class-name` still sees `__attribute__((…))` after `struct`).
  - Shadow samplers exist only without `i`/`u` prefix (`isampler2DShadow` is no keyword), and
    `sampler3DRect` exists while `isampler3DRect` doesn't: as Prism lists them.
- Everything else is C's (`docs/languages/c.md`): comments, chars (at most 32 units), macros
  (`^[\t ]*#`), strings, `number` (`1.0lf`, `0xFFu`, `2.0f`), operators.

## Planted bugs (recipe step 5)

Each planted alone (the file copied first, restored from the copy), the suite run:

| Planted bug                                                                                       | Caught by                                                            |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| backtracking: a word `<keyword>x?` takes the keyword and gives back the rest (`mat2x5` as `mat2`) | `keyword[0]`, random, other whitespace, long (x2)                    |
| lookbehind edge: a word reaching `from` from before counts as a word start                        | `keyword[0]`                                                         |
| case folding: words compared lower-cased (`Vec3`, `SAMPLER2D`)                                    | `keyword[0]`, random, other whitespace, long (x2), real files        |
| escape rule (c.ts `charEnd`): a backslash before `\r\n` takes only the `\r`                       | `char[0]`, `macro[0] > char[0]`, random, other whitespace, long (x2) |
| line terminator (core `isLineStart`): only `\n`/`\r` start a line for macros (not U+2028/U+2029)  | `macro[0]`, random, other whitespace, long (x2)                      |

The lookbehind plant is caught only by the matcher-vs-regex test: Prism runs `keyword` on whole
fragments, and no earlier token of GLSL's grammar ends in a word character followed by one, so
the tokens can't show it.

## Growth

`scripts/growth.ts glsl` (939 inputs) lists one: `"it's"` (two runs: ours 18.4x, 246 ms and 16.5x,
219 ms; Prism 24.7x, 2,454 ms and 42.4x, 2,405 ms), C's char/string rematch cascade. Probed by hand (4k → 16k characters, best of three,
dist build), C's families and GLSL keywords mixed in:

| Unit                | Ours                 | Prism                |
| ------------------- | -------------------- | -------------------- |
| `"it's"`            | 12.7 / 212 ms, 16.7x | 54 / 2,450 ms, 45x   |
| `'"`                | 39 / 619 ms, 15.8x   | 153 / 8,085 ms, 53x  |
| `"'`                | 39 / 680 ms, 17.3x   | 181 / 8,481 ms, 47x  |
| `*/*"`              | 11.9 / 218 ms, 18.4x | 10.6 / 172 ms, 16.2x |
| `"*/*`              | 12.3 / 217 ms, 17.7x | 10.3 / 180 ms, 17.4x |
| `'/*/'`             | 21 / 408 ms, 19x     | 18 / 325 ms, 17.6x   |
| `#a'"'`             | 32 / 478 ms, 14.7x   | 32 / 487 ms, 15.5x   |
| `#define T vec3 "'` | 1.1 / 16 ms, 14.5x   | 1.1 / 15.8 ms, 14.5x |
| `uniform'"`         | 2.8 / 42 ms, 14.7x   | 8.3 / 390 ms, 47x    |
| `"vec3'`            | 5.7 / 90 ms, 15.8x   | 18 / 801 ms, 44x     |

These are Prism's own rematch cascades (C's, docs/languages/c.md): a greedy match swallows a
token that starts inside it, the rematch finds the next one from the rest, once per unit. The
engine follows Prism step by step, so they stay quadratic, as in Prism (or Prism worse); the
`CASCADES` test checks Prism's tokens at 1, 2, 5 and 300 repetitions (no timing asserted).

Linear here (C's fixed inputs, through GLSL's grammar): `struct __attribute__((a)) ;`,
`enum __attribute__((`, `'/*'`, `"//"`, `//"` LF `"`, LF `#a'/*'`, LF `#a"/*"*/`,
LF `#a /*/` LF `*/`, `"/*"'`, `// a\` LF, `#define a \` LF, plus `vec3 `, `mat2x5 ` and
LF `#define T uniform vec3` LF: all in `growth("glsl", …)`. Some of these show 7x in a 4k/16k
probe at under 2 ms (timer noise); the growth helper measures them at sizes up to 1M characters.

## Speed

`check-language.ts glsl`, 348 files, 2.0 M characters: warm ours 94 ms, Prism 73 ms (1.30x; an
earlier run 1.19x); cold 139 / 102 ms. GLSL is C plus one word-set matcher, so this is C's speed.

## Corpus

`test/corpus/glsl.txt`: 194 local files (kitty's shaders, Flutter/Impeller shaders and test
shaders, glslang's `Test/` and SPIRV-Cross's input shaders from Ghostty's build cache,
Ghostty's shadertoy shaders, Dear ImGui's Vulkan and SDL GPU shaders, Qt Quick 3D, KDE's
graphical effects, two editor test samples), deduplicated by content, all under 60 KB; with
RosettaCode's 9 solutions and 141 GitHub files, 348 real files.

## For a reviewer

- `scripts/glsl-words.ts` is a new script (generator for the keyword list, like
  `scripts/c-words.ts` for C); it reads the oracle's grammar, so it changes nothing at runtime.
- SPIRV-Cross's and glslang's test shaders are partly machine-like (generated GLSL in places);
  the hand-written ones (kitty, Flutter, ImGui, Ghostty) are about half the local list.
