---
title: Coming from Shiki
---

Fire Opal runs Shiki's grammars and gives Shiki's scopes, so a theme colours code as Shiki colours
it. Its API has Shiki's names, options and output where it has the feature.

## The same

- `codeToHtml`, `codeToHast`, `codeToTokens`, `codeToTokensBase`, `codeToTokensWithThemes` and
  `createHighlighter` (with `loadLanguage`, `loadTheme`, `getLoadedLanguages`, `getLoadedThemes`,
  `getTheme`, `dispose`), with Shiki's options: `lang`, `theme`, `themes`, `defaultColor`
  (including `"light-dark()"` and `false`), `cssVariablePrefix`, `includeExplanation: "scopeName"`.
- @shikijs/cli's `codeToANSI` (`colorLevel`), its escape codes byte for byte for the same tokens.
- The markup: `<pre class="shiki …" style="…" tabindex="0">`, `<span class="line">`, a styled
  `<span>` per token, `--shiki-<theme>` variables. CSS written for Shiki applies.
- The rehype and markdown-it plugins: @shikijs/rehype's and @shikijs/markdown-it's options and
  markup.
- Language names: Shiki's ids and aliases (and Prism's).

## Different

| Shiki                                                   | Fire Opal                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `import { codeToHtml } from "shiki"` loads the language | Load first: `await loadLanguages([...])`. `codeToHtml` is synchronous.                                                   |
| Themes by name (`theme: "github-dark"`)                 | Themes as JSON (`import githubDark from "@shikijs/themes/github-dark"`); by name only in a highlighter that loaded them. |
| Unsupported options ignored                             | Unsupported options throw, naming them.                                                                                  |
| Oniguruma (WebAssembly) or its JavaScript engine        | Grammars compiled ahead of time to JavaScript regexes: nothing to start.                                                 |
| Token colours upper case                                | Lower case; a token can cover several of Shiki's where only the type or language changes.                                |
| Text in the default colour wrapped in a `<span>`        | Left as plain text (same rendering).                                                                                     |
| A line past Oniguruma's limits is left unscoped         | Highlighted to the end (see [[guides/how-it-works\|How it works]]).                                                      |
| `codeToANSI` from @shikijs/cli: async, theme by name    | In `fire-opal/core`: synchronous, theme as JSON (by name with a highlighter's `codeToANSI`).                             |
| A custom language: its grammar's JSON in `langs`        | Compiled first (`npx fire-opal compile`), the module in `langs` (see [[guides/your-own-grammar\|Your own grammar]]).     |

## Missing

- Transformers, decorations and `parseMetaString` (line highlighting, diffs, focus, …). With
  unified, rehype plugins that work on the hast (rehype-pretty-code's features, for example) are
  the alternative; Quartz's syntax-highlighting plugin does titles and highlighted lines this way.
- Grammar state (`grammarState`, `getLastGrammarState`): continuing highlighting from where an
  earlier piece of code left off, as editors need.

## Switching

```js title="before.mjs"
import { codeToHtml } from "shiki";

const html = await codeToHtml(code, { lang: "ts", theme: "github-dark" });
```

```js title="after.mjs" test
import { codeToHtml, loadLanguages } from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
const html = codeToHtml(code, { lang: "ts", theme: githubDark });
```

With a highlighter, only the import changes: Fire Opal's `createHighlighter` takes themes as JSON
(or functions that import them) rather than names, then its functions take them by name, as Shiki's.
