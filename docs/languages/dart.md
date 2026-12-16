# dart

`src/languages/dart.ts` is prism-dart.js as Obsidian loads it. It extends clike, replaces
clike's `class-name` (two patterns), `keyword` (two patterns) and `operator`, inserts
`string-literal` before `string`, and `metadata` and `generics` before `class-name`. No other
component modifies it, and it has no hook. Prism knows it only as `dart`.

The effective grammar (`scripts/dump-grammar.ts dart 3`) has one oddity: `insertBefore('dart',
'string', { 'string-literal': …, 'string': undefined })` leaves the key `string` in the grammar
with the value `undefined`. Prism's tokenizer skips it (`!grammar[token]`), so `dart.ts` leaves
it out. `scripts/dump-grammar.ts` crashes on that key (it reads `.pattern` of `undefined`); I
dumped the grammar with a local copy that prints `UNDEFINED` there and did not change the script.

## Reused from clike

`comment[0]`, `comment[1]`, `boolean[0]`, `function[0]`, `number[0]` and `punctuation[0]` are
clike's regexes unchanged, so `dart.ts` uses `clikeMatchers` for them. Dart's inside grammars
(`string-literal`'s, `interpolation`'s, `generics`' and the class names' `namespace`) are its own:
there is no shared grammar object to check. The interpolation's `expression` is Dart itself (the
suite stops there). Inside `generics`, `class-name` and `keyword` are the same pattern objects as
the top level's (as in prism-dart.js). No other file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`string-literal`** (greedy): `r?` then a triple-quoted string (lazy: the first triple quote
  of its kind closes it) or a one-line string. The `r` is only taken when the string after it
  matches. Raw strings still get `interpolation` tokens (`r'$x'`), and backslashes still escape.
  A one-line string's body is `\\.` (a backslash and any character but a line terminator: a
  backslash before U+2028 fails the string) or a character other than the quote, a backslash,
  CR or LF (a bare U+2028 is fine). `(?!\2)` after the closing quote: `'a''` is no string from
  the first quote (the body stops at the second `'` and a third follows), so the `''` after `a`
  is the string. An unclosed `"""` fails, and so does its empty `""` (the third quote follows),
  and the search moves on to the second quote.
- Strings don't nest: `"a ${"b"} c"` is the string `"a ${"`, `b`, and the string `"} c"`.
- **`interpolation`**: `$` and a word (`\w+`: `$1` and `$_` are interpolations, `$é` is not), or
  `${…}` whose body holds no brace except `{…}` pairs with no brace inside (`'${{a}{b}}'`
  interpolates, `'${{{}}}'` doesn't). The `$` needs an even run of backslashes before it, counted
  to the start of the token's text (`'\\$a'` interpolates, `'\$a'` doesn't). Its punctuation is
  `^\$\{?|\}$` without the `m` flag, as in Kotlin.
- **`generics`**: `<…>` nested up to four levels deep, holding only `[\w\s,.&?]` and nested
  brackets. `<A<B<C<D>>>>` is one token, `<A<B<C<D<E>>>>>` is no token at its first `<` (the
  search moves on to the second). `<A(B)>` and `<A:B>` are no generics (`(`, `)` and `:` are in
  the inside punctuation but not in the outer class). A line break is allowed (`\s`).
- **`class-name[0]`** (lookbehind `(^|[^\w.])`): a package prefix of lower-case words, then
  capitalised words, each followed by `.` (with spaces around it, line breaks included), then
  `[A-Z](?:[\d_A-Z]*[a-z]\w*)?\b`. That name needs a lower-case letter after its leading run of
  capitals, digits and `_`, or it is a single capital: `FOO`, `F_` and `FOO1` are no class
  names, `F`, `Foo`, `FOOb` are. Backtracking tries the name at each capitalised prefix word, the
  last first: `Foo.bar` is the class name `Foo`. After a start fails, every later start on its
  prefix fails too (the prefix leaves the same name positions, or fewer), so the matcher moves on
  to where the prefix stopped, which is a start of its own: in `A . b . C`, `A` is a class name,
  then (in the next fragment) `b . C` is one with the namespace `b .`.
- **`class-name[1]`** (variables and parameters): the same prefix, then a capitalised word
  followed by spaces, a word, optional spaces and one of `;,=()`: `FOO x;` gives `FOO`. Only the
  last prefix position can match (any earlier one is followed by a `.`).
- **`namespace`** (inside both class names): `^[a-z]…` without the `m` flag, so only a class name
  that starts with a lower-case package gets one; the trailing `.` (after spaces) is part of it.
