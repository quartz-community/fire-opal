# Java

`src/languages/java.ts`: prism-java.js (clike extended) as Obsidian loads it, then
prism-javadoclike.js and prism-javadoc.js, which insert `doc-comment` before `comment` with
javadoc inside (`inside: { rest: javadoc }`). Names: `java`. `dump-grammar.ts java 3` gives the
effective grammar.

- clike's matchers are reused where Java keeps clike's patterns: both comments, `boolean`,
  `function[0]` (the same object as clike's in Prism) and `punctuation`. Java's own string,
  class names, keyword, number and operator replace clike's.
- `doc-comment` uses JavaScript's `docComment` matcher (the same regex).
- **javadoc lives in `java.ts`** (exported as `javadoc`), not as a language of its own: it
  contains Java (`{@code …}` and `<code>`/`<pre>`/`<tt>` sections are tokenized with Java) and
  Java's doc comments contain it, so the two grammars are built together. `javadoc` fences are
  registered by `src/languages/javadoc.ts` with this object, and the javadoc suite tests it. Its `tag` and `entity`
  are markup's pattern objects (the suite checks Prism's are alike: "inside, Prism has markup's
  tag[0]"), its `keyword` is jsdoc's `tagKeyword`, its `parameter` is javadoclike's matcher from
  `typescript.ts` (**exported there for this: the one change to another language's file**).
- `javaMatchers` exports Java's own matchers for the languages built on it (Scala, …).

## Prism quirks reproduced

- **Text blocks** (`"""`, greedy): `"""` then spaces/tabs and a line break. The body takes runs
  of one or two quotes each followed by a character or an escape, so it can't contain `"""`:
  every position has one way on, and the block ends at the first run of three quotes (`""""`
  closes after three, leaving a `"`). A `\` before a line terminator stops the body (`.`), and
  then there is no match at that start at all.
- **Chars**: one to six units (`'abcdef'` is a char, `'abcdefg'` isn't). U+2028 is a unit, but
  not after a backslash.
- **Strings**: `\` + a line terminator (U+2028 included) ends the string unclosed (no match);
  U+2028 alone is fine in the body. Unlike clike's string, `\` + `\r\n` is no escape.
- **Class names** share the prefix `(?:[a-z]\w*\s*\.\s*)*(?:[A-Z]\w*\s*\.\s*)*`, which the regex
  gives back segment by segment when what follows fails:
  - `class-name[0]` (`[A-Z](?:[\d_A-Z]*[a-z]\w*)?\b`): the name after the prefix needs a
    lowercase letter or to be one letter. Otherwise the last capitalised segment that qualifies
    ends the match: `a.b.Foo.BAR` gives `a.b.Foo`, `Foo.BAR` gives `Foo`.
  - `class-name[1]` (lookahead for a declaration or `::new`): a given-back segment is followed
    by `\s*.`, which the lookahead refuses, so only the name after the prefix counts.
  - `class-name[2]` (after `class`, `new`, …): a given-back segment always qualifies (`new
a.AB.1` gives `a.AB`).
  - The lookbehind `(^|[^\w.])` means a name can start after a space inside a spaced chain (`a .
b . C`: each name is a start).
- **Imports**: a segment given back leaves a name followed by `\s*.`, which the `(?=\s*;)`
  lookahead refuses: the last name must follow the prefix. `import static` takes any `\w+`
  last (`import static a._b;`).
- **namespace**: the keyword alternatives in order, `import static` before `import` (so
  `import staticx.y` is a namespace `staticx.y`), `open` before `opens`; the name mustn't be a
  keyword (`record` is one only when not followed by `\s*` and one of `(){}[]<>=%~.:,;?+-*/&|^`:
  `package record;` has a namespace).
- **Numbers** (`i` flag, ASCII only): `0b…` and `0x…` need `\b` after them, backing off over
  `+`/`-` in a hex fraction, and dropping a fraction that can't end at one (`0x1.+` gives
  `0x1`, then `.` and a plain `+`: no operator after a `.`); the decimal alternative has
  no `\b` at its end (`1a` gives `1`), `1.` keeps its dot, `1e+` backs off to `1`, `.5` needs
  no word character before the dot.
- **Operators** (`m` flag): the lookbehind is `^` (any line start, after U+2028 too) or a
  character that isn't `.` (`.+` has no operator unless the `+` starts a line).
- **Generics**: four levels of `<…>`, `&` but not `&&`.
- **javadoc**: `@see a.B` fails (a segment needs two characters: `a.` isn't one, and `a` isn't
  `[A-Z]`); `@see Aa.bb.CC.dd` gives back to `Aa.bb.CC`. `{@code …}` needs whitespace after
  `@code` and a body that ends before `\s*}` (no earlier end works: each is followed by a
  character the body took), four levels of braces. `<pre><code>` is skipped (`(?!<code>)`), the
  section ends at the first matching closing tag, its trailing whitespace left out. Code lines
  start past tabs, spaces and `*`-and-whitespace runs, which cross lines.

## Planted bugs (recipe step 5)

Each planted alone, the suite run, the file restored from a copy:

| Bug                                                                       | Caught by                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------ |
| backtracking: class-name[0] doesn't give back capitalised segments        | `class-name[0]`, `generics > class-name[0]`, tokens, corpus  |
| lookbehind: class name's lookbehind character allowed before `from`       | `class-name[0]`, `class-name[1]`, `generics > class-name[0]` |
| escape: `\` + U+2028 accepted in a string (only `\n` refused)             | `string[0]`, tokens on random input                          |
| case folding: exponent `E` refused (only `e`)                             | `number[0]`, tokens on random input                          |
| line terminator: operator's `^` only after `\n`                           | `operator[0]`                                                |
| javadoc reference segments of one character                               | `doc-comment > reference[0]`, tokens                         |
| `<pre><code>` not skipped                                                 | `doc-comment > code-section[1]`, tokens                      |
| code line's `[\t ]*` as `\s*`                                             | `code-section[0] > code[0]`, `code-section[1] > line[0]`     |
| chars of seven units                                                      | `char[0]`, tokens                                            |
| text block's `[ \t]*` taking any whitespace                               | `triple-quoted-string[0]`, tokens with other whitespace      |
| one memo for strings and text blocks (`"java-string"` for both)           | long random input                                            |
| number: word skipped before its first digit is tested                     | `number[0]`, tokens, corpus                                  |
| `{@code` without the `\s+` after it (`{@codex y}` a code section)         | `doc-comment > code-section[0]`, tokens                      |
| `(?!<code>)` tested past whitespace (`<pre> <code>` skipped)              | `doc-comment > code-section[1]`, tokens                      |
| javadoc `parameter`: jumping to the next line start past `\n` only        | `doc-comment > parameter[0]` (Java and TypeScript), tokens   |
| one memo for `{@code}` bodies and code-line star runs                     | not caught: equivalent (different texts)                     |
| one memo for lowercase and capital segment chains                         | not caught: equivalent (below)                               |
| class-name[0]'s hand memo storing a segment's result before its own check | not caught: equivalent (below)                               |

The first two survived a review (no piece had a non-space right after `{@code`, or whitespace
between `<pre>` and `<code>`): pieces `{@codex y}`, `{@code{x} }`, `<pre> <code>x</code></pre>`,
`<tt> <code>` were added and catch them now.

The last three survive because they can't change a result:

- `{@code}` bodies are scanned in the doc comment, code lines in a code section's own text: a
  memo belongs to one text.
- A memoized scan consults its memo only after 64 steps. The lowercase chain records lowercase
  positions and the position where it stops; a capital chain starting there runs at least 64
  steps before looking anything up, and never returns to its start.
- class-name[0]'s memo is only read by a later start whose chain joins an earlier one in the
  same search, which happens only if the earlier start found nothing: every value read is -1,
  which the planted bug stores correctly.

## Growth

`scripts/growth.ts java 8 400`: 4 of 821 inputs grow faster than 8x, all Prism's rematch
cascades (below), as quadratic in Prism and no slower than Prism (REVIEW in `check-language.ts`):

```
"\"\"\"\n\""                             ours  17.8x  1061 ms   Prism  53.0x 11472 ms
"\"\"\"\n\"/**"                          ours  12.6x   132 ms   Prism  12.0x   115 ms
"10l&#60;\"\"\"\n\"/**"                  ours  15.3x   124 ms   Prism  15.8x   114 ms
"AB\"\"\"\n\"/**"                        ours  14.3x    87 ms   Prism  14.1x    86 ms
```

Before the cascade pieces were added it found 0 of 811. Before the number fix the search
found `3d` (and `2f`, `10L`, …) repeated: a long word of numbers is one number at a time, each
from a new fragment, and the number matcher skipped the whole word before testing its first
digit (ours 16x, 148 ms at 16k; Prism linear). It tests first now.

Hand probes (pairs of openers: `"""\n`, `"`, `'`, `/*`, `//`, `/**`, `\`; chains of names; and
inside doc comments `{@code`, `<pre>`, `<code>`, `*\n`, `@see`, `@param <T`, `<a href="`, …),
4k → 16k characters, best of 3.

Prism is quadratic where ours is linear (cases in `test/parity/java.test.ts`):

| Input repeated       | ours          | Prism           |
| -------------------- | ------------- | --------------- |
| `"/*`                | 3.6 → 4.3 ms  | 5.1 → 56.4 ms   |
| `"//`                | 1.0 → 2.9 ms  | 3.3 → 47.4 ms   |
| `"'`                 | 2.8 → 3.5 ms  | 4.1 → 32.2 ms   |
| `'/*`                | 0.7 → 2.7 ms  | 3.1 → 45.7 ms   |
| `'//`                | 0.8 → 2.9 ms  | 2.6 → 43.0 ms   |
| `a . `               | 8.2 → 33.2 ms | 9.9 → 158.8 ms  |
| `AB . `              | 7.5 → 27.8 ms | 11.0 → 176.2 ms |
| `/**<pre>x`          | 1.4 → 2.6 ms  | 5.6 → 58.0 ms   |
| `/** <code>x `       | 0.5 → 1.9 ms  | 2.5 → 41.6 ms   |
| `"""\n"//`           | 1.6 → 3.9 ms  | 1.7 → 20.2 ms   |
| `@param <T` in a doc | 4.1 → 16.6 ms | 3.9 → 65.6 ms   |
| `<a href="` in a doc | 3.4 → 12.4 ms | 2.6 → 42.4 ms   |

`a . ` and `AB . ` were quadratic in ours too until the segment chains were memoized: in a
chain of names separated by `.`, each name is a start (a space before it), and each start
walked the chain to its end (and, for class-name[0], back through the capitalised segments).
The lowercase and capital chains are memoized scans (`java-lower-segments`,
`java-upper-segments`); class-name[0]'s backing off is memoized by hand (`java-naming`).

**Prism's own rematch cascade** (quadratic in ours, worse in Prism; tokens tested in
`test/parity/java.test.ts`): a string (or char) swallows the text block found before it, the
rematch finds the next text block, the next string swallows it, and so on. The engine runs
Prism's algorithm step for step, so the number of matcher calls grows quadratically (160k →
2.56M calls for `"""\n"` with text blocks and strings alone, 4k → 16k):

| Input repeated     | ours         | Prism          |
| ------------------ | ------------ | -------------- |
| `"""\n"`           | 64 → 1094 ms | 266 → 12499 ms |
| `"""\n'"`          | 45 → 793 ms  | 179 → 8593 ms  |
| `"'"""\n`          | 36 → 612 ms  | 181 → 8573 ms  |
| `"""\n"'`          | 36 → 620 ms  | 178 → 8892 ms  |
| `"""\n" `          | 60 → 1087 ms | 316 → 12789 ms |
| `"""\r\n"`         | 87 → 1510 ms | 430 → 14051 ms |
| `"""\n"*/`         | 29 → 422 ms  | 167 → 8991 ms  |
| `"""\n"/** <pre>x` | 63 → 1060 ms | 420 → 24671 ms |

With a doc comment in the cascade, Prism is quadratic for a second reason: the doc comment (not
greedy, the first token type) runs to the end of the text, a later text block or string swallows
it, the rematch makes the next doc comment, again to the end of the text, and its javadoc is
tokenized again each time. Tokenizing a suffix of the text again is Prism's algorithm, so ours is
quadratic there too, as fast as Prism (tokens tested in `test/parity/java.test.ts`). Timings from
one run on a busy machine, as are the last four rows above (in it, `"""\n"` took 49 → 866 ms,
Prism 233 → 11548 ms), 4k → 16k, best of 3:

| Input repeated       | ours        | Prism       |
| -------------------- | ----------- | ----------- |
| `"""\n"/**`          | 25 → 232 ms | 20 → 219 ms |
| `"""\n"/**{@code a ` | 29 → 461 ms | 27 → 548 ms |
| `"""\n"/** @see Ab.` | 49 → 838 ms | 46 → 745 ms |
| `"/**"""\n`          | 16 → 225 ms | 15 → 218 ms |

These were 2.5x slower than Prism (`"""\n"/**`: ours 18 → 279 ms, Prism 8.6 → 111 ms in
the reviewer's run): javadoc's `parameter` (javadoclike's, in `typescript.ts`) tried every
position of the doc comment through `search`; it jumps from one line start to the next now
(80% of the time before, the same tokens).

`scripts/growth.ts` repeats pieces and random pairs and triples of them: with about 450 pieces,
a text block opener next to a lone `"` almost never came up, so it found none of these. The
pieces `"""\n"` and `"""\n"/**` are there for it now (it reports them and the
combinations they start: REVIEW, these cascades).

## Speed

`scripts/check-language.ts java` (169 corpus files, 1.27 MB):

```
{"language":"java","files":169,"chars":1271338,"coldMs":{"ours":127.7,"prism":73.5},"warmMs":{"ours":73.7,"prism":45.3},"warmRatio":1.63}
```

Within 2x of Prism warm. Not profiled further.

## For the reviewer

- `src/languages/typescript.ts`: `javadocParameter` is now exported (one word), so javadoc reuses
  javadoclike's `parameter` matcher instead of a copy.
  It also jumps from one line start to the next instead of trying every position (see Growth:
  same tokens, TypeScript's suite passes; a planted `\n`-only jump fails both suites).
- javadoc is built in `java.ts` and not registered as a language (see above). A later `javadoc`
  module would register `javadoc` from here; Java's suite would then stop at it (its patterns
  would need that language's suite).
- The corpus is mostly Flutter's Android embedding sources and a few Ruby gems' JNI glue from
  `/nix/store` (some with javadoc, `{@code}` and `<pre>` sections), plus a couple from `~`.
