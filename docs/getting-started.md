---
title: Getting started
---

## Install

```bash
npm install fire-opal
```

Fire Opal runs on Node 22 or later, Bun, Deno and in browsers (see [[guides/runtimes|Runtimes]]).
It ships no themes: use any VS Code or Shiki theme's JSON. [`@shikijs/themes`](https://www.npmjs.com/package/@shikijs/themes)
has Shiki's:

```bash
npm install @shikijs/themes
```

## Highlight some code

Load the languages you need, then highlight. Loading is asynchronous (it imports the grammar);
highlighting is synchronous.

```js title="highlight.mjs" test
import { codeToHtml, loadLanguages } from "fire-opal";
import githubLight from "@shikijs/themes/github-light";

await loadLanguages(["ts", "python"]); // any of a language's names: "typescript", "py", …

const html = codeToHtml("const answer: number = 42;", { lang: "ts", theme: githubLight });
// <pre class="shiki github-light" style="background-color:#fff;color:#24292e" tabindex="0"><code>…
```

`codeToHtml` returns the markup Shiki's `codeToHtml` returns: a `<pre class="shiki">`, a
`<span class="line">` per line and a styled `<span>` per token.

## Light and dark

Give several themes by name. The first (or `light`) is written as plain colours, the others as CSS
variables you switch to in CSS (see [[guides/themes|Themes and dark mode]]):

```js title="dual-themes.mjs" test
import { codeToHtml, loadLanguages } from "fire-opal";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
const html = codeToHtml(code, { lang: "ts", themes: { light: githubLight, dark: githubDark } });
```

## Entries

| Import                  | What it has                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `fire-opal`             | everything; its default export is the rehype plugin                                  |
| `fire-opal/core`        | everything but the plugins: languages, themes, tokens, `codeToHast`, `codeToHtml`, … |
| `fire-opal/rehype`      | the rehype plugin                                                                    |
| `fire-opal/markdown-it` | the markdown-it plugin                                                               |

The entries share their modules, so languages loaded through one are loaded for all.

## Next

- Using a Markdown pipeline or framework? See [[consumers/index|Use it with…]].
- Want several sets of languages, or themes by name? See [[reference/highlighter|Highlighter instances]].
- Coming from Shiki? See [[guides/coming-from-shiki|Coming from Shiki]].
