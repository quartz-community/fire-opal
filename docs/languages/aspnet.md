# aspnet

`src/languages/aspnet.ts`: prism-aspnet.js as Obsidian loads it. ASP.NET is
`Prism.languages.extend('markup', …)`, so it starts as a deep copy of markup made when it loads.
Obsidian loads it 25th (`markup css clike javascript … csharp aspnet`), before css-extras,
js-extras, jsdoc, js-templates and regex. That has consequences the effective grammar
(`scripts/dump-grammar.ts aspnet 3`) shows:

| Token type       | Pattern                                                             | Notes                                                                        |
| ---------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `asp-comment`    | `/<%--[\s\S]*?--%>/`                                                | alias `asp comment`, not greedy, first                                       |
| `comment`        | markup's                                                            | shared object                                                                |
| `prolog`         | markup's                                                            | shared object                                                                |
| `doctype`        | markup's regex                                                      | its `internal-subset` is ASP.NET again (the copy refers to itself)           |
| `style`          | markup's regex                                                      | inside: CSS **as prism-css.js defines it** (no css-extras)                   |
| `asp-script`     | `/(<script(?=.*runat=['"]?server\b)[^>]*>)[\s\S]*?(?=<\/script>)/i` | lookbehind, not greedy, alias `asp script`, inside C# (shared)               |
| `script`         | markup's regex                                                      | inside: JavaScript **as prism-javascript.js defines it** (no extras)         |
| `cdata`          | markup's                                                            | shared object                                                                |
| `tag`            | the older markup tag regex, with `<(?!%)`                           | greedy; `attr-value` has `directive` before `punctuation`                    |
| `entity`         | markup's                                                            | shared                                                                       |
| `page-directive` | `/<%\s*@.*%>/`, inside `/<%\s*@\s*(?:Assembly\|…)?\|%>/i`           | alias `tag`; `rest` is **markup's own** `tag.inside` (taken before the copy) |
| `directive`      | `/<%.*%>/`, inside `/<%\s*?[$=%#:]{0,2}\|%>/`                       | alias `tag`; `rest` is C# (shared); the same object as in attribute values   |

`insertBefore('aspnet', Prism.languages.javascript ? 'script' : 'tag', …)`: JavaScript is loaded,
so `asp-script` goes before `script`.

## The old JavaScript and CSS

Because the copy is made early, `style`, `script` and the `style`/`on…` attributes (special-attr)
hold copies of JavaScript and CSS **before** the components that change them later:

- JavaScript: no `doc-comment`, no tagged templates (one `template-string` pattern), no
  `method-variable`, `method`, `known-class-name`, `imports`, `exports`, `spread`, `arrow`,
  `property-access`, `maybe-class-name`, `dom`, `console`; `keyword` is only the two patterns of
  prism-javascript.js; `function-variable` and `function` have no `maybe-class-name` inside;
  `parameter` and template interpolations refer to this copy.
- CSS: no `variable`, `operator`, `hexcode`, `color`, `entity`, `unit`, `number`; `selector` and
  `selector-function-argument` have no inside.