- **`keyword[0]`** `\b(?:async|sync|yield)\*`: the `*` right after the word (`async *` is the
  keyword `async` and the operator `*`).
- **`operator`**: `is!` needs `\b` only before it (`is!x` is `is!`), `as` and `is` are whole
  words. `~/`, `~/=` and `~` alone; `??` is `?` twice, `>>>` is `>>` then `>`, `===` is `==` then
  `=`, `=>` is `=` then `>`.
- **`metadata`** (`@\w+`, alias `function`): no `\b` before the `@` (`a@b` gives `@b`).

## Planted bugs

Each bug was planted alone in a copy of `dart.ts`, then the suite (`test/parity/dart.test.ts`)
was run and the file restored from the copy (`cp`):

| Bug                                                                                     | Caught by                                                                 |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| class-name[0]: the name tried only at the last prefix position (backtracking)           | both `class-name[0]` matchers, random tokens (all kinds), files           |
| interpolation: the lookbehind may start one character before `from` (lookbehind edge)   | `string-literal[0] > interpolation[0]`                                    |
| string: a backslash escapes U+2028 (escape rule, line terminator)                       | `string-literal[0]`, random tokens (all kinds)                            |
| namespace: `[a-z]` folds case (case folding without `i`)                                | `generics[0] > class-name[0] > namespace[0]`, random tokens, files        |
| string: no `(?!\2)` after the closing quote (lookahead)                                 | `string-literal[0]`, random tokens (all kinds), files                     |
| generics: five levels of nesting instead of four                                        | `generics[0]`, random tokens (all kinds)                                  |
| class-name: a `.` accepted as the lookbehind character                                  | all three `class-name` matchers, random tokens (all kinds), files         |
| class-name: after a failed start, skip past the prefix's last position (my first draft) | all three `class-name` matchers, random tokens (random, long, whitespace) |

A review planted two more:

| Bug                                                                                                     | Caught by                                                     |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| string: a backslash before U+2029 continues the one-line string (only LF, CR and U+2028 stop it)        | `string-literal[0]`, random tokens (random, whitespace, long) |
| interpolation: the `^` alternative only with no backslashes before the `$` (`'$a\\$b'`, the second `$`) | random tokens (random, whitespace, long), files               |

The first survived the suite until pieces with a backslash before U+2029 and U+2028 (and CR)
inside a string that closes on the same line were added (`'\<U+2029>'`, `"a\<U+2029>b"`). The
second was caught only by the real files (which are skipped when `/nix/store` lacks them) until
pieces with an even run of backslashes right after an interpolation were added (`'$a\\$b'`,
`'${a}\\${b}'`): that run starts the fragment the next interpolation is searched in, so the
lookbehind takes `^`. The matcher test doesn't catch it: in a whole text such a run never
reaches the start. The original eight were caught on the first run. The lookbehind-edge bug in
`interpolation` is caught only by the matcher test: the engine's non-greedy patterns always start
at 0 in their fragment, so tokens can't show it.

## Growth

`check-language.ts`'s growth search flagged none of its 729 inputs. A search by hand over all
pairs of 23 atoms (quotes, triple quotes, `r`, comment openers and closers, LF, backslashes,
`${`, braces, `$`, `<`, `>`, letters, space, `.`, `@`, `(`, `;`) and all such pairs followed by
one of 9 openers (5,192 units, ours only, 4k to 16k characters) flagged 21, all of them the
rematch cascades below. Probes by hand (units that mix openers of different greedy kinds) found
the rest.

Prism's own rematch cascades: quadratic in Prism and in ours. Times at 4k and 16k characters
(built package, best of three), tokens equal at 1, 2, 5 and 300 repetitions (`CASCADES` in
`test/parity/dart.test.ts`, no timing test):

