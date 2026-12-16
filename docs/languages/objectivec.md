# objectivec

`src/languages/objectivec.ts`: prism-objectivec.js as Obsidian loads it. Prism knows it as
`objectivec` and `objc`, and it has no hook. It is `Prism.languages.extend('c', …)` with
`string`, `keyword` and `operator` replaced and `class-name` deleted. C's matchers are reused
(`cMatchers` from c.ts); only the three replaced patterns are new. No shared file changed.

## Obsidian's grammar is not prism-objectivec.js alone

`scripts/dump-grammar.ts objectivec 3`:

- The copy of C is taken after prism-cilkc.js inserted `parallel-keyword` into C (so Objective-C
  has it: `cilk_for` is a keyword) and before prism-opencl.js inserted its host API (so it has no
  `*-opencl-host` types: `cl_int`, `CL_TRUE` and `clFinish(` are plain words, a function call).
- `class-name` is deleted: `struct S`, `size_t` get no token.
- `extend` clones C deeply, keeping its cycles: the clone's macro has its `expression`
  tokenized as the clone, i.e. **Objective-C** (`#define S @"a"` has an `@"a"` string, `#define K
@end` an `@end` keyword), while the macro's own `string` patterns stay C's (`"…"` without `@`):
  in `#import "Foo.h"` the path is a string of the macro, not of the expression. Our grammar
  builds its own macro pattern (as cpp.ts does) with `expression.inside = objectivec`.

## Prism quirks reproduced

- `string` (`@?"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n])*"`, greedy): the `@` is only taken right before
  a quote whose string closes; `@ "a"` is an operator then a string. Unclosed `@"` gives `@`
  (operator) and no string. C's body scan (`quotedEnd`, memoized) is reused. The `@` must be at
  `from` or later (a greedy search from inside `@"…"` starts at the quote).
- `keyword`: the plain words (`\b…\b`, with `in`, `self`, `super` added and C's `_Bool`,
  `__attribute__` etc. gone) and the `@` words, which have `\b` after but **none before**:
  `x@end` and `a@try` highlight `@end`/`@try`. `@endx` is no keyword (its `endx` isn't either),
  `@ end` is `@` and nothing. `@autoreleasepool`, `@import`, `@optional` are not in Prism's
  list: `@` operator plus a word. Case-sensitive (`@Interface` is not one).
- `operator` (`-[->]?|\+\+?|!=?|<<?=?|>>?=?|==?|&&?|\|\|?|[~^%?*\/@]`) differs from C's: no
  compound assignments except `!=`, `<=`, `>=`, `<<=`, `>>=` (`+=` is `+` then `=`, `-=` is `-`
  then `=`, `&=`, `|=`, `^=`, `%=`, `*=`, `/=` likewise two tokens); `:` is punctuation, not an
  operator; `@` is an operator (`@[`, `@{`, `@1`, `@selector` when not a keyword); `===` is `==`
  then `=`.
- Everything else is C's (`docs/languages/c.md`): comments, chars (at most 32 units), macros
  (`^[\t ]*#`), `constant`, `function`, `number`, `punctuation`.

## Planted bugs (recipe step 5)

Each planted alone in `objectivec.ts`, the suite run, the file restored from a copy:

| Planted bug                                                                       | Caught by                                     |
| --------------------------------------------------------------------------------- | --------------------------------------------- |
| `@` before a quote taken even when it is before `from` (lookbehind edge)          | `string[0]` matcher-vs-regex                  |
| `<<=` / `>>=` as `<<` / `>>` (optional `=` not tried after the doubled character) | `operator[0]`, random, other whitespace, long |
| `@` keyword without its trailing `\b` (`@endx` as `@end`)                         | `keyword[0]`, random, other whitespace, long  |
| plain keyword without its trailing `\b` (`double` as `do`)                        | `keyword[0]`, random, real files              |
| `@` keywords compared case-insensitively (`@Interface`)                           | `keyword[0]`, random, other whitespace, long  |

The line-terminator and escape rules of Objective-C are C's (`quotedEnd`, comments, chars,
macros) and planted/tested in C's suite.

