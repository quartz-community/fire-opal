---
title: Themes and dark mode
---

## One theme

```js title="one-theme.mjs" test
import { codeToHtml, loadLanguages } from "fire-opal/core";
import nord from "@shikijs/themes/nord";

await loadLanguages(["ts"]);
const html = codeToHtml(code, { lang: "ts", theme: nord });
```

Colours are inline styles: no stylesheet needed.

## Light and dark, switched in CSS

With `themes`, the default theme (`light`, or the first) is written as plain colours and every
other theme as CSS variables named after its key:

```js title="two-themes.mjs" test
import { codeToHtml, loadLanguages } from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
const html = codeToHtml(code, { lang: "ts", themes: { light: githubLight, dark: githubDark } });
// <span style="color:#d73a49;--shiki-dark:#f97583">export</span>
```

Then switch to the dark variables in CSS, with the system's setting:

```css title="styles.css"
@media (prefers-color-scheme: dark) {
  .shiki,
  .shiki span {
    color: var(--shiki-dark) !important;
    background-color: var(--shiki-dark-bg) !important;
    font-style: var(--shiki-dark-font-style) !important;
    font-weight: var(--shiki-dark-font-weight) !important;
    text-decoration: var(--shiki-dark-text-decoration) !important;
  }
}
```

or with a class on the page (`html.dark .shiki, html.dark .shiki span { … }`). This is Shiki's
markup and Shiki's CSS: a site's existing dual-theme CSS keeps working.

## `light-dark()`

With `defaultColor: "light-dark()"`, each colour is CSS's `light-dark(light, dark)`, which follows
the page's `color-scheme` with no other CSS:

```js title="light-dark.mjs" test
import { codeToHtml, loadLanguages } from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
const html = codeToHtml(code, {
  lang: "ts",
  themes: { light: githubLight, dark: githubDark },
  defaultColor: "light-dark()",
});
```

```css title="styles.css"
:root {
  color-scheme: light dark;
}
```

## Every theme as variables

`defaultColor: false` writes no plain colours, only variables (`--shiki-light`, `--shiki-dark`, …),
for pages that pick the theme entirely in CSS:

```css title="styles.css"
.shiki,
.shiki span {
  color: var(--shiki-light);
  background-color: var(--shiki-light-bg);
}
```

## More than two themes

`themes` takes any keys: `{ light, dark, dim, highContrast }` gives `--shiki-dim`,
`--shiki-highContrast` and so on, switched the same way. `cssVariablePrefix` changes `--shiki-`.

## Where themes come from

Any VS Code or Shiki theme's JSON. `@shikijs/themes` has Shiki's (`github-light`, `nord`,
`catppuccin-mocha`, …); a VS Code extension's theme file works as it is. Colours are resolved by
vscode-textmate's rules, so they are Shiki's colours for the same scopes.
