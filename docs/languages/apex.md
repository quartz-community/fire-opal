# apex

`src/languages/apex.ts`: prism-apex.js as Obsidian loads it. No other component modifies it and
it has no hook; the effective grammar (`scripts/dump-grammar.ts apex 3`) is prismjs 1.30.0's
file. It requires clike and sql: `comment` and `string` are clike's own patterns (Prism assigns
`Prism.languages.clike.comment` / `.string`, so ours reuses `clikeMatchers`), and the `sql`
token's inside is Prism's SQL grammar (ours: `sql` from `sql.ts`, which has its own suite). No
shared file changed apart from `registry.ts` (generated).

`comment`, `string` and `sql` are greedy; everything else runs on the text between tokens. Every
pattern after `string` has the `i` flag (no `u`): only ASCII letters fold, `\w` is ASCII.

## Prism quirks reproduced

- `sql` `((?:[=,({:]|\breturn)\s*)\[[^\[\]]*\]` (greedy): the lookbehind's `\s*` takes every
  space up to the `[`, so each `[` has exactly one candidate: the last non-space character before
  it must be one of `=,({:`, or end a whole `return` (any case, `\b` before it, none needed after).
  It has to lie at `from` or later. The body is everything (line breaks, quotes, comment openers
  included) up to the next bracket, which must be `]`: `= [a [b] c]` has no SOQL at the first `[`,
  and the inner `[b]` has no lookbehind (`a` before it). An unclosed `[` with no `]` anywhere
  after it ends the search. The token is aliased `language-sql` and tokenized with SQL.
- `annotation` `@\w+\b`: an `@` and the whole word after it, anywhere (`a@b` too). Alias
  `punctuation`.
