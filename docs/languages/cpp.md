# cpp

`src/languages/cpp.ts`: prism-cpp.js as Obsidian loads it. Prism knows it as `cpp`, and also as
`cilkcpp`, `cilk-cpp` and `cilk` (prism-cilkcpp.js inserts its keyword into C++ and names the
result; prism-opencl.js's later `insertBefore` replaces every reference, so all four names are
one grammar object: `scripts/gen-registry.ts` registers them all). No hook. C++ extends C: it
reuses C's matchers (`cMatchers`: comment, char, string, macro and its inside patterns, the
opencl host API, constant, cilk keyword, function, punctuation) and clike's `boolean` and
string body scan (`quotedEnd`). No shared file changed.

## Obsidian's grammar: three grammars, not one

`scripts/dump-grammar.ts cpp 3`, and the identity of the grammar objects (which `inside` is which
object), show three grammars:

- **C++** itself (`cpp`): comment, char, macro, module, raw-string, string, base-clause,
  class-name (4 patterns), generic-function, the opencl host API (`type-opencl-host`,
  `boolean-opencl-host`, `constant-opencl-host`, `function-opencl-host` and C++'s own
  `type-opencl-host-cpp`, all before `keyword`), keyword, constant, parallel-keyword (cilkcpp),
  function, number, double-colon, operator, punctuation, boolean. A macro's `expression` and a
  generic function's `generic` are C++ again.
- **base-clause's inside**: `Prism.languages.extend('cpp', {})` made while prism-cpp.js runs, so
  a copy without `base-clause` (not inserted yet), cilk and opencl (later components), with its
  own `class-name` (`\b[a-z_]\w*\b(?!\s*::)`, `i`) inserted before `double-colon` (the four
  class-name patterns are dropped: `insertBefore` drops a key it inserts anew).
- **the copy's copy of C++** (`cppCopy` here): `extend` clones C++'s circular references to the
  clone, so the macros and generic functions inside a base clause have C++ as it was then: no
  base-clause, cilk or opencl, the four class-name patterns. Its macros and generic functions
  refer to it again.

Because Prism's copies of C's macro grammar have C++ (not C) as their expression, C's grammar
objects can't be shared (the suite would find Prism's copy unlike C's); C++ builds its own from
C's matchers.

## Prism quirks reproduced

- `module` (`(\b(?:import|module)\s+)(?:"…"|<[^<>\r\n]*>|<mod-name>(?:\s*:\s*<mod-name>)?|:\s*<mod-name>)`,
  greedy, lookbehind): `import`/`module` need `\b` before but none after (`\s+` follows). A
  module name's first word must not be a keyword (the whole word: `import int8` is a module,
  `import int` and `import if` aren't); later words after `.` may be (`import a.int`). Spaces and
  line breaks may surround `.` and `:`. `<…>` stops at a line break or a second `<`. Inside,
  `string` (`^[<"][\s\S]+`) only matches the whole token; `:` and `.` are operator and
  punctuation.
- `raw-string` (`R"([^()\\ ]{0,16})\([\s\S]*?\)\1"`, greedy): no `\b` before `R`, so `LR"(…)"`,
  `u8R"(…)"` and `xR"(…)"` are raw strings from the `R`. The delimiter may hold anything but
  `(`, `)`, `\` and space (quotes and line breaks included), at most 16 characters; with 17 there
  is no raw string. The body ends at the first `)` + delimiter + `"`; unclosed, there is no raw
  string (`R"(a` is `R"`, `(`, `a`).
- `base-clause` (greedy, lookbehind): `class`/`struct`, a name, `:` (any `:`: `class A::B : C {`
  starts its clause at `:B`, as the first `:` follows the name), then runs of characters other
  than `;{}"'` and spaces, separated by spaces (line breaks too), up to `;` or `{` after spaces.
  The lookahead can only hold after the last run, so a clause takes all runs or nothing: one
  `}`, quote or other excluded character before the `;`/`{` ends it with no token. Comments and
  `/* … */` inside are runs like any other (and are tokenized inside it).
- `class-name[0]` (`(\b(?:class|concept|enum|struct|typename)\s+)(?!\b<keyword>\b)\w+`): the
  name after one of the five words, unless it is a keyword (`enum class Color`: `Color` is the
  class name, through the second candidate).
- `class-name[1]` (`\b[A-Z]\w*(?=\s*::\s*\w+\s*\()`, no `i`): an upper case word before `::` and a
  call. `class-name[2]` (`i`): a word starting with a letter or `_` before `::~name(`.
  `class-name[3]`: any whole word (digits first too) before template arguments nested at most
  three levels deep (`A<B<C<D>>>::f(` is one, `A<B<C<D<E>>>>::f(` isn't), `::` and a call.
- `generic-function` (`i`): a word that isn't `operator` in any case (`OPERATOR<int>(` isn't
  one, `operators<int>(` is), template arguments nested at most two levels deep, and a `(` after
  spaces. The arguments may span lines and hold anything but `<>` (quotes, comments). Inside,
  `function` is the word and `generic` (alias `class-name`) is everything from the `<`, as C++.
