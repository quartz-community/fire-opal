# firestore-security-rules

`src/languages/firestore-security-rules.ts`: prism-firestore-security-rules.js as Obsidian loads
it. It extends clike (replacing `comment`, `keyword` and `operator`), deletes `class-name` and
inserts `path` and `method` before `keyword`. No other component modifies it, and it has no hook.
The effective grammar (`scripts/dump-grammar.ts firestore-security-rules 3`) is prismjs 1.30.0's
file. Prism knows it only as `firestore-security-rules`.

## Reused from clike

`string[0]`, `boolean[0]`, `function[0]`, `number[0]` and `punctuation[0]` are clike's patterns
(`extend` copies them), so the module uses `clikeMatchers` for them. clike's two comments, its
`keyword` and `operator` are replaced and its `class-name` is deleted, so nothing of them is
reused. The inside grammars (`path`'s, `path > variable`'s and `method`'s) are the language's own.
No other file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` is `\/\/.*` only: not greedy, no lookbehind, no block comments. `/* x */` is the
  operators `/` and `*`; `\//` and `http://` start comments wherever a fragment has them, and a
  string found later (greedy) swallows a comment that started inside it (`"a // b"` is one
  string). `.` stops at `\n`, `\r`, U+2028 and U+2029.
- `path` (greedy, lookbehind `(^|[\s(),])`): `^` is the start of the whole text; any `\s`
  (U+00A0, U+2028, …) or `(`, `)`, `,` may come before the `/`, nothing else (`x/a` and `=/a`
  give no path). Name characters are `[\w\xA0-￿]` by UTF-16 code unit (no `u` flag), so
  `/é`, `/ ` and lone surrogates are paths. The three segment kinds start with different
  characters and nothing follows the `+` loop, so the longest run of segments is the match:
  `/a//b` is the path `/a` (the empty segment ends it), `/{doc=*}` and `/$()` end the path
  before them (or give none), `/{a}b` is the path `/{a}` (`b` is no segment).
- `path > variable`: `(?:=\*\*)?` is optional, so `{a=**}` and `{a}` are variables, `{a=*}` is
  none; `$(` takes names and dots in any order (`$(.)`, `$(a..b)`). Its `operator`, `keyword` and
  `punctuation` split `=`, `**` and `.$(){}`.
- `method` (`(\ballow\s+)[a-z]+(?:\s*,\s*[a-z]+)*(?=\s*[:;])`, alias `builtin`): `[a-z]` has no
  `i` flag (`allow Read:` and `allow readX:` give nothing). Only the longest list can be followed
  by `:` or `;` (where `\s*,` continues, the lookahead fails), so `allow read, write x:` and
  `allow read, 1:` give no method at all. `\ballow` needs a non-word character before it, and
  `\s+` any whitespace after (`allow read ;` is a method).
- `operator`: a single `&` or `|` is no operator; `in` and `is` are whole words (`\b` on both
  sides: `isx`, `xin`, `_is` aren't, `iné` is, as `é` is no `\w`). `**` outside a path is two `*`.
- `keyword` includes `rules_version` and `null`, not `else` or `let`.

## Planted bugs

Each bug was planted alone in a copy of the module, the suite
(`test/parity/firestore-security-rules.test.ts`) run, and the file restored from the copy (`cp`):

| Bug                                                                                          | Caught by                                                                    |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `method`: a failed `\s*,\s*[a-z]+` iteration keeps the comma (backtracking)                  | `method[0]`, random tokens (all three kinds)                                 |
| `path`: the lookbehind character accepted before `from` (search from `from`, not `from + 1`) | `path[0]`                                                                    |
| `comment`: `.*` stops only at `\n` and `\r`, not U+2028/U+2029 (line terminators)            | `comment[0]`, random tokens (all three kinds), real files                    |
| `method`: `[a-z]` folding case (`i` flag)                                                    | `method[0]`, random tokens (all three kinds)                                 |
| `operator`: `in`/`is` without the `\b` before them (a word continuing before `from`)         | `operator[0]`                                                                |
| `variable`: `(?:=\*\*)?` read as `=\*` (escape/quantifier)                                   | `path[0]`, `path > variable[0]`, random tokens (all three kinds), real files |
| `variable`: `$(` requiring a name character first (a dot first: `$(.a)`)                     | `path[0]`, `path > variable[0]`, random tokens (all three kinds)             |

All were caught on the first run; no pieces had to be added.

## Growth

The growth search (`scripts/growth.ts firestore-security-rules 8 400`, run by
`check-language`): 0 of 597 inputs grow faster than 8x in the final run. An earlier run flagged 12 inputs, all at 6 to 8 ms for the larger size on a machine with a load
average of 30 to 40: `1.`, `/a/{b}/$(c)/$()`, ` /users/$(request.auth.uid)/x\n`, `/{}`, `1f(`,
`// c\nif/$(.)`, `*/`, `allow readX:`, `match /databases`, `/$(a.b.c)`,
`$(allow get,list:(/a)`, `"a\\\nb"allow a, allow b:,/a`. Measured again at 64k / 256k / 1M
characters (wall ms, best of seven, ours only above 256k) they are linear, at Prism's speed or
better:

| Unit repeated           | Ours 64k / 256k / 1M | Prism 64k / 256k |
| ----------------------- | -------------------- | ---------------- |
| `/{}`                   | 15 / 310 / 1081      | 40 / 277         |
| `$(allow get,list:(/a)` | 39 / 196 / 508       | 51 / 220         |
| `allow readX:`          | 10 / 25 / 132        | 4.3 / 41         |
| `match /databases`      | 12 / 41 / 353        | 4.5 / 77         |
| `1.`                    | 6.5 / 121 / 360      | 23 / 128         |
| `1f(`                   | 10 / 144 / 457       | 24 / 97          |

(The jump from 64k to 256k is the garbage collector: every unit gives one to four tokens.)

Probed by hand (rematch cascades: string openers with comment openers, paths before and inside
strings, unclosed constructs), 4k / 16k / 64k characters, wall ms, best of three:

| Unit repeated    | Ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
| ---------------- | ------------------- | -------------------- |
| `"//"`           | 1.2 / 2.0 / 11      | 13 / 43 / 581        |
| `"//"; `         | 0.9 / 5.9 / 33      | 2.3 / 56 / 386       |
| `(/a"//"`        | 1.1 / 4.7 / 46      | 2.3 / 25 / 468       |
| `"a // /b" /c`   | 0.6 / 5.9 / 13      | 1.3 / 30 / 236       |
| `"\`             | 1.9 / 19 / 74       | 44 / 717 / 8381      |
| `"//" /a`        | 0.5 / 3.3 / 11      | 1.7 / 14 / 151       |
| `"/a'//"`        | 1.1 / 0.6 / 3.5     | 1.4 / 9.4 / 134      |
| `"'//'"`         | 0.2 / 0.7 / 2.9     | 0.8 / 9.9 / 158      |
| `" ,/a,/a\"`     | 1.2 / 15 / 63       | 6.6 / 13 / 80        |
| `/{aaaa…` (21 a) | 0.4 / 1.4 / 6.0     | 0.3 / 1.1 / 2.4      |
| `/$(aaaa.aaaa…`  | 0.6 / 1.2 / 4.4     | 0.2 / 0.8 / 3.3      |
| `allow a,`       | 1.0 / 3.9 / 14      | 0.3 / 1.3 / 9.9      |

- Strings swallowing line comments (`"//"`, `"//"; `, `(/a"//"`, `"a // /b" /c`) and strings
  whose every quote is escaped (`"\`): quadratic in Prism (its rematches, and each `"` scanning to
  the end of the line), linear here (clike's memoized string scan, the comment found by lookup).
  At 256k / 1M characters: `"//"; ` 43 / 227 ms, `"//"` 43 / 191 ms, `(/a"//"` 92 / 338 ms.
  In `test/parity/firestore-security-rules.test.ts` (`growth`).
- No cascade was found that is quadratic in both: the only greedy patterns are `string` and
  `path`, a path holds no quote, and the comment is not greedy (clike's block-comment families,
  quadratic in Prism and ours in the other clike languages, don't exist here).
- Also probed, linear in both: `"//\n`, `'//"\n`, `"/a" /b`, `"//'\n'//"\n`, `" /a/{b}`,
  `' /a"`, `// /a\n`, `/a"`, `"/a"/a/a`, `allow a, allow b`, `"allow a:"`, `"(/{a=**}`,
  `// "a"\n"//"`, `/a"//"\n`, and units with U+00A0 and U+2028 in place of spaces.

The path's name runs (`[\w\xA0-￿]+`, `[\w\xA0-￿.]+`) and its run of segments are
memoized scans (`fsr-name`, `fsr-name-dot`, `fsr-path`): their end doesn't depend on where they
started. Neither showed up as superlinear without it in the probes above (a segment stops at the
next `/`), so they are a guard, not a measured fix.

## Speed

`scripts/check-language.ts firestore-security-rules` (84 files, 594k characters):
`{"coldMs":{"ours":96.3,"prism":64.6},"warmMs":{"ours":31.3,"prism":19.7},"warmRatio":1.59}`
(an earlier run under heavier load: warm 59.8 / 35.6 ms, 1.68). Within 2x of Prism warm.

## For a reviewer

- No RosettaCode solutions and no local files exist for this language (searched `/nix/store`,
  `/usr/share` and `~` for `*.rules`, `firestore.rules`, `storage.rules`): the real code is the
  76 GitHub files in `test/corpus/github.json` and Prism's fixtures. `test/corpus/<id>.txt`
  holds only a comment saying so.
- `method` searches `allow` with `indexOf`: it is not greedy (runs once per fragment) and comes
  after both greedy patterns, so no rematch reruns it.
- `comment` is first and not greedy, but rematches (after a string swallows tokens) rerun it on
  fragments: it finds `//` by `nextOccurrence` and the line end by `nextLineEnd`.
