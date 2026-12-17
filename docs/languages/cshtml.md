# CSHTML (Razor)

`src/languages/cshtml.ts`: prism-cshtml.js as Obsidian loads it (Prism's id `cshtml`, alias
`razor`). The effective grammar (`npx tsx scripts/dump-grammar.ts cshtml 4`) is:

- a copy of markup (`Prism.languages.extend('markup', {})`) made after prism-css.js and
  prism-javascript.js added `style`, `script` and the `style`/`on…` attributes, so it has them;
- Razor's patterns inserted before `prolog`: `razor-comment` (`@*…*@`, alias `comment`),
  `block`, `directive`, `value` (alias `variable`) and `delegate-operator` (`@<`, alias
  `operator`);
- `tag` replaced (`<\/?TAG_CONTENT`, attribute values may hold inline C#), and in the tag's
  inside `attr-value` replaced (`=\s*VALUE`) with `value` (the same inline C# pattern) before
  its `punctuation`.

Order: `comment`, `razor-comment`, `block`, `directive`, `value`, `delegate-operator`, `prolog`,
`doctype`, `style`, `script`, `cdata`, `tag`, `entity`.

## The C# inside

`block`, `directive` and `value` have `keyword` (`^@\w*`, `^@\w+`, `^@`) and `csharp`
(`\S[\s\S]*`, alias `language-csharp`) inside. That C# is "C# + HTML": a copy of C# made when
cshtml loads, which in Obsidian's load order is **before prism-xml-doc.js adds `doc-comment`**
to C#: the copy has no `doc-comment` (`///` is a plain line comment in Razor's C#). `html`
(`\B@?(?:REGION|<TAG_CONTENT)`, greedy, CSHTML inside) is inserted before `string`.

`insertBefore` makes a new object and only updates references reachable from
`Prism.languages`, which the copy isn't at that point: the copy's own insides (an
interpolation's `expression`, `record-arguments`, `attribute-arguments`) keep the copy without
`html`. Both are built here as Prism does: `extend` (as in n4js.ts) copies every C# grammar from
which C# can be reached (the interpolation, type-list and attribute insides) with C# mapped to
the copy, `doc-comment` is deleted from the copy, and `csharpWithHtml` is the copy's keys with
`html` before `string`. All other C# insides (type punctuation, format strings, generics,
preprocessor) are C#'s own objects: the suite checks Prism's copies are alike
(`inside, Prism has csharp's …`). Every C# pattern is compared again here, in both copies, so
C#'s pieces are part of cshtml's pieces.

`doctype`'s `internal-subset` has CSHTML inside (Prism's clone maps markup to cshtml, and
insertBefore's reference update then maps it to the final object): `doctypeInside(cshtml)` from
markup.ts. `style`, `script`, the special attributes, the tag's `tag` and `attr-name`, and the
attribute value's `punctuation` and `entity` are markup's pattern objects.

## How the templates are reproduced

prism-cshtml.js builds its regexes from templates; each is a function here.

| Template                          | Regex                                                                            | Here                                                         |
| --------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `round`, `curly`                  | `\((?:[^()'"@/]\|<str>\|<comment>\|<self>)*\)`, `nested(…, 2)`: 4 levels         | `bracketEnd`: one end (every element has one way to match)   |
| `square`, `angle`                 | the same, `nested(…, 1)`: 2 levels; `angle` has no `<str>` (`'`, `"`, `@` stop)  | `bracketEnd`                                                 |
| `<str>`                           | `@(?!")`, `"…"` (line), `@"…"(?!")`, `'c'` or a lone `'`                         | `stringLikeEnd`, `verbatimLikeEnd`, `charLikeEnd`, `@` alone |
| `<comment>`                       | `\/(?![/*])\|\/\/.*[\r\n]\|\/\*…\*\/`                                            | `commentLikeEnd`                                             |
| `inlineCs`                        | `@(?:await\b\s*)?(?:(?!await\b)\w+\b\|round)(?:segments)*(?![?!\.(\[]\|<(?!\/))` | `inlineCsEnds`: every end, the regex's order                 |
| `tagAttrValue`                    | `"[^"@]*"\|'[^'@]*'\|[^\s'"@>=]+(?=[\s>])\|["'][^"'@]*(?:(?:@…)[^"'@]*)+["']`    | `valueEnds`, `quotedCsEnds` (depth first)                    |
| `tagAttrs`, `tagContent`          | attributes loop, `\s*\/?>`                                                       | `attributesFirstEnd` (memoized), `attributesEnds` (all)      |
| `tagRegion` (C#'s `html` pattern) | start tag, `(?:[^<]\|other tag\|nested same-name element)*`, closing tag         | `regionEnd`: depth-first search over (position, level)       |

Where the regex's backtracking can choose:

- **Inline C# gives back segments** until its lookahead holds. Every segment after the head
  starts with `.`, `?`, `!`, `(`, `[` or `<`, which the lookahead refuses, except a `<…>(…)`
  segment starting with `</`: `@a</b>(c).` ends after `@a` (and `@a.b.` has no value at all).
  In an attribute value (`"@a</b>(c)…"`) the shorter ends are tried when the longer ones lead
  nowhere, so `quotedCsEnds` searches them depth first.
- **Attribute values**: a plain quoted value and a quoted value with inline C# exclude each
  other (the latter needs an `@` before the first quote of either kind); the quotes of the
  latter need not be alike (`"@a'`). An attribute's second branch (`(?=[\s/>])`) leads nowhere
  where `\s*=` follows the name, so an attribute has more than one way only through inline C#.
- **HTML regions**: the closing tag `</\1\s*>`, another tag `<\/?(?!\1\b)…` and a nested
  same-name element `<\1…>` (four levels) are tried in that order at each `<` (other tag first,
  closing last), every end of each. A name ending in `:` (`<a:>`) is both another tag and a
  nested element (`a:\b` doesn't hold before `>`), and `</a: >` is another tag. The search keeps
  the states it has seen fail (whether a state fails depends only on the text, the name and the
  state) for every region of that name in the text.

## Prism's behaviour reproduced

- `@@` escapes: `(^|[^@])@` (the lookbehind character must be at or after the search start: a
  greedy pattern's character before the fragment doesn't count).
- `block` alternatives need no `\b` after their keyword but need what follows: `@codex{…}`,
  `@iff (a) {}` are no blocks; `@for` is tried before `@foreach`. `@try` needs both `catch` and
  `finally`; `@do {…} while (…)` takes a `;` after spaces; `@if … else if … else` chains as long
  as they go.
- Brackets: `//` comments need a `\r` or `\n` after them (not U+2028, not the end of the text);
  `\` escapes in `"…"` and `'…'` take no line terminator; a `'` is a lone apostrophe when the
  next character isn't `\` and the one after isn't `'` (`That's it`), and nothing otherwise
  (`'\x` without a closing `'`); `@"…"` takes `\`-escapes (Prism's own mistake) and `""` pairs.
- `directive` needs `(?=\s)` after its keyword (a line break counts) and the line start before its
  spaces and tabs (`^` with the m flag: after `\n`, `\r`, U+2028, U+2029).
- `value` refuses `await` as its name (`@await` alone is nothing), takes `@await f()`.
- `html` (C#) starts with `\B`: `x<b>` has no tag in C#; `@<b>` starts at the `@` when the
  character before the `@` isn't a word character and is at or after the search start.

## Planted bugs

Each was planted alone in the module (saved with `cp`, restored from the copy):

| Planted                                                                               | Caught by                                                                                                                          |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Inline C# doesn't give back segments (backtracking)                                   | `value[0]`, `tag[0]`, `tag > attr-value[0]`, `tag > attr-value > value[0]`, `block > csharp > html[0]`, all four token comparisons |
| `(^\|[^@])@`: the lookbehind character may be before the search start (edge)          | `block[0]`, `value[0]`, `delegate-operator[0]`, `tag > attr-value > value[0]`, all four token comparisons                          |
| `"…"` in brackets: `\` takes a line terminator (escape rule)                          | `block[0]`, `value[0]`, `tag > attr-value > value[0]`, all four token comparisons                                                  |
| `//` in brackets ends at any line terminator or the end of the text (line terminator) | `block[0]`, `value[0]`, long random and other-whitespace token comparisons                                                         |
| Region: `(?!\1\b)` as "no word character after the name" (`<a:>`)                     | `block > csharp > html[0]`, all four token comparisons                                                                             |
| `'c'` in brackets: the character may be a line break                                  | `block[0]`, `value[0]`, `tag > attr-value > value[0]`, all four token comparisons                                                  |
| Region name may start with `_` (`[a-zA-Z]` widened)                                   | `block > csharp > html[0]`, all four token comparisons                                                                             |
| `@helper` without the `\s+` before its name                                           | `block[0]`, all four token comparisons                                                                                             |
| `"…"` in brackets refuses U+2028/U+2029                                               | `value[0]`, `tag > attr-value > value[0]`, `block > csharp > html[0]`, all four token comparisons                                  |
| `@"…"`: `\` takes no line terminator after it                                         | `value[0]`, `tag > attr-value > value[0]`, all four token comparisons                                                              |
| Region failure memo ignores the nesting level                                         | all four token comparisons                                                                                                         |
| `/*…*/` close searched from the `*` (`/*/` closes)                                    | `block[0]`, `value[0]`, `tag > attr-value > value[0]`, all four token comparisons                                                  |
| `\[Uux]` in a char takes 9 hex digits                                                 | `block[0]`, `value[0]`, `tag > attr-value > value[0]`, all four token comparisons                                                  |
| Inline C#: `?[` accepted as a segment                                                 | `value[0]`, `tag > attr-value > value[0]`, all four token comparisons                                                              |
| `'\.'` in brackets: the escaped character may be U+2028                               | `value[0]`, `tag > attr-value > value[0]`, all four token comparisons                                                              |
| Region: a nested same-name element tried before another tag                           | not caught: equivalent (below)                                                                                                     |

The escape rule and the char's line break were first caught only by the token comparisons
(and the char's not at all): pieces with `\` and `'` before line breaks in brackets
(`@("a\` + line break + `b")`, `@('` + line break + `')`) were added, then both were caught as
above.

A review then planted more. Two survived and changed tokens: a region name starting with `_`
(`@{ <_x> </_x> }`: Prism has `<_x>` alone, as a tag, since a region's name needs a letter while
a tag's takes any other character) and `@helper` with no space before its name (`@helperF() {}`
is a value). Pieces `<_a>x</_a>`, `<é>x</é>`, `<-a>x</-a>`, `<1a>x</1a>`, `@helperF() {}`,
`@helper_x(a){}` now catch both. Three were caught only by the token comparisons (mostly the
long random input): U+2028 in `"…"`, `@"…"` and `'…'` in brackets got pieces of their own
(`@("a` U+2028 `b")` and the like), `/*/` and 9-digit `\u` chars too
(`@(a /*/ b */ c)`, `@('\x123456789')`). The region failure memo ignoring the nesting level needs
a C# token of 256 characters or more (shorter texts keep the failed states per search, not per
text) holding `<p><p>x</p>`: the level-1 failure at `</p>` must not fail the later region
`<p>x</p>` at level 0. Pieces `@{ <p><p>x</p> /*` + 256 spaces + `*/ }` and `@using <p><p>x</p>`

- 256 spaces; the matcher-level `html[0]` test can't catch it (it runs without the text index).

**Equivalent plant**: trying a nested same-name element before another tag gives the same
region. The two options apply at the same `<` only for a name ending in `:` (`<a:>`, where
`a:\b` fails before `>`); there every closing tag is also another tag and the other tag's ends
include the nested element's, so whichever is tried first the first success is the last
reachable closing tag. 20k targeted `<a:>`/`</a:>`/`<a:b>`/`<a: x="@y</a:>(z)">` inputs with the
order swapped matched Prism (reviewer's run), and the suite passes with it.

## Growth

`scripts/growth.ts` (check-language): no input grows faster than 8x for 4x the text.

Rematch cascades probed by hand (units mixing openers of different greedy types: `@*<!--`,
`<!--@*`, `@*"`, `<a b="@*">`, `@{<!--`, `@x<!--`, `<a @*`, `@*<a `, `<? @*`, `@{"<p>`, `"@{`,
`@(<!--`, `<a b="@x" <!--`, `@{/*<p>*/`, `@{'<'`, `@a<b`, `<style>@*`, `<p>@*`, `<a b="@x`,
`@{<a b="@x`, `@{"@{`, and units inside one block: `<p>`, `<p><b>`, `<p x`, `<p>x</b>`,
`<p><p><p><p><p>`, `<a:>`): same tokens as Prism, ours linear on all of them.

- **HTML regions of a name ending in `:`** (`@using <a:>` repeated: one directive, whose C# has a
  region at every `<a:>`): Prism is exponential (400 characters 0.9 s, 800 characters 42 s).
  Ours was quadratic (each region searched the rest of the text: 4k characters 3.4 s, 16k 54 s)
  until failed states were kept per name for the whole text: now 16 ms at 4k, 71 ms at 16k,
  198 ms at 64k. In `test/parity/cshtml.test.ts` as a growth case.
- **Tags without a `>` in one C# token** (`@using <a b ` and `@using <a b="@x ` repeated):
  Prism is quadratic (4k characters 29 ms and 24 ms, 16k 305 ms and 224 ms). Ours was too (16k
  378 ms, 64k 6.9 s and 5.4 s): every `<` started a region whose start tag's attributes were
  scanned for all their ends to the end of the line. All ends are now looked for only where the
  memoized first end exists: 64k 142 ms and 216 ms. Growth cases too.

**REVIEWs of the growth search at small sizes are noise.** On a busy machine the search prints
inputs at 8x to 13x whose time at 16k is 10 to 17 ms (`"\n  #endregion\n\n@using A\n"` 9.3x,
`@{ /*/ } */ }` 13.2x, `@(a /*/ b)` 12.4x, `doctype x1.5f@modelx a` 13.1x, `@foreach(a)`,
`@for(i){x}`, `@{ // }\n }using static`, `<p@helper_x(a){}= 'b'`, `@("x")truef < a > (`,
`@(@"a""b")`, `@(a /* ) */ b)`, `@if (a) { }`, `@(a(b(c(d))))`). Each measured again with CPU
time (best of 3) at 16k, 64k and 256k characters grows x3.4 to x5.3 from 64k to 256k (for
example `#endregion…@using A`: 6.7, 23.0, 83.1 ms; `@{ /*/ } */ }`: 15.7, 24.8, 108.4 ms;
`doctype x1.5f@modelx a`: 4.2, 22.0, 115.7 ms): linear.

The growth search (`scripts/growth.ts`) repeats pieces from the start of the text, where Razor's
C# only starts after `@{`, `@(`, a directive…; a single C# token holding many units needs a unit
that starts a directive (`@using …`: only the first is at a line start, and the directive takes
the rest of the line). Those were probed by hand: `@using ` + `<p>`, `<p x="@a`, `"`, `@"`,
`$"{`, `/*`, `</p>`, `<p a=b`, `<a></b>`, `'`, `<p>"`, `<p a="@b</c>(d)`, `<p a="x" `, `@<p>`,
`<a:b>`: same tokens as Prism, linear.

## Speed

`scripts/check-language.ts cshtml` (155 files, 234k characters): warm ours 42.3 ms, Prism
31.0 ms (1.37x; an earlier run 1.2x); cold 105.7 ms against 101.7 ms.

## For a reviewer

- The corpus is the GitHub files (150) and Prism's fixtures: no Razor files on this machine and
  none on RosettaCode.
- Region search with failed states kept per name assumes the same text: the memo is the text
  index's (one top-level tokenize); for short texts (under 256 characters) a set per search.
- Tag ends: the tag pattern needs only the first end (memoized per attribute-loop state); an HTML
  region needs every end of each tag (`attributesEnds`, a depth-first search, not memoized but
  only run where the memoized first end exists). More than one end needs inline C# with a `</…>`
  segment in a quoted attribute value (`"@a</b>(c)…"`): rare, and in the pieces.
- Obsidian itself hangs on the `<a:>` regions above (Prism's backtracking is exponential there);
  we give Prism's tokens where Prism finishes.
