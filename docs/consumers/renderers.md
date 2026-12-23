---
title: Your own renderer
---

For output other than Shiki's HTML (a canvas, React elements, an editor), take the tokens and
render them yourself. The token functions have Shiki's names and shapes. For a terminal,
`codeToANSI` does it already (see [[reference/functions#codetoansi|`codeToANSI`]]): font styles,
colours with alpha, and 256 or 16 colours, as @shikijs/cli's.

## Tokens per line

```js title="tokens.mjs" test
import { codeToTokensBase, loadLanguages } from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
const lines = codeToTokensBase(code, { lang: "ts", theme: githubDark });
// [[{ content: "export", offset: 0, color: "#f97583", fontStyle: 0 }, …], …]

const ansi = lines
  .map((line) =>
    line
      .map(({ content, color }) => {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
        return `\x1b[38;2;${r};${g};${b}m${content}\x1b[0m`;
      })
      .join(""),
  )
  .join("\n");
```

- `fontStyle` is vscode-textmate's bits: 1 italic, 2 bold, 4 underline, 8 strikethrough.
- `includeExplanation: "scopeName"` adds each token's TextMate scopes (`explanation`).
- Colours are lower case (Shiki's token colours are upper case). A token can cover several of
  Shiki's where only the token type or the language changes, which doesn't show.

## Several themes

`codeToTokensWithThemes` gives each token's style in every theme (`variants`, by the themes' keys);
`codeToTokens` gives `{ tokens, fg, bg, themeName, rootStyle }`, and with `themes`, each token's
`htmlStyle` (the CSS Shiki writes for it):

```js title="token-themes.mjs" test
import { codeToTokens, loadLanguages } from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
const { tokens, rootStyle } = codeToTokens(code, {
  lang: "ts",
  themes: { light: githubLight, dark: githubDark },
});
// tokens[0][0].htmlStyle: { color: "#d73a49", "--shiki-dark": "#f97583" }
```

## Hast

`codeToHast(code, options)` returns Shiki's `codeToHast` tree (a root with one `<pre>`), for
pipelines that work on hast: rehype plugins, `hast-util-to-jsx-runtime` for React, Vue or Solid.

## Scopes

`scopeTokenizerFor(lang)` gives `(code) => [{ content, scopes }]`: each piece of code with its
TextMate scope stack, uncoloured, for classifying tokens yourself (Quartz's syntax-highlighting
plugin names Obsidian's token types this way).

See [[reference/functions|Functions]] for every function and option.