| Family                                                      | Unit repeated | Ours 4k → 16k | Prism 4k → 16k |
| ----------------------------------------------------------- | ------------- | ------------- | -------------- |
| a line comment swallows a block comment (clike's)           | `*/` LF `//`  | 27.5 → 482 ms | 21.3 → 344 ms  |
|                                                             | `//*/` LF     | 26.3 → 469 ms | 20.4 → 342 ms  |
| a string swallows a block comment ending in the next unit   | `"/*/*`       | 9.2 → 156 ms  | 11.1 → 125 ms  |
|                                                             | `'/*/*`       | 8.4 → 148 ms  | 7.8 → 130 ms   |
|                                                             | `"""/*/*`     | 4.3 → 77 ms   | 4.5 → 67 ms    |
|                                                             | `/*"/*`       | 8.8 → 147 ms  | 7.9 → 123 ms   |
|                                                             | `/*'/*`       | 8.1 → 146 ms  | 8.0 → 133 ms   |
|                                                             | `/*/*"`       | 8.4 → 149 ms  | 7.7 → 122 ms   |
|                                                             | `*/*/"`       | 9.8 → 164 ms  | 9.3 → 122 ms   |
|                                                             | `'/*/"`       | 8.6 → 147 ms  | 8.1 → 129 ms   |
|                                                             | `"/*/"` LF    | 17.8 → 302 ms | 15.9 → 253 ms  |
| a string swallows a line comment that swallowed a block one | `*/"//`       | 9.8 → 162 ms  | 6.3 → 104 ms   |
|                                                             | `*/'''//`     | 4.8 → 83 ms   | 3.3 → 56 ms    |
|                                                             | `"//*/` LF    | 18.2 → 326 ms | 14.5 → 239 ms  |

At 64k characters (an earlier run): `//*/` LF 10.3 s against Prism's 7.7 s, `"/*/"` LF 8.2 s
against 4.8 s (1.7x, the worst ratio seen), `'/*/"` 3.2 s against 2.6 s. These are the cascades
`docs/languages/clike.md` and `docs/languages/kotlin.md` record: a greedy match swallows a token
that ends inside the next unit, the rest of the swallowed token is plain text again, and the
rematch finds a token there that reaches into the unit after, to the end of the text. The engine
follows Prism's algorithm step for step, so it is as quadratic as Prism, at 1.0x to 1.7x Prism's
time. A fix would need a single-pass stage that reproduces the cascades' result.

Prism is quadratic and ours is linear for these (16k → 64k characters). They are
`growth("dart", …)` cases:

| Unit repeated | Why Prism is quadratic                                                  | Ours 16k → 64k | Prism 16k → 64k |
| ------------- | ----------------------------------------------------------------------- | -------------- | --------------- |
| `a . `        | `class-name`'s regex runs the package prefix to the end at every word   | 1.4 → 7.3 ms   | 192 → 2,575 ms  |
| `'\`          | every apostrophe's body runs to the end of the line (all later escaped) | 4.1 → 15.7 ms  | 158 → 2,552 ms  |
| `"/*`         | each string swallows a comment; the rematch searches comments again     | 4.1 → 18.0 ms  | 50 → 667 ms     |
| `'//`         | the same, with line comments                                            | 5.6 → 20.3 ms  | 43 → 607 ms     |
| `"//'`        | the same                                                                | 3.6 → 15.1 ms  | 40 → 566 ms     |
| `'''/*`       | the same, with triple-quoted strings                                    | 2.1 → 13.5 ms  | 25 → 365 ms     |
| `"""//`       | the same                                                                | 2.2 → 11.5 ms  | 20 → 316 ms     |

Also linear and quadratic in Prism: `r'/*` (ours 2.8 → 18.4 ms, Prism 34 → 525 ms),
`/*"*/"` (6.2 → 17.5 ms, Prism 17 → 327 ms) and `'${"/*` (3.5 → 10.4 ms, Prism 28 → 434 ms).

How it stays linear: the comment scans are clike's lookups (`nextBlockClose`, `nextLineEnd`).
`string-literal` is greedy, so it finds quotes with `nextOccurrence`; a one-line string's body is
memoized on the whole text, one memo per quote kind (`dart-dq`, `dart-sq`); a triple-quoted
string's close is a `nextOccurrence` lookup. `class-name` moves past a failed package prefix
instead of starting again at each of its words. Interpolations, `generics` and `metadata` aren't
greedy and scan forward from each start at most to the next brace or to the next character they
can't take; probes with long strings full of `${`, `{…}`, `$` and backslashes, and with `<a>`,
`< <a>` and `<<<<` repeated, grow linearly to 256k characters.

## Speed

`check-language.ts` on the 240 corpus files (1.81 M characters, `test/corpus/dart.txt`: Flutter,
the Dart SDK and 107 pub packages from `/nix/store`): warm, ours 86.3 ms against Prism's 63.4 ms
(1.36x); cold 142.1 ms against 102.9 ms. Within the 2x the recipe asks for; I did not profile
further.

## For a reviewer

- The `class-name` skip after a failed start is the one non-obvious matcher logic: the argument
  is in the comment on `className` in `dart.ts`, and a planted bug that skipped one position too
  far was caught.
- `generics` recurses at most four levels (`angleEnd`), so it cannot overflow the stack.
