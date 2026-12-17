# arduino

`src/languages/arduino.ts`: prism-arduino.js as Obsidian loads it. Prism knows it as `arduino`
and `ino`, and it has no hook. It is `Prism.languages.extend('cpp', …)` with `keyword` and
`constant` replaced and `builtin` added. C's and C++'s matchers are reused (`cMatchers`,
`cppMatchers`); only the three word lists are new (`words()` from `core/match.ts`). No shared
file changed (`registry.ts` is generated).

## Obsidian's grammar is not prism-arduino.js alone

`scripts/dump-grammar.ts arduino 3`:

- The copy of C++ is taken right after prism-cpp.js, before prism-cilkcpp.js and prism-opencl.js
  inserted their types into C++: Arduino has no `parallel-keyword` and no `*-opencl-host*` types
  (`cilk_for`, `cl_int`, `Buffer` are plain words).
- `extend` replaces a key in place and appends new keys: `keyword` stays where C++'s was,
  `constant` where C's was (after `keyword`, before `function`), and `builtin` comes **last**,
  after `boolean`. So `HIGH(` is a constant (constant before function) but `Serial(`,
  `delay(1000)` and every builtin called with `(` are **functions** (function before builtin);
  `Serial.begin` gives `Serial` builtin, `begin` builtin only without `(`.
- `extend` clones C++ deeply, keeping its cycles: a macro's `expression` and a generic function's
  arguments (`generic`) are tokenized as **Arduino** (`#define LED LED_BUILTIN` has a constant,
  `f<String>(` a keyword inside the arguments). Our grammar builds its own macro and
  generic-function patterns (as cpp.ts does) with `inside: arduino`.
- `base-clause`'s inside is C++'s own copy of C++ (made inside prism-cpp.js), cloned unchanged:
  in `class A : String, HIGH {` the words are C++'s (`String` and `HIGH` are class names). That
  pattern is reused as is (`cpp["base-clause"]`); the suite reports "inside, Prism has cpp's
  base-clause[0]". `module`, `raw-string` and the `class-name` list are reused the same way.

## Prism quirks reproduced

- The keyword list replaces C++'s entirely: `class`, `struct`, `const`, `unsigned`, `static`,
  `char`, `float`, `uint8_t`, `nullptr` and the like are **not** keywords in Arduino (but
  `class`/`struct`/`enum`/`typename` still drive `class-name` and `base-clause`, whose patterns
  are C++'s). `String` and `string`, `bool` and `boolean`, `function`, `in`, `instanceof`,
  `finally`, `null`, `loop`, `setup`, `word`, `array` are keywords.
- All three lists are `\b(?:…)\b` without flags: case-sensitive (`STRING`, `High` are nothing),
  and an alternative that is a prefix of another fails on its `\b` and the regex tries the next
  (`in`/`instanceof`/`int`/`integer`, `INTERNAL`/`INTERNAL1V1`/`INTERNAL2V56`,
  `Ethernet`/`EthernetClient`, `LiquidCrystal`/`LiquidCrystal_I2C`). `words()` checks each
  candidate with its own boundary, which gives the same result.
- `\b` is ASCII (`Serialé` is no builtin: `é` is no word character, so `Serial` ends at a
  boundary and **is** one; `éSerial` likewise).
- Everything else is C++'s (`docs/languages/cpp.md`) and C's (`docs/languages/c.md`).

## Planted bugs (recipe step 5)

Each planted alone, the suite run, the file restored from a copy:

| Planted bug                                                                        | Caught by                                                 |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `INTERNAL1V1` dropped from the constants (a prefix alternative that backtracks on) | `constant[0]`, random, real files, long                   |
| keywords matched case-insensitively (`STRING`, `string`)                           | `keyword[0]`, random, other whitespace, real files, long  |
| a macro's expression tokenized as C++ instead of Arduino                           | random, other whitespace, real files, long                |
| generic function arguments tokenized as C++ instead of Arduino                     | random, other whitespace, real files, long                |
| base clause given Arduino's keywords (its inside is C++'s copy)                    | `base-clause[0] > keyword[0]`, random, real files, long   |
| `constant` moved after `function` (`HIGH(`)                                        | random, other whitespace, long                            |
| `builtin` without its trailing `\b` (`Serial1` as `Serial`)                        | `builtin[0]`, random, real files, long                    |
| (in c.ts) a char's escaped `\r\n` taken as `\r` only (line-terminator escape rule) | `char[0]`, `macro[0] > char[0]`, random, other whitespace |
| `builtin` moved before `boolean`                                                   | not caught: equivalent (no builtin is `true` or `false`)  |

## Growth