Every one of those regexes is the same as in our current `javascript` / `css`, so
`plainJavascript` and `plainCss` (in `aspnet.ts`) reuse the pattern objects and matchers and only
rebuild the lists (and the patterns whose `inside` differs). Without this, the suite reported
`inside, Prism has markup's style[0]` etc. as not alike, and the tokens differed (an `on…` value
or a `<script>` would get js-extras tokens Obsidian doesn't show in an ASP.NET block). Their
patterns are tested in this suite (the pieces include JavaScript's and CSS's).

## Prism quirks reproduced

- `directive` / `page-directive` are `.*%>`: the **last** `%>` on the `<%`'s line, so
  `<%=a%> x <%=b%>` is one directive token, and a `<%` whose `%>` is on a later line is no
  directive. `<%%>` is one (the `%>` may start right after `<%`); `<%>` is none.
- Inside a directive, `<%\s*?[$=%#:]{0,2}`: the lazy `\s*?` never takes a space (`{0,2}` fits
  after none), so `<% =` is `<%` then C#; `<%#:` and `<%%%` take two marks.
- The page directive's names are an alternation, not the longest: `Imports` gives `Import`;
  `Master(?:Type)?` gives `MasterType` when it can. Without `@` there is no page directive;
  `\s*` before `@` crosses lines.
- `asp-script`: the `runat=server` lookahead is `.*`, so it has to be on the `<script`'s line
  (anywhere after it, also after its `>`); `server` needs `\b` after it (`servers`,
  `server_x` are no server scripts); case doesn't matter (ASCII only: `/i` without `u`). It isn't
  greedy, so it works on fragments; the greedy `script` later finds its `<script …>` start inside
  the `asp-script` token and skips it.
- The tag regex is markup's older one: a tag name can hold `<`, `%` (after the first character),
  quotes and `=`; quoted values take backslash escapes and line breaks; an unquoted value takes
  `/` (`<a b=c/>`: the value is `c/`). `<%` never starts a tag, but `</%a>` is one.
- Attribute values (`tag > attr-value`) get `directive` first: `href="<%= Url %>"`.

## Matchers

- `lastClose(le)`: the last `%>` on the line ending at `le`, remembered per line (every `<%` on
  that line backs off to the same one). `directive` skips the remaining `<%` of a line whose
  last `%>` is before them.
- `asp-script`: per `<script` (any case), whether a `runat=…server` follows on the line is a
  memoized scan (the answer from a position doesn't depend on the start), then `[^>]*>` and the
  first `</script>` (memoized, stepping from `<` to `<`).
- `style` / `script`: the same regex as markup's, but our matcher steps from `<` to `<` (only
  there can the content end or a CDATA section start) instead of markup's per-character memoized
  scan. Markup's scan records every position of a long script in a map; on the corpus (Mono's
  `DefaultWsdlHelpGenerator.aspx`, 60 KB, mostly one `<script>`), that made ASP.NET 2.2x
  Prism's time. Now 1.45x. (markup.ts itself has the same cost on big inline scripts: left as
  it is, not this branch's file.)
- `tag`: the name (`[^\s>\/]+`, can hold `<`), the attributes and each quoted value (one memo
  per quote kind) are memoized: none of their ends depends on the tag's start. Names and values
  are as long as they can be: a shorter one is followed by a character nothing after it accepts.

## Planted bugs

Each was planted alone in `src/languages/aspnet.ts` (restored from a copy) and the suite run:

| Planted bug                                                      | Caught by                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `Master` tried before `MasterType` (backtracking of `(?:Type)?`) | `page-directive > page-directive[0]` matcher, random, real files                            |
| directive's `%>` allowed to start right after `<` (`<%>`)        | `directive[0]`, `tag > attr-value > directive[0]`, random                                   |
| backslash escapes only the quote in quoted values                | `tag[0]` matcher, random, long random, other whitespace                                     |
| `server` case-sensitive in the `runat` lookahead                 | `asp-script[0]` matcher, random, long random                                                |
| only `\n` ends the `runat` line (not `\r`, U+2028, U+2029)       | `asp-script[0]` matcher, random, long random                                                |
| `_` taken as the `\b` after `server`                             | `asp-script[0]` matcher, random, long random                                                |
| `<![CDATA[` case-sensitive in `<script>`/`<style>` content       | first survived; caught after adding lowercase CDATA pieces: `script[0]`, `style[0]`, random |

A second, independent review planted seven more; six were caught (the `runat` scan starting at
`s+8`, `%` refused after `</`, `<%%>` refused as a directive, the head/close `<%` alternative
allowed before `from`, `/` refused in a bare value, the `--%>` search from `s+2`). One survived:
the `]]>` search in `<script>`/`<style>` content starting at `k+10`, so an empty
`<![CDATA[]]>` never closed. It is not equivalent (`<script><![CDATA[]]></script>` lost its
`script` token): the pieces had `<![CDATA[]]>]]>` but never an empty section right before the end
tag. After adding `<script><![CDATA[]]></script>`, `<style><![CDATA[]]></style>` and
`<script><![CDATA[]]>a</script>` to the weighted pieces, random, long random and other
whitespace catch it.

