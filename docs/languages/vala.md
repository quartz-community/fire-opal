# Vala

`src/languages/vala.ts`, from `prism-vala.js` as Obsidian loads it: clike extended, no other
component changes it, no hook. Token types in Obsidian's order (`scripts/dump-grammar.ts vala 3`):
clike's two comments (greedy), `raw-string` (greedy, alias `string`) and `template-string`
(greedy; both inserted before `string`), clike's `string` (greedy), four `class-name` patterns
(they replace clike's; each with `punctuation: /\./` inside), `regex` (greedy, inserted before
`keyword`), `keyword` (`i` flag), clike's `boolean`, `function`, `number`, `operator`, clike's
`punctuation`, `constant`.

Inside grammars:

- `template-string`: `interpolation` (`\$(?:\([^)]*\)|[a-zA-Z]\w*)`) with `delimiter`
  (`^\$\(?|\)$`, alias `punctuation`) and `rest: vala` (Prism builds it with `rest:
Prism.languages.vala` before `insertBefore`, which then replaces every reference to the old
  object, so the effective grammar's `rest` is Vala's final grammar: `dump-grammar` shows
  `rest=vala`); then `string` (`[\s\S]+`, JavaScript's `everything`).
- `regex`: `regex-source` (alias `language-regex`) is tokenized as Prism's `regex` language
  (`inside: Prism.languages.regex`: Obsidian loads `regex` before `vala`, so it is defined; our
  `regex` grammar from `src/languages/regex.ts`, tested in its own suite), `regex-delimiter`
  (`^\/` only, unlike JavaScript's `^\/|\/$`: the closing `/` is matched again at the start of
  the `/flags` fragment), `regex-flags`.

Reused matchers: clike's comments, string, boolean and punctuation (`clikeMatchers`),
JavaScript's `regexSource`, `regexFlags` and `everything` (`jsMatchers`; the regexes are the
same). No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`raw-string`** `"""[\s\S]*?"""` and **`template-string`** `@"[\s\S]*?"` (greedy): only the
  first opener can match (a later opener finds no close where an earlier found none). `""""`
  is a raw-string opener at the first `"`; `@"…"` ends at the first `"`, escaped or not
  (`@"a\"b"` is `@"a\"` and then a string).