`check-language.ts arduino` reports the growth gate as REVIEW. Every input it listed is one of
C++'s recorded rematch cascades (`docs/languages/cpp.md`, "Growth"): a char `'…'` that a string
or C++'s greedy number (with `'` digit separators) swallows, the rematch starting the next one.
Quadratic in Prism too, and worse there (4k → 16k characters, time at 16k, from the last run):

| Unit                          | Ours           | Prism          |
| ----------------------------- | -------------- | -------------- |
| `.'5`                         | 14.6x, 1046 ms | 33.9x, 4666 ms |
| `1.5e'3`                      | 16.0x, 802 ms  | 36.8x, 2817 ms |
| `1E'5`                        | 16.8x, 618 ms  | 41.1x, 2523 ms |
| `f<"a">(0x.'`                 | 17.4x, 589 ms  | 24.7x, 1266 ms |
| `0x.'`                        | 16.4x, 584 ms  | 41.6x, 2357 ms |
| `import :part;.'`             | 15.7x, 389 ms  | 25.5x, 680 ms  |
| `"it's"`                      | 13.0x, 307 ms  | 29.2x, 2451 ms |
| `.'5f<String>(42`             | 15.8x, 224 ms  | 30.1x, 555 ms  |
| `1.5e'3class Foo`             | 15.2x, 177 ms  | 32.6x, 527 ms  |
| `'R"--(`                      | 16.6x, 115 ms  | 73.4x, 4708 ms |
| `a'"1.5F`                     | 9.3x, 84 ms    | 47.2x, 733 ms  |
| `class A : B 'c' {"it's"long` | 15.4x, 54 ms   | 42.0x, 441 ms  |

A second run (after the growth and cascade tests were added, the machine busier) listed twelve
other inputs, all at 8 to 11 ms for 16k characters, where the timer and the garbage collector
decide the ratio: `Foo :: bar (` (16.4x, 11 ms / 4.4x, 2 ms), `Map<K, V>::at(`, `f<A<B<C>>>(`,
`0b'1`, `A<>::f(`, `a:::b(`, `1''`, `1Foo::bar(`, `f<int> x`, `Vec < T > :: size (`,
`enum E {`, `Foo::bar(`. Timed again at 16k → 64k characters they are linear in both (ours 0.9x
to 6.5x, 5 to 12 ms at 64k; Prism 1.2x to 8.2x; `0b'1`: ours 0.9x, 9 ms, Prism 7.6x, 71 ms).

The last run listed four of the cascades above (`1.5e'3class Foo`, `'R"--(`, `a'"1.5F`,
`class A : B 'c' {"it's"long`) and eight inputs at 5 to 16 ms: `std::get<0>(t)`,
`class A : B }`, `1'`, `R"xy(a)y"`, `'x…x'` (33 units), `struct S`, `&=`, `|=`. Timed again at
16k → 64k and 64k → 256k they are linear (ours 1.0x to 5.7x; `|=` 9.3x once, then 2.2x and 7.4x
at 26 ms: noise; `R"xy(a)y"` ours 4.3x, 16 ms at 256k, Prism 15.8x, 2,110 ms).

Probes by hand (4k → 16k characters, the built package against the oracle), with Arduino's words
around C's openers: `HIGH `, `Serial `, `in `, `INTERNAL1V `, `Serial.begin(9600);`,
`#define X HIGH` LF, `#a HIGH `, `f<String>(`, `f<`, `HIGH"/*`, `/*"HIGH`, `String'"'`, `HIGH(`,
`loop()'` are linear in both. Linear here, quadratic in Prism: `class a : ` (4.1x, 5 ms / 15.6x,
52 ms), `R"(` (3.5x, 2 ms / 13.6x, 21 ms), `"//"; HIGH` (1.4x, 2 ms / 8.5x, 28 ms). Quadratic in
both (C's char/string cascade): `Serial'"` (14.4x, 55 ms / 42.1x, 480 ms),
`Serial.println("a'` (12.6x, 12 ms / 34.3x, 99 ms), `#define F HIGH'"'` (14.7x, 51 ms / 14.9x,
55 ms; C's macro cascade).

The word lists add no superlinear input: they are not greedy, so each runs once per fragment,
and `words()` skips a whole word after a failed start. `test/parity/arduino.test.ts` has
`growth("arduino", …)` for the linear ones (C++'s fixes through Arduino's grammar objects) and
`CASCADES` (tokens equal to Prism's at 1, 2, 5 and 300 repetitions, no timing) for the quadratic
ones.

## Speed

From `scripts/check-language.ts arduino`, on 153 corpus files (3.55 M characters): warm, ours
273 ms, Prism 251 ms (1.09x); cold 620 ms / 487 ms. A second run: warm 254 ms / 217 ms (1.17x),
cold 330 ms / 296 ms. The last: warm 231 ms / 219 ms (1.06x), cold 369 ms / 302 ms.

## Corpus

No Arduino sketches on this machine (`.ino`, `.pde` under /nix/store, /usr/share, ~), and
RosettaCode has no Arduino mapping in `test/corpus/rosetta.json`: the corpus is the 150 GitHub
`.ino` files of `test/corpus/github.json` and Prism's 3 fixtures. `test/corpus/arduino.txt`
lists nothing (comments only).

## For a reviewer

- `arduino.ts` reuses `cpp.module`, `cpp["raw-string"]`, `cpp["base-clause"]` and
  `cpp["class-name"]` (pattern objects), and builds its own macro and generic-function patterns
  from `cMatchers`/`cppMatchers`, as cpp.ts's `macroPattern`/`genericFunctionPattern` do (copied,
  not exported, so cpp.ts is untouched).
- Arduino depends on C's `char`/`string` matchers, which search the quote with `indexOf` (greedy
  patterns; AGENTS.md prefers `nextOccurrence`). Not changed here (shared file); the growth search
  found nothing from it at its sizes.