## Growth

`scripts/growth.ts aspnet` (in check-language): 0 of 933 inputs grow faster than 8x. One run
flagged `|=<a b='c'>*` (ours 8.1x at 6 ms, a busy machine); measured again it is linear: 3.4x
from 64k to 256k characters (27 to 92 ms) and 3.6x from 256k to 1M (95 to 345 ms). A later run
(load average 43) flagged 12 units at 6 to 12 ms (`?></a>`, `<%:`, `<%=`, `<%@ x %>`,
`<style><![CDATA[]]></style>` and others); measured again at 64k / 256k / 1M characters (best of 3) all are linear, for example `<%@ x %>` 27 / 132 / 559 ms and `<style><![CDATA[]]></style>`
24 / 110 / 405 ms. By hand
(repeated units, ms at 4k / 16k characters, best of 3, a busy machine), Prism is quadratic where
a construct is never closed; ours is linear (to 256k and 1M characters):

| Unit                    | Prism 4k / 16k | Ours 4k / 16k / 64k                       |
| ----------------------- | -------------- | ----------------------------------------- |
| `<<`                    | 58.5 / 1265    | 10.8 / 66 / 89                            |
| `<a `                   | 18.8 / 312     | 4.2 / 16.5 / 126 (256k: 379)              |
| `<a b="c" `             | 13.7 / 221     | 2.1 / 13.5 / 31                           |
| `<%`                    | 8.8 / 142      | 18.8 (noise) / 3.6 / 24                   |
| `<%@`                   | 15.2 / 221     | 0.8 / 2.8 / 9.3                           |
| `<%--`                  | 6.2 / 96       | 0.4 / 1.6 / 6.8                           |
| `<!--<%--`              | 10.3 / 221     | 1.1 / 4.7 / 60 (256k: 108 from 27 at 64k) |
| `<script>`              | 8.5 / 130      | 4.0 / 22.5 / 96                           |
| `<style>`               | 12.3 / 139     | 7.3 / 18.3 / 108                          |
| `<script runat=server`  | 6.9 / 125      | 1.7 / 15.1 / 51                           |
| `<script runat=server>` | 13.2 / 85      | 15.2 / 26 / 71                            |

These are the `growth()` cases in `test/parity/aspnet.test.ts`. Probed too and linear in both:
quoted values never closed (`<a b="`, `<a b="\`), mixed openers (`<a b="<%`, `<%<a b="`,
`<script runat=server><%`, `<![CDATA[<script>`, `<script><![CDATA[`, `<%-- <a `, `<a <%`,
`<%= "`, `<% /*`, `<script runat=server>"` and `/*`, `<a onclick="a" `, line-per-directive
units `<% a\n`, `<%@ a\n`, `<%\n`). No rematch cascade of Prism's own was found.

## Speed

check-language: `{"files":154,"chars":2090659,"warmMs":{"ours":318,"prism":218.7},"warmRatio":1.45}`
(a later run on a loaded machine: 507.6 / 320.4 ms, 1.58x).
Most of our time is the C# inside directives and server scripts.

## For a reviewer

- The corpus is 150 GitHub files (`github.json`), Prism's 2 fixtures and 2 local Mono files.
  27 of the 154 are copies of Mono's `DefaultWsdlHelpGenerator.aspx` (129 distinct files), and
  33 are `Global.asax` (mostly a `<%@ Application %>` line). Real ASP.NET with `runat="server"`
  scripts and data-binding expressions is there, but thinner than the count suggests.
- `plainJavascript` / `plainCss` are built from our current grammars' pattern objects: if
  `javascript.ts` or `css.ts` reorder their lists, the `pattern(js, "keyword", 4)` /
  `template-string[5]` indices here must follow (the suite would fail, not pass silently).