- `number` (`i`, greedy): `'` digit separators everywhere digits are, and `'` is no word
  character, so `\b` holds before a `'` that follows a word: `a'` holds the number `'`, `x'1` the
  number `'1`; `1''` and `.'` are numbers. `0b` needs one of `[01']` (`0b2` is `0`), and a binary
  number takes no fraction or exponent (`0b1e5` is `0b1`, then `e5`). Suffixes as in C
  (`[ful]{0,4}`).
- `operator`: `<=>` and `->` are one token, a lone `:` is one (`double-colon`, before it, takes
  `::`; in `class A::B : C {` the base clause takes the second `:`, leaving the first), the alternative operators `and`, `bitor`, `not_eq`, …
  as whole words.
- `boolean` is back (prism-c.js deletes clike's, prism-cpp.js adds it).

## Planted bugs

Each bug was planted alone in a copy of `cpp.ts` (saved first, restored from the copy). The suite
(`test/parity/cpp.test.ts`) caught every one on the first run, except the tab in a raw-string
delimiter (a reviewer's plant: no piece had a delimiter with whitespace other than space and LF),
caught once the pieces below were added:

| Bug                                                                                        | Caught by                                                                      |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| generic-function: arguments nested three levels deep accepted (the regex's structure)      | `generic-function[0]` (3 grammars), random tokens, real files                  |
| class-name[3]: arguments nested four levels deep accepted                                  | `class-name[3]` (2 grammars), random tokens                                    |
| raw-string: a delimiter of 17 characters accepted (the `{0,16}` bound)                     | `raw-string[0]` (3 grammars), random tokens                                    |
| module: the lookbehind's `import` may start up to 6 characters before `from`               | `module[0]` (3 grammars), random tokens                                        |
| class-name[1..3], generic-function: the walked-back word may continue before `from` (`\b`) | `class-name[1]`, `[2]`, `[3]`, `generic-function[0]`                           |
| raw-string: a backslash accepted in the delimiter (escape rule)                            | `raw-string[0]` (3 grammars), random tokens                                    |
| raw-string: tab excluded from the delimiter (as `[^()\\ \t]`)                              | random tokens (pieces `R"\t(a)\t"`, `R"\r(a)\r"`, NBSP, U+2028, … added after) |
| generic-function: `operator` excluded case-sensitively (case folding)                      | `generic-function[0]` (3 grammars), random tokens                              |
| base-clause: `\s` as space, tab and LF only (other whitespace, line terminators)           | `base-clause[0]`, random tokens with other whitespace, long random tokens      |
| number: no number at a `'` after a word (`\b` before a non-word character)                 | `number[0]` (3 grammars), random tokens, the cascades                          |
| module name: two-letter keywords (`if`, `do`) not excluded                                 | `base-clause > module[0]`, random tokens (pieces `import if` added after)      |

## Growth

The growth search (`scripts/growth.ts cpp`, via `check-language.ts`) and probes by hand (units
mixing raw-string, string, char and comment openers, unclosed raw strings, base clauses and
template arguments, at 4k and 16k characters, then 16k and 64k) found these.

Linear here, quadratic in Prism (all in `growth("cpp", …)`): an unclosed raw string looks for
its close by lookup (`nextOccurrence` of `)` + delimiter + `"`), and a base clause's runs are
memoized (`cpp-base-clause`: where they end doesn't depend on where they started). 16k / 64k
characters:

| Unit                | Ours           | Prism         |
| ------------------- | -------------- | ------------- |
| `R"(`               | 7.4 / 11.9 ms  | 22.9 / 277 ms |
| `R"x("`             | 3.0 / 10.8 ms  | 11.4 / 168 ms |
| `"R"(`              | 3.3 / 14.2 ms  | 14.4 / 209 ms |
| `R"(/*`             | 0.8 / 3.1 ms   | 20.3 / 324 ms |
| `R"(R"x(`           | 4.2 / 12.9 ms  | 15.7 / 237 ms |
| `R"(//)"`           | 2.1 / 5.5 ms   | 29.0 / 435 ms |
| `class a : `        | 11.5 / 44.8 ms | 45.7 / 707 ms |
| `class a : //`      | 8.8 / 36.3 ms  | 36.1 / 581 ms |
| `class a : b /*`    | 7.1 / 28.2 ms  | 30.9 / 497 ms |
| `class a : R"(`     | 2.1 / 8.2 ms   | 4.6 / 65 ms   |
| `f<` (never closed) | 6.0 / 13.4 ms  | 1.2 / 6.3 ms  |

Template arguments (`class-name[3]`, `generic-function`) are scanned from each candidate to the
`>` that closes them, but a scan stops at the third (or fourth) `<` it meets, so at most two or
three scans cross any stretch of text: linear without a memo.

Quadratic in both, Prism's own rematch cascades (`CASCADES` in `test/parity/cpp.test.ts` checks
the tokens are Prism's at 1, 2, 5 and 300 repetitions; no timing test). 4k to 16k characters:

| Family                                                      | Unit                              | Ours            | Prism             |
| ----------------------------------------------------------- | --------------------------------- | --------------- | ----------------- |
| C's char and string starting inside each other              | `a'"`                             | 15.6x, 343 ms   | 31.9x, 4,085 ms   |
|                                                             | `R"('`                            | 14.0x, 185 ms   | 49.7x, 8,051 ms   |
|                                                             | `'R"(`                            | 15.6x, 188 ms   | 51.3x, 8,158 ms   |
|                                                             | `"'R"(`                           | 16.0x, 412 ms   | 49.9x, 15,366 ms  |
|                                                             | `a'R"(`                           | 15.3x, 137 ms   | 48.2x, 5,124 ms   |
|                                                             | `R"('"`                           | 15.7x, 419 ms   | 49.7x, 15,429 ms  |
| a char swallowed by a greedy number with `'` (C++'s number) | `1E'5`, `::f(1'000`               | 16x, 630–730 ms | 26–28x, 1.7–2.6 s |
|                                                             | `1'"` (and `.'"`, `0x'"`, `0b'"`) | 14.3x, 3,260 ms | 28.8x, 31,208 ms  |
| the same inside one macro line (as C's `#a'"'`)             | `#define F (x)'"'`                | 16.2x, 54 ms    | 13.9x, 58 ms      |

The raw-string units are C's char/string cascade (`'` and `"` alternate; the unclosed `R"(`
plays no part: no raw string matches). C++'s `number` is greedy and takes `'`, so a char
`'…'` (tried first) that ends inside a number is swallowed by it, the rematch finds the next char
from the rest, and so on, once per unit: the same shape as C's char/string cascade, with a
number in place of the string. `1'"` (tokens: number `1'`, then string `"1'"`, alternating) is the cheapest unit and the
slowest per character: each `'` starts a char `'"1'` that the number before it swallows, so a
rematch runs per unit with a string as well as a number in the fight (ours 13.2 s at 32k
characters, Prism about 10x slower).

`check-language.ts cpp` reports the growth gate as REVIEW; every input it listed is one of these
families combined with other pieces: a `'` that a char, then a string or a number, fights over
(a char of up to 32 units reaches into the next repetition), or C's block comment and string
starting inside each other. The list follows the pieces (it samples pairs and triples). The
first full run listed `1E'5` (ours 16.0x, Prism 27.6x), `)--"0b'1` (20.4x / 34.8x), `::f(1'000`
(16.2x / 26.0x), `"it's"` (16.3x / 32.5x) and `#define F (x)'"'` (16.2x / 13.9x, C's macro
cascade), among twelve. The last run (after the pieces `import if` and `module do;` were added)
listed: `>::1'000` (16.1x / 27.1x), `.'++operators<int>(` (17.7x / 19.1x: `.'` is a number,
`'++operators<int>(.'` a char), `)--"0x1'F` (19.9x / 35.6x), `R"--(0b1'0` (20.1x, 472 ms /
228x, 186 s), `+0b1'0Kernel` (16.1x / 26.5x), `"it's"` (16.1x / 32.2x), `.'5class Foo~`
(15.9x / 25.8x), `Foo::barimport <a<b>1e'` (15.0x / 24.1x), `class I : 1b, c {R"()"0x1.'8p3`
(14.6x / 20.7x), `class G : B<(a)> {1'000` (14.2x / 22.0x), `'1R"\(a)\"` (16.2x / 30.7x) and
`#x /*/ z"a` LF `b"ximport a` (15.2x, 22 ms / 15.2x, 72 ms: C's comment/string family).
After the raw-string whitespace pieces were added, the run listed twelve inputs of the same
families, among them `1.5e'3` (16.2x, 1,051 ms / 28.7x, 3,634 ms), `0x.'`, `1E'5`, `1'R"` VT FF
`(a)` VT FF `"` (17.8x / 26.0x: the number/char family, the raw string closes) and
`0b1'0"\\"R"ddddddddddddddd(` (14.6x, 90 ms / 167.5x, 10.5 s).

## Stack depth

As in C: `#a ` repeated nests one macro (and its expression, C++ again) per `#`.
`C++: deeply nested macros` checks Prism's tokens at 500 levels and no overflow at 5,000.

## Speed

From `scripts/check-language.ts cpp`, on 220 corpus files (1.83 M characters):
`{"language":"cpp","files":220,"chars":1830800,"coldMs":{"ours":127.4,"prism":102.5},"warmMs":{"ours":92.1,"prism":82.1},"warmRatio":1.12}`.
The first run gave the same warm ratio (1.12); the run after the review fixes gave 1.15.

## For a reviewer

- `classNameAfterKeyword` and `baseClassName` walk word by word (no jump table): measured within
  the speed gate, not tuned further.
- `rawString` looks up `)` + delimiter + `"` with `nextOccurrence`, which builds an occurrence
  table per distinct needle on long texts: a text with very many distinct delimiters would build
  many tables (real code has few; none of the probes found it).
- The corpus is 220 `.cpp`/`.cc`/`.hpp`/`.hh`/`.cxx` files from `/nix/store` (at most 10 per
  package, 38 packages: gcc's libstdc++, Flutter's engine, Node, harfbuzz, LIEF, Zig, live555,
  breakpad, imgui, …).