- `class-name`'s `<CLASS-NAME>`:
  `\b(?:(?=[a-z_]\w*\s*[<\[])|(?!<keyword>))[A-Z_]\w*(?:\s*\.\s*[A-Z_]\w*)*\b(?:\s*(?:\[\s*\]|<…>))*`.
  Both branches of the first group consume nothing, so a name starts where either holds: its first
  word is followed (after spaces) by `<` or `[`, or no keyword matches there (`new If<x>` is a
  class name, `new if` isn't; `(List<String>) x` is a cast even though `list` is a keyword). The
  name is a chain of words joined by dots (spaces allowed around them); a segment can't start with
  a digit (`a.1b` stops at `a`). Then any number of `[]` (spaces inside allowed) and `<…>` groups,
  balanced up to three levels deep (`Map<A<B<C>>>` nests; a fourth level fails the whole group,
  which leaves the name without it). Backtracking never changes the result: a shorter chain or
  fewer groups leaves `.`, `[` or `<` next, which neither lookahead after a name accepts.
  - `[0]` after `class`, `enum`, `extends`, `implements`, `instanceof`, `interface`, `new` or
    `trigger <word> on`, each followed by `\s+` (any case; line breaks and U+00A0 count).
  - `[1]` (casts) after `(` and spaces, followed by `)` and then a word character or `(`:
    `(Foo)(bar)` and `(Foo) 1` are casts, `(Foo) ;` isn't.
  - `[2]` (declarations) at any word start, followed by a word and one of `;=,(){:`.
  - Inside: the keyword pattern and `[()\[\]{};,:.<>]`.
- `trigger` `(\btrigger\s+)\w+\b`: the word after `trigger` (alias `class-name`).
- `keyword`: every alternative needs the whole word (a `\b` or a lookahead that needs a non-word
  character next), so at most one matches at a word start. `after`/`before` need spaces and then an
  ASCII letter of either case (`after 1` isn't one); `get` needs `{`, `}` or `;` after optional
  spaces; `inherited`, `with`, `without` are keywords only with `sharing` (after `\s+`), and the
  token runs to the end of `sharing`. `sObject` matches in any case.
- `function` `\b[a-z_]\w*(?=\s*\()`: the whole word, spaces (line breaks too) before `(`.
- `number` `(?:\B\.\d+|\b\d+(?:\.\d+|L)?)\b`: `.5` needs no word character before the dot and a
  non-word character after its digits (`.5x` is nothing). `1.5x` and `1.5L` are `1` (the fraction
  is given back), `123L`/`123l` one number, `1Lx` nothing, `1e5` nothing (only `L` is a suffix).
- `operator`: `!==`, `===`, `?.`, `&&`/`&=`, `||`/`|=`, `--`/`-=`, `++`/`+=`, `<<=`, `>>>=` (at
  most three `>`, then `=`), `:`. `%` and `~` are nothing.

## Planted bugs

Each planted alone, the parity suite run (`npx vitest run test/parity/apex.test.ts`), restored
from a copy:

| Bug                                                                                  | Caught by                                             |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| number: fraction kept without the `\b` after it (`1.5x` as one number; backtracking) | `number[0]`, random input, real files                 |
| sql: the `return` lookbehind allowed to start before `from` (lookbehind edge)        | `sql[0]`                                              |
| generics: four levels of `<…>` allowed instead of three (nesting rule)               | `class-name[0]`, `class-name[2]`, random input        |
| keyword: `after`/`before` lookahead takes lowercase letters only (case folding)      | `keyword[0]`, class-name's `keyword[0]`, random input |
| class keyword: only space and LF accepted as `\s+` (line terminators, U+00A0, …)     | `class-name[0]`, random input with other whitespace   |
| sql: body allowed to hold a `[` (the body rule)                                      | `sql[0]`, random input                                |
| declarations: no skip past a chain whose lookahead failed                            | the growth tests "names separated by (spaced) dots"   |

A reviewer planted ten more. Nine were caught (the `:` in the declaration lookahead, `[]` without
inner spaces, an upper-case-only `L` suffix, no spaces in `get`'s lookahead, no `\s+` after `on`,
a word start after a digit or `_`, a chain segment starting with a digit, no spaces after a cast's
`)`, `.5` without the `\b` after it). The tenth, `trigger` as a prefix check instead of the
whole word (`triggerx y` gave a `trigger` token; Prism gives none), survived: no piece had a
longer word starting with `trigger` followed by spaces and a word. `triggers x`, `triggerX y`,
`TriggerHandler` + LF + `h` and `triggerx y` were added; it is now caught by `trigger[0]` and the
three random-input tests.

The case-folding bug was first caught by the token comparison only; `after Insert`,
`BEFORE Update` and `after _x` pieces were added, after which `keyword[0]` catches it too.

## Growth

`scripts/growth.ts apex` (683 inputs, in `check-language`) flags one input, and only by noise:
`String s,boolean b =` (8.7x at 6 ms). Measured again (best of three, ms, 4k / 16k / 64k / 256k):
ours 3.8 / 3.4 / 8.7 / 35.6, Prism 1.1 / 3.4 / 3.0 / 26.3: linear. An earlier run flagged
`int x;` the same way (ours 0.7 / 2.1 / 16.9 / 57.9).

Linear here, quadratic in Prism (in `apex.test.ts`, `growth`), ms at 4k / 16k / 64k:

| Unit repeated | ours            | Prism             |
| ------------- | --------------- | ----------------- |
| `a.`          | 0.5 / 1.6 / 5.9 | 19.6 / 312 / 4849 |
| `a . `        | 0.4 / 1.6 / 4.8 | 7.8 / 137 / 2025  |
| `"/*`         | 2.6 / 1.8 / 8.0 | 4.1 / 38.6 / 574  |
| `"//`         | 0.6 / 1.7 / 9.0 | 3.8 / 33.7 / 510  |

- A chain of names (`a.b.c…`): `class-name[2]` is tried at every word start, and each start reads
  the chain to its end before its lookahead fails. Ours skips past the chain after a failure (every
  segment start ends where the first did, with the same generics and lookahead), so the chain is
  read once. Without the skip: 1.8 s → 29 s for 4x the text.
- Also linear at 16k / 64k / 256k (ours, ms): `'/*` 2.5 / 10 / 54, `=[/*]` 9.3 / 51 / 148,
  `=[//]` + LF 7.0 / 31 / 132, `=["]/*` 7.2 / 39 / 153, `=[/*]"` 4.0 / 28 / 89, `=["]"` 4.0 / 19 /
  61, `Foo.Bar[] ` 3.7 / 6.4 / 32 (Prism at 2k / 8k: `=[/*]` 1.7 / 16.9, `=["]/*` 2.7 / 31.7).

Prism's own rematch cascade (quadratic in ours, worse in Prism; `apex.test.ts` checks the tokens
at 1, 2, 5 and 300 repetitions). `=["]` repeated: ours 41 ms at 4k, 681 ms at 16k; Prism 343 ms
and 19.6 s. The others, ms at 2k / 8k characters:

| Unit repeated | ours       | Prism       |
| ------------- | ---------- | ----------- |
| `=[']`        | 16.7 / 210 | 56.5 / 2748 |
| `([']`        | 15.3 / 237 | 60.5 / 2891 |
| `:["]`        | 14.9 / 208 | 57.5 / 2872 |
| `"]=[`        | 27.1 / 201 | 54.4 / 2716 |
| `=["/*]`      | 21.5 / 180 | 61.5 / 2429 |
| `=[ "] `      | 6.7 / 102  | 25.2 / 1215 |
| `return ["]`  | 3.0 / 40   | 8.9 / 459   |
| `{["]`        | 18.9 / 215 | 49.2 / 2313 |
| `,[']`        | 14.0 / 195 | 49.6 / 2294 |
| `'],[`        | 13.9 / 208 | 50.3 / 2324 |

The strings `"]=["` are found first; the greedy `sql` then starts at the `=[` before each string
and ends inside it (at the string's `]`), swallowing it, and `string` is tried again on the rest,
where every following string now starts one quote earlier and is swallowed by the next bracket, to
the end of the text. Ours replays Prism's passes (needed for the token boundaries), so it is
quadratic too, without Prism's extra factor (Prism grows ~49x for 4x the text here). Fixing it
would need a single-pass stage that reproduces the cascade's result. Every lookbehind character
(`=`, `,`, `(`, `{`, `:`) and `return`, with either quote, before or after the bracket, belongs
to this family; `CASCADES` holds a unit with `{` and one with `,` as well.

Apex's `comment` and `string` are clike's, with nothing before them in the grammar, so every
comment/string cascade family in `docs/languages/clike.md` (Growth) applies to Apex unchanged:
a string swallowing a block comment that ends in the next string, a line comment swallowing a
block comment, a block comment and a string starting inside each other, a string swallowing a
line comment that holds a block opener. Quadratic in Prism too, tokens equal; ms at 2k / 8k:
`//*/` + LF ours 7.3 / 113, Prism 5.8 / 90; `'*/*/` ours 3.1 / 40, Prism 3.7 / 32; `"//*/` ours
2.1 / 35, Prism 1.6 / 25 (1.1x–1.4x Prism, as in clike). `CASCADES` checks the tokens of these
three at 1, 2, 5 and 300 repetitions. The linear `'/*`, `"//` and `"/*` below are different
units: they open a comment or string that never closes.

Probed by hand (2k and 8k, linear or no cascade): `"'`, `'"`, `/*'`, `=["`, `"=[]`, `"=["]`,
`//=["]` + LF, `= [a `, `return [`, `( `, `(a.`, `x<a<b>`, `x< `, `new Foo<` (also to 1M).

## Speed

`scripts/check-language.ts apex`: 203 real files, 1,456,562 characters; warm ours 90.5 ms, Prism
53.4 ms (ratio 1.69); cold ours 126.9 ms, Prism 88.0 ms. A profile puts a third of the time in the
engine (`matchGrammar`); the rest is spread over the word-start patterns (`class-name[0]`, `[2]`,
`trigger`, `keyword`, `function`, `boolean` each walk the fragment's words). A bracket right after
a non-space character skips the memoized backward scan in `sql`.

## For a reviewer

- The class-name argument that backtracking never changes a match (one candidate per start, each
  quantifier taking its whole run) is the part most worth re-reading, together with
  `declaredClassName`'s skip past a failed chain.
- `sql`'s "one candidate per `[`" reasoning: the starts of the lookbehind and the `[`s come in the
  same order, so searching `[`s in order gives the leftmost match.
- Real code: RosettaCode has 52 Apex solutions, `test/corpus/github.json` 140 files (fetched), and
  Prism has 10 fixtures; this machine has a single local Apex file (nvim-treesitter-context's
  `test.apex`, in `test/corpus/apex.txt`).