## Growth

- Fixed: the first keyword matcher ran `words()` for the plain keywords to the end of the text
  and then looked for an `@` keyword before it. A text of `@` keywords and no plain one (each
  keyword match restarts the non-greedy search) made every match scan the rest: `"@property"`
  repeated, 16k characters: ours 16.3x for 4x the text, 91 ms (Prism 3.4x, under 1 ms). Now one
  left-to-right pass checks both alternatives at each position. Growth tests in
  `test/parity/objectivec.test.ts` (`@` keywords alone, after punctuation, with failed ones,
  calls, operators; unclosed `@"`; `@"/*"`).
- Prism's own rematch cascades, recorded (tokens tested equal at 300 repetitions in the test
  file, no timing asserted). These are C's char/string and comment/string cascades with an
  `@"` string; 4k → 16k characters, time at 16k (`npm run build`, then the dist build):

  | unit      | ours          | Prism           |
  | --------- | ------------- | --------------- |
  | `@"'`     | 17.3x, 275 ms | 25.5x, 3,684 ms |
  | `'@"`     | 17.1x, 247 ms | 34.9x, 3,727 ms |
  | `@"it's"` | 16.1x, 150 ms | 36.0x, 2,124 ms |
  | `@"*/*`   | 18.9x, 131 ms | 17.9x, 352 ms   |
  | `*/*@"`   | 18.6x, 130 ms | 13.6x, 325 ms   |
  | `#a'@"'`  | 16.2x, 288 ms | 16.1x, 364 ms   |
  | `@'"`     | 16.7x, 309 ms | 38.2x, 4,144 ms |
  | `@"'"'`   | 17.5x, 459 ms | 33.7x, 5,427 ms |
  | `@end'"`  | 16.0x, 83 ms  | 34.0x, 964 ms   |
  | `@"'@end` | 17.2x, 63 ms  | 36.0x, 754 ms   |

  The growth search (`check-language`, REVIEW) finds the same kind, all char/string cascades
  where Prism is worse:

  | unit                         | ours          | Prism           |
  | ---------------------------- | ------------- | --------------- |
  | `"it's"`                     | 18.1x, 245 ms | 38.3x, 3,140 ms |
  | `@"it's"`                    | 16.7x, 212 ms | 39.0x, 2,274 ms |
  | `"it's"==>>`                 | 16.1x, 120 ms | 34.5x, 1,095 ms |
  | `'x…x'@"it's"_Bool` (31 `x`) | 15.0x, 19 ms  | 34.4x, 161 ms   |
  | `'y…y'"'xcl_int` (30 `y`)    | 13.5x, 7 ms   | 22.2x, 65 ms    |

  Probed by hand and linear in both: `"@`, `@"/*`, `/*@"`, `@"//"`, `//@"` LF `"`, `'/*'@"`,
  `#a@"'"`, `@"` LF, `@"a"'`, `@"@"'`, `#x @"/*"*/`.

## Speed

`scripts/check-language.ts objectivec`, 270 files, 2.4 MB: warm ours 75.8 ms, Prism 55 ms (1.38x);
cold ours 112.2 ms, Prism 67.1 ms. The REVIEW items of the growth gate are the cascades above.

## Corpus

`test/corpus/objectivec.txt`: 270 files (deduplicated by content) from the Nix store: Flutter's
engine (iOS/macOS embedders, the bulk), Ghostty, Breakpad, Dear ImGui's backends, gettext and
others. 159 of them are `.mm` (Objective-C++): real files Obsidian users would mark `objc` too,
and C++ syntax in them only exercises the same patterns.

## For a reviewer

- `keyword` no longer uses `words()` from core/match.ts: it scans once for both alternatives
  (the plain list as a per-first-character table, as `words()` does).
- The macro's inner `string[1]` is C's `string` matcher (no `@`), as in Prism; the suite checks
  each inner pattern against Prism's regex.
