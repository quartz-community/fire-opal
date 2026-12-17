# haxe

`src/languages/haxe.ts` is prism-haxe.js as Obsidian loads it. It extends clike, replaces
clike's `string`, `class-name` (two patterns), `keyword`, `function` and `operator`, inserts
`string-interpolation` before `string`, `regex` before `class-name`, and `preprocessor`,
`metadata` and `reification` before `keyword`. No other component modifies it, and it has no
hook. Prism knows it only as `haxe`.

The effective grammar (`scripts/dump-grammar.ts haxe 3`) differs from prism-haxe.js in one place:
`regex-source` has `inside: Prism.languages.regex`, but Obsidian loads `regex` after `haxe`, so
that is `undefined` when the grammar is built and `regex-source` has no inside grammar (only its
alias `language-regex`). `haxe.ts` leaves the inside out.

## Reused from clike

`comment[0]`, `comment[1]`, `boolean[0]`, `number[0]` and `punctuation[0]` are clike's regexes
unchanged, so `haxe.ts` uses `clikeMatchers` for them. Haxe's inside grammars
(`string-interpolation`'s, `interpolation`'s, `regex`'s) are its own: no shared grammar object to
check. The interpolation's `expression` is Haxe itself (the suite stops there). No other file
changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **Strings** (both greedy): `'…'` (`string-interpolation`) and `"…"` (`string`) span lines; a
  backslash escapes any character, a line break included. A backslash as the last character
  fails the string. Strings don't nest: `'${"a"}'` is fine, but `'${'x'}'` is the string `'${'`,
  `x` and the string `'}'`.
- **`interpolation`** (lookbehind `(^|[^\\])`): `$` and a word (`$1`, `$_` count, `$é` doesn't),
  or `${…}` with at least one character and no brace inside (`'${}'` and `'${{a}}'` are no
  interpolations). One backslash before the `$` is enough to stop it, an even run doesn't help
  (`'\\$a'` is no interpolation, unlike Dart). The lookbehind character is part of the regex's
  match, so `'$a$b'` gives both (the `a` is the second's lookbehind) but the `$` of the token's
  text is `^` only at the token's start: after `'$a\\`, the fragment `\$b`… has no `^`. The
  punctuation is `^\$\{?|\}$` without the `m` flag.
- **`regex`** (greedy): `~/`, at least one unit, `/`, then `[a-z]*` flags (`~/a/gI` is the regex
  `~/a/g` and the class name `I`). A unit is a character other than `/`, `\`, CR and LF
  (U+2028 and U+2029 are fine) or a backslash and a character that isn't a line terminator (a
  backslash before U+2028 fails the regex). `~//` is no regex. Inside: `regex-flags` is
  `\b[a-z]+$`, `regex-source` is everything between the delimiters (from the start of the text
  only), `regex-delimiter` the `~/` at the start or the last `/`.
- **`class-name[0]`**: a keyword at a word start (no `\b` after it, but `\s+` must follow), any
  spaces (line breaks included), then `[A-Z_]\w*` (`class _x` is one, `class a` isn't).
  **`class-name[1]`**: any word starting with a capital at a word start (`aFoo` isn't one).
- **`preprocessor`** (alias `property`): `#else`, `#elseif`, `#end`, `#if`, each needing a `\b`
  after it (`#elseif` fails `else` and backtracks to `elseif`; `#endif` is none), then the rest of
  the line (`.*`: U+2028 ends it).
- **`metadata`** (alias `symbol`): `@`, an optional `:`, then `[\w.]+` (`@:` alone is none, `@.`
  is one).
- **`reification`** (alias `important`): `$` and a word, or a `$` alone before `{`.
- **`keyword`**: `this` always (`this.x`); every other keyword not before a `.` (`haxe.macro.Expr`:
  `macro` is no keyword there, `null.x` neither).
- **`function`** (greedy, `i` flag): a word starting with a letter or `_` (ASCII only: the `i`
  flag without `u` doesn't fold `ſ` or `K` into ASCII), then optional spaces, an optional
  `<…>` with no angle bracket inside and spaces, and `(`. `f<A<B>>(` is no function (the inner
  `<`), `f<(>(` is. Capitalised names are already class names, so tokens never show the `i` flag;
  the matcher test does.
- **`operator`**: `...`, `++`, `--`, `&&`, `||`, `->`, `=>`, then `<`, `<<`, `>` up to `>>>`
  and `[-+*/%!=&|^]`, each with an optional `=`, then `?`, `:` and `~`. `..` is no operator (two
  punctuation `.`), `===` is `==` and `=`, `>>>>` is `>>>` and `>`.

## Planted bugs

Each bug was planted alone in a copy of `haxe.ts`, then the suite (`test/parity/haxe.test.ts`)
was run and the file restored from the copy (`cp`). All six were caught on the first run:

| Bug                                                                                  | Caught by                                                               |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| preprocessor: no backtracking to `elseif` after `else` fails its `\b` (backtracking) | `preprocessor[0]`, random tokens (random, whitespace, long), real files |
| interpolation: the lookbehind character may be before `from` (lookbehind edge)       | `string-interpolation[0] > interpolation[0]`                            |
| regex: a backslash escapes U+2028 and U+2029 (escape rule, line terminators)         | `regex[0]`, random tokens (random, whitespace, long)                    |
| function: `[a-z_]` without the `i` flag (case folding)                               | `function[0]`                                                           |
| preprocessor: `.*` stops only at CR and LF (line terminators)                        | `preprocessor[0]`, random tokens (random, whitespace, long)             |
| keyword: no `(?!\.)` (lookahead)                                                     | `keyword[0]`, random tokens (random, whitespace, long), real files      |

Two are caught only by the matcher tests, and can't be caught by tokens: the lookbehind edge (the
engine's non-greedy patterns always start at 0 in their fragment, as in Dart), and the case
folding (a word starting with a capital at a word start is a `class-name[1]` token before
`function` runs, so a greedy `function` match there starts inside a token and is dropped; a
capital after a word character, as in `gFoo(` after a regex's flags, has no `\b`).

An independent review planted six more. Four were caught (`regex-flags` without its `\b`, and
`interpolation-punctuation`'s `\}$` with the `m` flag, only by the matcher tests, as neither can
show in tokens; a keyword length limit that drops `implements`; a backslash that doesn't escape
U+2029 in apostrophe strings). Two survived:

- **One memo for both quote kinds** in `bodyClose` (`haxe-q` for `haxe-dq` and `haxe-sq`). Not
  equivalent: the body scans memoize positions only after 64 steps in texts of 256 characters or
  more, and no piece had that many escapes, so the two kinds' scans never met. `"`, 80 `\x`, `'`,
  100 `\x`, `"`, `'` gives a string to the final apostrophe under the plant (the double-quoted scan
  reads the apostrophe scan's memo), and Prism ends it at the double quote. The pieces now have
  that text, its mirror (quotes swapped) and a run of 70 escapes; with them the plant fails the
  random, other-whitespace and long token tests.
- **`regex` and `function` sharing one memo** (`haxe-function` in `regex`). Equivalent: the regex
  search memoizes positions right after the `~` of a `~/`, the function search memoizes word ends,
  which always follow a word character, so their keys never meet.

## Growth

`check-language.ts`'s growth search flagged 5 of its 680 inputs (6 of 683 after more pieces); probes by hand (units mixing
quotes, `~/`, comment openers, unclosed constructs) found the rest. All flagged inputs are rematch cascades that are superlinear in Prism too: in the final
run, `/**/~/"/` (below), `~/"/` alone, and four random pairs and triples that contain `~/"/`
(`<<=x~/a/~/"/`, `~/"/class` LF `B.5`, `~/"/#elsexclassB`, and one with a whole statement),
ours 13x to 17.5x for 4x the text, Prism 27x to 59x at 10 to 35 times our time.

After the review's pieces (686 inputs) it flagged 3: `~/"/` (ours 17.3x, 1,380 ms; Prism 50x,
48,851 ms), `<<=~/"/~ /a/` (ours 16.5x, 158 ms; Prism 47x, 4,781 ms) and `/*/x~/a/` (ours 18.5x,
274 ms; Prism 17x, 176 ms). The last is clike's block comment family: each unit's `/*` closes at
the next unit's `/*/`, swallowing a regex, and the rematch cascades to the end of the text, so it
is as steep as Prism, at 1.6x Prism's time (the comment family's range below). Its tokens are
Prism's (`CASCADES`).

Prism's own rematch cascades: superlinear in Prism and in ours. Times at 4k and 16k characters
(built package, best of three), tokens equal at 1, 2, 5 and 300 repetitions (`CASCADES` in
`test/parity/haxe.test.ts`, no timing test):

| Family                                                          | Unit repeated                   | Ours 4k → 16k  | Prism 4k → 16k  |
| --------------------------------------------------------------- | ------------------------------- | -------------- | --------------- |
| a string of one kind swallows a string of the other             | `'"`                            | 103 → 3,208 ms | 608 → 28,082 ms |
|                                                                 | `"'`                            | 109 → 3,280 ms | 595 → 29,434 ms |
| a regex swallows a string that reaches into the next unit       | `~/"/`                          | 52 → 977 ms    | 706 → 40,483 ms |
|                                                                 | `"~/`                           | 45 → 605 ms    | 384 → 24,564 ms |
|                                                                 | `~/"`                           | 38 → 647 ms    | 384 → 20,548 ms |
|                                                                 | `~/'`                           | 43 → 1,115 ms  | 316 → 15,747 ms |
|                                                                 | `'~/`                           | 46 → 1,135 ms  | 353 → 17,743 ms |
|                                                                 | `~/'/~/"/`                      | 122 → 2,950 ms | (not timed)     |
| a string swallows a line comment that swallowed a string        | `'//"`                          | 173 → 1,349 ms | 531 → 22,687 ms |
| a string swallows a block comment ending in the next unit       | `'/*/*`                         | 10.9 → 155 ms  | 9.9 → 141 ms    |
|                                                                 | `"/*/*`                         | 13.1 → 172 ms  | 14.6 → 173 ms   |
| a string swallows a line comment that swallowed a block one     | `*/"//`                         | 10.7 → 173 ms  | 6.3 → 114 ms    |
| a line comment swallows a block comment (clike's)               | `//*/` LF                       | 31.4 → 540 ms  | 25.9 → 389 ms   |
|                                                                 | `*/` LF `//`                    | 33.1 → 531 ms  | 21.8 → 376 ms   |
| comments and regexes (U+2028 is a regex character, not a break) | `~/a` LF `b/~/a` U+2028 `b//*/` | 12.7 → 77 ms   | 5.1 → 65 ms     |

Mixed openers fall in the same families (a string of one kind swallows the other; a block comment
or a regex before strings): tokens equal (also `CASCADES`), superlinear in both, ours faster.
Times at 2k, 4k and 16k characters (the review's run):

| Unit repeated | Ours 2k → 4k → 16k  | Prism 2k → 4k → 16k     |
| ------------- | ------------------- | ----------------------- |
| `'''"`        | 34 → 89 → 3,511 ms  | 91 → 552 → 39,541 ms    |
| `'$"`         | 28 → 189 → 5,462 ms | 131 → 819 → 37,826 ms   |
| `'${~/"/}`    | 41 → 103 → 3,715 ms | 248 → 1,216 → 48,226 ms |
| `/**/'"`      | 36 → 74 → 954 ms    | 54 → 177 → 7,962 ms     |
| `/**/~/'"`    | 36 → 234 → 5,663 ms | 67 → 465 → 22,359 ms    |

Linear to 256k characters (probed by hand in the review): `#if '`, `//'` LF `"`, `f('`, `f<'`,
`a '`, `a "`, `f<"`, `#if x` LF `'`.

Worse still, cubic in Prism (8x to 9x for twice the text) and in ours: a block comment before a
regex that swallows a string, `/**/~/"/` and `/**/~/'/` repeated (also `CASCADES`). Times at 1k,
2k and 4k characters: `/**/~/"/` ours 36 → 254 → 2,251 ms, Prism 20 → 174 → 1,435 ms;
`/**/~/'/` ours 31 → 261 → 2,435 ms, Prism 21 → 181 → 3,027 ms. The growth search timed
`/**/~/"/` at 16k characters: ours 175 s, Prism 82 s (80x and 54x for 4x the text; the final run: 168 s and 87 s, 68x
and 65x). That is the
worst ratio to Prism seen (1.5x to 2.1x); the profile is the engine's own loop (`matchGrammar`
walking the token list in each rematch) and clike's comment searches, not Haxe's matchers. Without
the regex (`/**/"/`) it is linear.

The first nine are worse than quadratic in Prism (20x to 60x for 4x the text) and 1.2x to 3x
less steep in ours, at a tenth to a fortieth of Prism's time; a profile of `'"` at 16k
characters spends it in the engine (`matchGrammar`, `removeRange`) and the garbage collector, not
in the matchers. The clike families are the ones `docs/languages/dart.md` records, at 1.0x to
1.6x Prism's time. The engine follows Prism's algorithm step for step; a fix would need a
single-pass stage that reproduces the cascades' result.

Prism is quadratic and ours is linear for these (16k → 64k characters). They are
`growth("haxe", …)` cases:

| Unit repeated | Why Prism is quadratic                                                  | Ours 16k → 64k | Prism 16k → 64k |
| ------------- | ----------------------------------------------------------------------- | -------------- | --------------- |
| `'\`          | every apostrophe's body runs to the end of the text (all later escaped) | 2.1 → 8.3 ms   | 70 → 1,168 ms   |
| `"\`          | the same, with quotes                                                   | 1.8 → 8.3 ms   | 72 → 1,156 ms   |
| `'$a\`        | the same, with interpolations                                           | 5.4 → 12.3 ms  | 57 → 891 ms     |
| `'/*`         | each string swallows a comment; the rematch searches comments again     | 4.9 → 23.3 ms  | 39 → 623 ms     |
| `"//`         | the same, with line comments                                            | 4.8 → 15.5 ms  | 46 → 696 ms     |

How it stays linear: the comment scans are clike's lookups. Both strings find their quote with
`nextOccurrence`; the body is memoized on the whole text, one memo per quote kind (`haxe-sq`,
`haxe-dq`), and a quote that starts no string ends the search (every later quote is an escaped
character in its body, so its own body is the same scan's rest and fails too). `regex` and
`function` are greedy and searched again after every match (and from every fragment after a match
that lands inside a token), so their whole search from a position is memoized on the text
(`haxe-regex`, `haxe-function`); `function` finds the `<` and `>` of its lookahead with
`nextOccurrence`. The other patterns aren't greedy and scan each fragment once. Probes with `f <`,
`f< `, `a<b>`, `f<a(`, `~/\`, `~/a` LF, `$'`, `'${a`, `a ""`, `"f(" a` and `x "~/a/"` repeated
grow linearly to 256k characters.

## Speed

`check-language.ts` on the 237 corpus files (825k characters: RosettaCode, GitHub and Prism's
fixtures, all under `.corpus/`; no Haxe files on this machine, so `test/corpus/haxe.txt` doesn't
exist, and the gate's label "237 real files (test/corpus/haxe.txt)" is the script's generic one):
warm, ours 53.0 ms against Prism's 36.7 ms (1.45x); cold 112 ms against 63.2 ms (an earlier
run: 47.7 against 31.8 ms warm, 1.50x). Within the
2x the recipe asks for.

A first version stepped the memoized `function` search and the string bodies one character at a
time (a closure call per character: 2.19x Prism's warm time); they now step a word, or a run to
the next quote or backslash, at a time.

## For a reviewer

- The early exit in `quoted` (a quote that starts no string means no later quote does) is the
  one argument beyond the regex itself: it is in the comment there, and the random and long inputs
  (unclosed strings with escapes) exercise it.
- `functionName` and `regex` memoize the result of a whole search from a position (the first match
  at or after it), not a body scan. That is valid because both are greedy (they always get the
  whole text) and their first match from a position doesn't depend on where the search began.
