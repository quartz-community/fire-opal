---
title: Functions
---

All are exported by `fire-opal` and `fire-opal/core`. The module-level functions share one set of
loaded languages; a [[reference/highlighter|highlighter]] has its own, and the same output
functions as members.

## Languages

| Function                     | What it does                                                                                                                                                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadLanguages(names)`       | Loads languages by any of their names (unknown names are skipped), with the languages they embed, and modules of `fire-opal compile` ([[guides/your-own-grammar\|your own grammars]]); resolves to their ids. Loading a language again costs nothing. |
| `hasScopes(name)`            | Whether Fire Opal has the language.                                                                                                                                                                                                                   |
| `isLoaded(name)`             | Whether it is loaded.                                                                                                                                                                                                                                 |
| `fenceLanguages(host, info)` | The languages Markdown's, MDX's, MDC's or AsciiDoc's grammar embeds for a code block's info string (` ```py `, `[source,py]`), by the host's own fence rules, once the host is loaded. See [[guides/languages\|embedded languages]].                  |

````js title="languages.mjs" test
import { fenceLanguages, hasScopes, isLoaded, loadLanguages } from "fire-opal/core";

hasScopes("py"); // true
isLoaded("py"); // false
const ids = await loadLanguages(["py", "markdown", "no-such-language"]); // ["python", "markdown"]
fenceLanguages("markdown", "rpy"); // ["python"]: Markdown's grammar highlights ```rpy as Python
````

## Outputs

Every output takes `lang` (any of a language's names; default `"text"`) and the
[[reference/theme-options|theme options]]. `text`, `plaintext`, `txt` and `plain` are plain text,
loaded or not. A language Fire Opal doesn't have, or hasn't loaded, throws.

| Function                                         | Returns                                                                                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `codeToHtml(code, options)`                      | Shiki's `codeToHtml`: a `<pre class="shiki">` as a string, byte for byte what `hast-util-to-html` writes for `codeToHast`'s tree.     |
| `codeToHast(code, options)`                      | Shiki's `codeToHast`: a hast root with one `<pre>`.                                                                                   |
| `codeToTokensBase(code, { lang, theme })`        | Tokens per line: `{ content, offset, color, fontStyle }`. `includeExplanation: "scopeName"` adds each token's scopes (`explanation`). |
| `codeToTokensWithThemes(code, { lang, themes })` | Tokens per line with their style in each theme (`variants`, by the themes' keys).                                                     |
| `codeToTokens(code, options)`                    | `{ tokens, fg, bg, themeName, rootStyle }`; with `themes` (and `defaultColor`, `cssVariablePrefix`), each token's `htmlStyle`.        |
| `codeToANSI(code, lang, theme, { colorLevel })`  | @shikijs/cli's `codeToANSI`, synchronous: escape codes for a terminal. See below.                                                     |

`fontStyle` is vscode-textmate's bits: 1 italic, 2 bold, 4 underline, 8 strikethrough. Colours are
lower case. An option Fire Opal doesn't support (Shiki's `transformers`, `decorations`, …) throws,
naming it, rather than being ignored.

### `codeToANSI`

```js title="ansi.mjs" test
import { codeToANSI, loadLanguages } from "fire-opal/core";
import nord from "@shikijs/themes/nord";

await loadLanguages(["ts"]);
process.stdout.write(codeToANSI(code, "ts", nord));
process.stdout.write(codeToANSI(code, "ts", nord, { colorLevel: 1 })); // 16 colours
```

- Takes the language and the theme (its JSON; a highlighter's `codeToANSI` takes a loaded theme's
  name too) as arguments, as @shikijs/cli's does, and returns the code with escape codes for each
  token's colour, bold, italic, underline and strikethrough. Every line ends in `\n`.
- `colorLevel`: `3` truecolor (the default), `2` 256 colours, `1` 16 colours, `0` plain text. It
  doesn't depend on the terminal, which may not be the one that shows the output.
- The bytes are @shikijs/cli's for the same tokens, at every colour level: a colour with alpha
  blended over black for a dark theme and over white for a light one, and converted to 256 or 16
  colours as `ansis` converts it. Fire Opal's tokens can be longer than Shiki's where the style
  doesn't change, so the bytes can differ from Shiki's own output where the terminal shows no
  difference.

## Lower level

| Function                                | What it does                                                                                                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scopeTokenizerFor(name)`               | `(code) => [{ content, scopes }]`: each piece's TextMate scope stack, outermost first, as one space-separated string. Undefined for an unknown language; throws for one not loaded. |
| `compileTheme(theme)`                   | A theme compiled once (cached per object), as `Theme`.                                                                                                                              |
| `highlightWithTheme(code, name, theme)` | Tokens with their colour and font style, neighbours of the same style merged, the whole code at once (lines not split).                                                             |
| `themedHast(tokens, theme)`             | Those tokens as hast `<span>`s (text in the theme's foreground colour stays plain).                                                                                                 |

```js title="lower-level.mjs" test
import {
  compileTheme,
  highlightWithTheme,
  loadLanguages,
  scopeTokenizerFor,
  themedHast,
} from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
scopeTokenizerFor("ts")("let a = 1");
// [{ content: "let", scopes: "source.ts meta.var.expr.ts storage.type.ts" }, …]

const theme = compileTheme(githubDark);
const tokens = highlightWithTheme("let a = 1", "ts", theme);
const spans = themedHast(tokens, theme);
```