- **`interpolation`**: `$(` runs to the first `)`, line breaks included; `$(` with no `)` after
  it is nothing (the second alternative needs a letter, `(` isn't one); `$1`, `$_` are nothing.
  `$($x)` gives a `delimiter` for `$(`, then in the fragment `$x)` another `delimiter` for the
  `$` (Prism's `^` is the fragment's start) and one for `)`.
- **`class-name[0]`** `\b[A-Z]\w*(?:\.\w+)*\b(?=(?:\?\s+|\*?\s+\*?)\w)`: a type before a name.
  The regex tries the ends of the dotted parts longest first, but every part's end except the
  last has a `.` after it, where the lookahead fails: only the whole chain can match (`Foo.bar
baz` is a class name, `Foo. x` is not), and when it fails, no start inside the chain matches.
  `Foo* p`, `Foo *p`, `Foo* *p` match; `Foo * *p`, `Foo ** p`, `Foo?x`, `Foo? *x` don't. The spaces are
  `\s` (U+00A0, U+2028 too).
- **`class-name[1]`** `(\[)[A-Z]…`: `[CCode` gives `CCode`; `[ A]` nothing.
- **`class-name[2]`** `class Foo : Bar`: the base, after a whole first chain, `\s*:\s*`; line
  breaks count as spaces. `xclass A : B` has no `\b`.
- **`class-name[3]`**: after `class|enum|interface|new|struct` at a word start and `\s+`, or
  after `catch\s+(` **anywhere** (no `\b` before `catch`: `xcatch (E` is a class name).
  `catch(E` (no space) is nothing.
- **`regex`**: no lookbehind, so any `/` can start one (`a /b/;` is a regex, and so is a
  division whose next `/` on the line is followed by spaces and `,.;})]` or a line end). Items are decided by their
  first character, so the only `/` the body can close at is the end of its run: a class `[…]`
  must close before a line break (a `\` before a \r, \n, U+2028 or U+2029 fails it), `\` takes
  any character but a line terminator, a plain character is anything but `/ \ [ \r \n`
  (U+2028 is fine there). Flags `[imsx]{0,4}`: only all of them can be followed by what the
  lookahead wants (a fifth flag, `/a/imsxi`, fails the match). The lookahead `\s*(?:$|[\r\n,.;})\]])`
  holds when a \r or \n is among the spaces (`\s*` gives them back); U+2028 is only a space
  there (`/a/` U+2028 `x` is no regex).
- **`keyword`** (`i` without `u`): whole words in any ASCII case (`VOID`, `Public`, `Int32`);
  `errordomains` is nothing.
- **`function`** `\b\w+(?=\s*\()`: spaces between the name and `(` (unlike clike's `\(`), line
  breaks too.
- **`number`**: clike's and a suffix `(?:f|u?l?)?` (`i`): `1f`, `2u`, `4ul`, `5UL`, but `6lu` is
  `6l`, `7fu` is `7f`, `1.f`; a hex number never has one (it must end before a non-word
  character). A suffix ends a match inside a word: `3l3l` is two numbers (the rest is a new
  fragment whose start is a `\b`).
- **`operator`**: `...` (but not `..`), `??`, `->`, `=>`; `-=` after `--` and `->` fail.
- **`constant`** `\b[A-Z0-9_]+\b`: a whole word of capitals, digits and `_` (`_X_`, `A1`; `ABc`
  is nothing).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                        | Caught by                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------- |
| `class-name[0]`: the second `\*?` (before the name) dropped (backtracking) | `class-name[0]`, random input (all kinds), real files |
| `class-name[3]`: a `\b` required before `catch` (lookbehind edge)          | `class-name[3]`, random input (all kinds)             |
| regex class: `\` before a line terminator accepted (escape rule)           | `regex[0]`, random input (all kinds)                  |
| regex lookahead: U+2028 taken as a line break (line-terminator rule)       | `regex[0]`, random input (all kinds)                  |
| `keyword` case-sensitive (case folding)                                    | `keyword[0]`, random input (all kinds), real files    |
| regex flags `{0,5}` instead of `{0,4}`                                     | `regex[0]`, random input (all kinds)                  |
| `interpolation`: stop at the first `$(` without `)` (a later `$x` lost)    | `template-string[0] > interpolation[0]`               |
| `number`: suffix `lu` taken (alternative order)                            | `number[0]`, random input (all kinds)                 |

All were caught with the first set of pieces.

## Growth

`check-language`'s growth search found the numbers with a suffix (`3l`, `1f`, `5UL`, `4ul`:
16x for 4x the text, Prism 1x to 4x) and Prism's rematch cascades (below). Times in ms (ours /
Prism, best of 2, same process).

**Fixed** (now in `test/parity/vala.test.ts` as `growth` cases): clike's `number` skips a whole
word before looking at it, which is right for clike (a match ends at a word end) but not with
Vala's suffix: after `3l` the rest of the word is a new fragment, and every match scanned the
rest of the word. Vala's `number` looks at a word's first character first:

| Unit  | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ----- | ------------------- | -------------------- |
| `3l`  | 4.0 / 4.1 / 9.1     | 1.0 / 2.8 / 4.9      |
| `1f`  | 0.6 / 1.7 / 9.2     | 0.2 / 0.8 / 6.0      |
| `5UL` | 0.5 / 1.8 / 6.8     | 0.1 / 0.6 / 2.6      |

(Before: `3l` 480 ms at 16k.)

**Prism quadratic, ours linear** (also `growth` cases): memoized regex body, class and
lookahead scans; `nextOccurrence` for the raw and template strings' closes.

| Unit    | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ------- | ------------------- | -------------------- |
| `/[/`   | 3.1 / 6.9 / 42.3    | 7.0 / 113.7 / 1,827  |
| `/a\`   | 3.0 / 7.0 / 30.8    | 6.0 / 64.7 / 1,042   |
| `"""x"` | 2.4 / 7.4 / 8.4     | 2.4 / 21.6 / 274     |
| `@"x""` | 2.9 / 3.8 / 17.8    | 3.3 / 19.5 / 285     |
| `@"/*`  | 1.8 / 4.7 / 17.6    | 3.1 / 37.5 / 547     |

**Prism's own rematch cascades**: quadratic in both, ours 3x to 15x faster than Prism (whose
regexes rescan on top of the cascade). A raw string `"""…"""` swallows the string or template
string that started inside it, and everything after it is matched again; counting matcher
calls shows the cascade (`"""'` repeated: `raw-string` is called 83,502 times at 4k and
1,334,002 at 16k, each call a table lookup). The engine runs Prism's algorithm step for step, so
these stay quadratic; the tokens are checked in `vala.test.ts` (no timing test):

| Unit                       | Ours 4k / 16k | Prism 4k / 16k |
| -------------------------- | ------------- | -------------- |
| `"""'`                     | 37.6 / 397.5  | 115.0 / 6,009  |
| `"""@"`                    | 38.9 / 750.6  | 210.3 / 12,471 |
| `@""""`                    | 41.2 / 713.5  | 215.7 / 12,243 |
| `@""""a` LF `"b"""`        | 38.2 / 704.2  | 153.7 / 8,409  |
| `""2u@"t"`                 | 20.2 / 299.1  | 82.8 / 4,780   |
| `@"$("""/a/m` CR LF        | 13.4 / 117.8  | 42.9 / 2,302   |
| `@"$(Foo *"""a` LF `"b"""` | 21.1 / 293.1  | 72.3 / 4,065   |
| `"/*/"` (clike's)          | 26.7 / 488.3  | 26.0 / 456.8   |
| `*/*"` (clike's)           | 26.2 / 253.5  | 17.3 / 215.6   |
| `/*/*"` (clike's)          | 10.1 / 166.3  | 8.8 / 144.4    |
| `'//*/` LF (clike's)       | 22.0 / 367.6  | 17.4 / 275.0   |

Other units probed by hand and linear in ours: `"""/*`, `@"$(`, `@"$("`, `""""`, `"""//` LF,
`//"""` LF, `/a/ `, `[/a/]`, `/a/"`, `"/a/;`, `Foo `, `class A : `, `catch (`, `$('`, `"\\`.
The growth search's `@"$@"$abc_1."class A.B` LF `:` LF ` C` (8.1x at 6 ms) is noise: 17.5 /
74.7 ms at 64k / 256k (Prism 7.2 / 55.7).

The growth search's last run reports only the raw-string family (5 of 691 inputs, ours 16x to
21x, Prism 46x to 58x): `@""""a` LF `"b"""`, `"""a` LF `"b"""@"$(`, `@"$("""/[`,
`@"$(Foo..B c"""a` LF `"b"""`, `@"$  delegate int Fn (int a);` LF `"""`. In each, the
`raw-string` matcher's calls grow 16x for 4x the text (`"""a` LF `"b"""@"$(`: 81,229 calls at
4k, 1,304,168 at 16k).

## Speed

`check-language` (303 files, 2,099,177 characters):
`{"coldMs":{"ours":242.6,"prism":144},"warmMs":{"ours":150.6,"prism":102.7},"warmRatio":1.47}`
(an earlier run: 123.2 / 76.3 warm, 1.62).

## For a reviewer

- The corpus: RosettaCode's 125 Vala solutions, 150 GitHub files (`test/corpus/github.json`),
  Prism's fixtures, and 20 local files (`test/corpus/vala.txt`, deduplicated by content): 18
  `.vapi` bindings from /nix/store and 2 `.vala` files. Local `.vala` source is thin; the GitHub
  and RosettaCode files cover real application code.
- `keyword` lowercases each word of up to 11 characters into a string and looks it up in a set.
- The four `class-name` patterns share one `inside` object (`{ punctuation: /\./ }`); Prism has
  four alike copies.
