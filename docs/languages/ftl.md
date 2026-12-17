# ftl

`src/languages/ftl.ts`: prism-ftl.js (FreeMarker Template Language) as Obsidian loads it. No other
component changes it; the effective grammar (`scripts/dump-grammar.ts ftl 4`) is prismjs
1.30.0's file. Prism knows it only as `ftl`. It requires markup-templating.

## How it tokenizes

prism-ftl.js adds markup-templating's hooks (`docs/languages/markup-templating.md`): every
FreeMarker tag becomes a placeholder (`___FTL0___`), the code is tokenized as **markup**, and each
tag is put back as an `ftl` token (alias `language-ftl`) holding the tag tokenized with
`Prism.languages.ftl`: `ftl-comment` (`^<#--[\s\S]*`), `ftl-directive` (`^<[\s\S]+>$`) and
`ftl-interpolation` (`^\$\{[\s\S]*\}$`). A directive's and an interpolation's `content` is the
expression grammar (prism-ftl.js's local `ftl`, here `ftlExpression`, alias `ftl`): `comment`,
`string` (a raw string, and a string with `${…}` interpolations whose inside is the expression
grammar again through `rest`), `keyword`, `boolean`, `builtin-function`, `function`, `number`,
`operator`, `punctuation`. Both string patterns are greedy; nothing else is.

### `FTL_EXPR`, four levels deep

prism-ftl.js builds one item of an expression from a template with `<expr>` in it, puts the
template into itself twice (1 → 2 → 4 levels) and replaces what's left with `[^\s\S]`:

- an item is `[^<()"']`, `\((?:<item one level down>)*\)`, `<(?!#--)`,
  `<#--(?:[^-]|-(?!->))*-->`, `"(?:[^\\"]|\\.)*"` or `'(?:[^\\']|\\.)*'`;
- the innermost parentheses (level 1) hold nothing: `(((())))` is an item, `((((()))))` isn't, so a
  tag or string interpolation with five levels of parentheses doesn't close there.

Every item starts with a different character (a `<` is a comment only if `#--` follows), and a
string, a comment and parentheses end at one place or not at all; giving an item back leaves the
start of another item next, never the `>` or `}` the pattern waits for. So the scans
(`itemEnd`, `parenEnd`, `exprEnd`) are the regexes' only way through, and where they fail the
regex fails. `DEPTH = 4` is the nesting; the tests plant 3 and 5 (both caught).

### The tag pattern (`ftlTags`)

`<#--[\s\S]*?-->|<\/?[#@][a-zA-Z](?:<expr>)*?>|\$\{(?:<expr>)*?\}` (`gi`): at the first `<` or
`$` from which one matches, a comment to the first `-->` after `<#--`, else a directive up to the
first `>` between items, else an interpolation up to the first `}` between items. The lazy
`*?` and the strings' `(?:(?!\})(?:<expr>))*\}` both stop at the first closing character between
items, so one scan (`exprEnd`) serves both. The `i` flag has no `u`: `[a-zA-Z]` is ASCII only
(`<#ſ>` and `<#K>` with the Kelvin sign are no tags). The pattern is compared match after match
with Prism's own (built the same way in the test).

## Prism quirks reproduced

- A `>` or `}` inside a string, parentheses or a comment doesn't close a tag:
  `<#if (a > b)>` is one directive, `<#if a > b>` ends at the first `>` (the rest is markup).
  A `}` inside parentheses doesn't close an interpolation (`${(a}b)}`), and `{` doesn't nest
  (`${a{b}c}` ends at the first `}`).
- An unclosed string or comment in a tag, or parentheses that don't close (or nest five deep),
  fail the tag at that start; the search moves on to the next `<` or `$`.
- `string[1]`: a `${` in a string must be an interpolation that closes, or the string fails at
  that quote (`"$ {a}"` is a string, `"${(a}"` isn't); `\${` is escaped. Strings span lines; a
  backslash takes any character but a line terminator (`.`), so `"\` + LF and `'\` + U+2028 fail.
- `interpolation` (`((?:^|[^\\])(?:\\\\)*)\$\{…\}`, lookbehind): a `${` after an even run of
  backslashes, with a non-backslash before the run (at `from` or later) or the start of the text.
  The starts grow with the `${`, so the first that closes wins.
- `string[0]` (`\br("|')…`): the `r` must start a word (`ar"x"`, `_r'x'` aren't raw strings; `R"x"`
  isn't, no `i`); `\b` may look before `from` (greedy).
- `directive` (`(^<\/?)[#@][a-z]\w*`, `i`): only from the start of the text (lookbehind with `^`);
  `</#if>` takes the `/` into the lookbehind.
- `punctuation` in a directive (`^<\/?|\/?>$`): `<`/`</` at a fragment's start, else `/>` one
  character before `>` at its end. Fragments are cut by earlier tokens, so `<<>` gives `<`, `<`, `>`.
- `builtin-function` (`((?:^|[^?])\?\s*)\w+`): not after `??` (`x??a` has no builtin); `? upper`
  across spaces of any kind.
- `function` (`\b\w+(?=\s*\()`): the whole word, `(` after any spaces.
- `number` (`\b\d+(?:\.\d+)?\b`): `1.5a` is `1` (the fraction backs off), `1a` and `x1` nothing.
- `operator`: `..` with one of `<*!`, `->` before `--` before `-=`, `?`/`??`, `gt|gte|lt|lte` as
  whole words only (`gtx` none).

## Planted bugs

Each planted alone in a copy of `ftl.ts` (restored from the copy), suite run without the growth
tests:

| Bug                                                                      | Caught by                                                |
| ------------------------------------------------------------------------ | -------------------------------------------------------- |
| backtracking: `number` doesn't back off to the digits after `1.5a`       | number matchers (both levels), random tokens             |
| lookbehind edge: `builtin-function`'s character before `?` before `from` | both builtin-function matchers                           |
| escape rule: a backslash takes a line terminator in quoted strings       | both string matchers, placeholder pattern, random tokens |
| case folding: `[a-z]` with `i` taken as lowercase only                   | directive matcher, placeholder pattern, random tokens    |
| line terminator: only LF stops `\\.` in interpolating strings            | string[1] matchers, long random tokens                   |
| interpolation lookbehind accepts a single backslash before `${`          | interpolation matcher, random tokens                     |
| `DEPTH` 3 instead of 4                                                   | interpolation, string[1], placeholder pattern, tokens    |
| `DEPTH` 5 instead of 4                                                   | string[1], interpolation, tokens                         |

## Growth

`scripts/growth.ts ftl 8 400` reported 4 of 628 inputs above 8x, all linear when measured at
16k, 64k and 256k characters (ms, best of three, machine under load):

| Unit                  | Ours 16k | Ours 64k | Ours 256k | Prism 16k | Prism 64k | Prism 256k |
| --------------------- | -------- | -------- | --------- | --------- | --------- | ---------- |
| `<p>${f (x)}`         | 14.3     | 31.2     | 129.0     | 17.6      | 29.9      | 149.7      |
| `${(a)}"${<#--}`      | 3.8      | 13.1     | 58.1      | 42.4      | overflow  | overflow   |
| `<#macro greet name>` | 2.6      | 10.4     | 38.3      | 5.4       | 89.9      | overflow   |
| `-${"`                | 4.9      | 23.1     | 87.0      | 69.8      | 1121      | 18640      |

("overflow": Prism's markup-templating walk recurses once per tag and overflows the stack.)

By hand (repeat units at 4k and 16k characters; ms):

| Unit         | Ours 4k | Ours 16k | Prism 4k | Prism 16k |
| ------------ | ------- | -------- | -------- | --------- |
| `${`         | 2.5     | 4.3      | 14.2     | 170.9     |
| `${"`        | 4.2     | 6.6      | 9.4      | 138.3     |
| `<#a `       | 4.1     | 14.7     | 20.8     | 401.0     |
| `<#a "`      | 3.1     | 17.1     | 20.7     | 286.5     |
| `${<#--`     | 0.5     | 0.9      | 4.6      | 86.0      |
| `${"${`      | 2.3     | 10.4     | 12.9     | 167.9     |
| `<#a "${"`   | 4.2     | 12.6     | 12.9     | 256.4     |
| `<#a (`      | 4.2     | 12.5     | 18.2     | 218.1     |
| `<#a <#-- "` | 1.9     | 8.4      | 11.2     | 240.6     |

`${` + `"${` × n + `}` at 64k: ours 45.8 ms, Prism 2012 ms.
Prism's are its tag regex searching from every `<` or `$` to the end of the code (a tag that never
closes). Ours: the tag pattern's scans (`exprEnd`, `parenEnd` per level, the quoted strings) are
memoized per position for the code (`ftlTags` keeps its own tables: it runs before the tokenize,
outside the text index), the `-->` positions are listed once; in the grammar the same scans use
the text index's memos, and the string interpolation's scan runs on the text the fragment is part
of (`located`). These units are in the `growth` block of `test/parity/ftl.test.ts`. Inside one
long tag (`${` + unit × n + `}`) with one quote kind, comments, parentheses, `\\`, `a?`, `r"${`,
`"<#--` both grow linearly.

### REVIEW inputs of the growth search (timer noise)

Each run of `scripts/check-language.ts ftl` reported a different input or few, all linear when
measured at larger sizes (ms; the few milliseconds at 4k are dominated by the timer and the
garbage collector):

- the four of the table above (first run);
- `<#if (a > b)>gte` (ours 8.5x at 7 ms, Prism 7.8x): 4k / 16k / 64k / 256k: ours 1.9 / 5.0 /
  14.9 / 52.2, Prism 3.4 / 11.7 / 267.8 / stack overflow. In the `growth` block;
- `'s'<#if ((((a>b))))>"${"}"}"` (final run, ours 8.4x at 10 ms, Prism 1.2x): ours 3.2 / 5.3 /
  19.2 / 98.5, Prism 2.0 / 3.6 / 15.0 / 104.2.

### Known quadratic inputs: raw and interpolating strings in one tag

Found by hand (the growth search repeats pieces at top level, not inside one tag):
`${` + unit × n + `}` where the unit mixes a raw string's `r` with both quote kinds, such as
`r'"` and `r"'`. `string[0]` (raw, greedy) matches `r'"r'`; `string[1]` (greedy) then matches a
`"…"` that overlaps it, swallows it and what follows, and the rematch re-runs `string[0]` from
there, and so on to the end of the tag: a rematch cascade in Prism's algorithm itself, which the
engine runs step for step (the profile is the engine's `matchGrammar`, then the quote lookups).
Tokens are identical (`test/parity/ftl.test.ts`, "rematch cascades"). Measured (ms, best of
three; n chosen so that the whole text is one tag):

| `${` + unit × n + `}` | Ours 4k | Ours 8k | Ours 16k | Ours 32k | Prism 4k | Prism 8k | Prism 16k | Prism 32k |
| --------------------- | ------- | ------- | -------- | -------- | -------- | -------- | --------- | --------- |
| `r'"`                 | 49      | 203     | 915      | 4887     | 38       | 130      | 564       | 3752      |
| `r"'`                 | 82      |         | 940      |          | 59       |          | 662       |           |

Ours is 1.3 to 1.6x Prism's time there. Without the `r` (`'"`, `"'`, `"x'`) there is no cascade
(one pattern does all strings) and both are linear.

## Speed

`scripts/check-language.ts ftl` (151 files, 703k characters, same process, alternating):
warm ours 29.1 ms, Prism 21.5 ms (ratio 1.35); cold 87.5 ms against 63.8 ms (earlier runs: 1.31 and 1.49). Within 2x.

## Corpus

No FreeMarker files on this machine (the only `*.ftl` files are Mozilla Fluent localizations, a
different language), and RosettaCode has no FreeMarker category: `test/corpus/ftl.txt` lists none.
The corpus is the 141 GitHub templates in `test/corpus/github.json` and Prism's fixtures (151).

## For a reviewer

- `ftlTags` keeps its memo tables and the `-->` list per finder (one per code); the grammar's
  scans share `memo(…)` names `ftl-quoted-double/single` (FTL_EXPR's strings and raw strings have
  the same body), `ftl-paren1..4`, `ftl-expr-tag`, `ftl-expr-brace`, `ftl-string-double/single`.
- The interpolation matcher maps a scan on the root text back to its fragment: an end past the
  fragment is no match. Where the two could differ (a `<#--` or `\` cut by the fragment's end) the
  fragment's scan fails too, as every scan needs a closing character after it.
