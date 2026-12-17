# javadoc

`src/languages/javadoc.ts`: prism-javadoc.js over prism-javadoclike.js, as Obsidian loads them
(after markup and Java). `Prism.languages.javadoc` is one object: the grammar Java's
`doc-comment` embeds (`inside: { rest: javadoc }`, via `javadoclike.addSupport('java', …)`) and
the grammar of a `javadoc` fence. So the module registers Java's `javadoc` grammar object
(already exported by `src/languages/java.ts`, where it is built together with Java because each
contains the other) and adds no matcher of its own. No component modifies it after Java, and it
has no hook. Effective grammar (`scripts/dump-grammar.ts javadoc 3`):

```
parameter[0]      /(^[\t ]*(?:\/{3}|\*|\/\*\*)\s*@(?:arg|arguments|param)\s+)\w+/m  lookbehind
reference[0]      /(@(?:exception|link|linkplain|see|throws|value)\s+(?:\*\s*)?)(?:(?:\b[a-zA-Z]\w+\s*\.\s*)*\b[A-Z]\w*(?:\s*#…)?|#\s*\w+(?:\s*\([^()]*\))?)/  lookbehind
                  inside: function, field, namespace (punctuation), class-name, keyword (Java's), punctuation
class-name[0]     /(@param\s+)<[A-Z]\w*>/  lookbehind, inside: punctuation
code-section[0]   /(\{@code\s+(?!\s))(?:[^\s{}]|\s+(?![\s}])|\{…4 levels…\})+(?=\s*\})/  lookbehind
                  inside: code (/(^(?:[\t ]*(?:\*\s*)*))[^*\s].*$/m, alias language-java, inside Java)
code-section[1]   /(<(code|pre|tt)>(?!<code>)\s*)\S(?:\S|\s+\S)*?(?=\s*<\/\2>)/  lookbehind
                  inside: line (same pattern as code) → tag, entity (markup's), code (/.+/, Java)
tag[0]            markup's tag (greedy)
entity[0..1]      markup's entities
keyword[0]        /(^[\t ]*(?:\/{3}|\*|\/\*\*)\s*|\{)@[a-z][a-zA-Z-]+\b/m  lookbehind
punctuation[0]    /[{}]/
```

## Shared grammar

Registering `javadoc` makes Java's `doc-comment` `rest` a language of its own, so the parity
suite now tests javadoc's inner grammars (reference's, class-name's, both code sections') in
this suite, not in Java's: the suite stops at another language, and `rest: javadoc` is one now.
`tag` and `entity` are markup's pattern objects ("inside, Prism has markup's tag[0]" passes),
and `code` sections stop at Java (its own suite). Java's, Scala's (its `scaladoc` copy),
Processing's and Groovy's suites pass unchanged with javadoc registered.

**Shared files changed**: none in `src/` beyond `registry.ts` (generated). `java.ts` already
exported `javadoc`; nothing in it changed. `docs/languages/java.md` said javadoc fences were
not registered: that sentence is updated.

## Prism quirks reproduced

All of these are in `java.ts` (see `docs/languages/java.md` for Java's side); as a fence, they
apply to the whole text rather than a doc comment's:

- `parameter` and `keyword` (`m`): the line start may be followed by `///`, `*` or `/**`, or
  nothing; `\s*` crosses line breaks (`*\n@param x` gives `x`), `{@tag` works anywhere.
- `reference`: names before the class name need two or more characters, and the reference
  must start right after the tag: `@see a.B` has no reference at all, `@see ab.B` is namespace
  `ab.` and class `B`. When no capitalised name follows the dotted chain, the regex gives
  segments back to the last capitalised one (`@see Aa.bb.cc` gives `Aa`). `(?:\*\s*)?` lets the
  reference skip a leading `*` (a continuation line).
- `{@code …}`: the body is `[^\s{}]`, whitespace not followed by more whitespace or `}`, or
  braces nested four levels deep; a fifth level ends the body before it (and then `(?=\s*\})`
  usually fails: no section). `{@code` must be followed by whitespace.
- `<code>`/`<pre>`/`<tt>`: lazy to the first matching close tag, whitespace before it left out;
  `(?!<code>)` only right after the open tag (`<pre> <code>x</code>` is a section).
- The code line pattern skips `*`s and whitespace across lines (`(?:\*\s*)*`), so a line of only
  `*` passes on to the next line.

## Planted bugs

Each was planted alone in `java.ts` (copy saved first, restored with `cp`), and the javadoc
suite run. All were caught:

| Bug                                                                                     | Caught by                                                                 |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| backtracking: `reference` doesn't give segments back to the last capitalised one        | `reference[0]`, random tokens (plain, other whitespace, long), real files |
| lookbehind edge: `@param<T>` (no whitespace) accepted by `class-name`                   | `class-name[0]`, random tokens (all three)                                |
| nesting rule: a fifth level of braces accepted in `{@code …}`                           | `code-section[0]`, random tokens (all three)                              |
| line terminators: `/.+/` in `<pre>` lines stops only at `\n` (not `\r`, U+2028, U+2029) | `code-section[1] > line[0] > code[0]`                                     |

The last is caught by the matcher test only: `/.+/` runs on a `line` token, which ends at its
line's end (`.*$`), so it never sees a line terminator and the tokens agree.

## Growth

`scripts/growth.ts javadoc` (621 inputs, pieces and pairs/triples at ~4k and ~16k): none grows
faster than 8x. Repeated units probed by hand (ms, ours = the built package, Prism warm; 256k
ours only):

| Unit          | 16k ours / Prism | 64k ours / Prism | 256k ours |
| ------------- | ---------------- | ---------------- | --------- |
| `<a `         | 12.7 / 261       | 45.6 / 4148      | 158       |
| `<a x=`       | 11.2 / 104       | 50.4 / 1707      | 167       |
| `<a href="`   | 6.3 / 40         | 23.1 / 645       | 147       |
| `<pre>x`      | 6.9 / 94         | 16.2 / 1270      | 59        |
| `@param <T`   | 5.8 / 68         | 22.7 / 1082      | 70        |
| `{@code x }{` | 6.4 / 3.5        | 20.9 / 17.3      | 88        |
| `@see #m(`    | 2.4 / 6.3        | 9.3 / 14.4       | 39        |

Prism is quadratic on unclosed tags and `<pre>`/`<code>`/`<tt>` sections and on `@param <T`
without `>`; ours is linear (Java's memoized scans and `nextOccurrence` jumps). Those inputs
are in `test/parity/javadoc.test.ts` (`growth`). Mixed openers (`<tt>{@code `, `{@code <pre>x`,
`<pre>{@code x `, `<a href="{@code `, `<pre><code>x`, `<pre>a</code>`) are linear here too. No
rematch cascade: `tag` (markup's) is the only greedy pattern.

## Speed

`check-language`: 120 files, 905,201 characters; warm ours 13.3 ms, Prism 11.9 ms (ratio 1.11);
cold 37.8 / 32.1 ms.

## Corpus

No RosettaCode language and no GitHub files listed for javadoc. `test/corpus/javadoc.txt`
lists 114 Java files from this machine that have doc comments (Flutter's Android sources in
the Nix store, gettext, ghostty's cache, and RosettaCode's Java solutions in the main
checkout's `.corpus/`), none of them in `java.txt`; with Prism's fixtures, 120 files. These are
whole Java files, not javadoc alone: a fence would usually hold a doc comment.
