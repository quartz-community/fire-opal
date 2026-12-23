---
title: markdown-it
---

`fire-opal/markdown-it` is @shikijs/markdown-it's plugin with Fire Opal: the same options and
markup (Shiki's `<pre>`, the fence's `language-…` class and attributes on `<code>`).

```js title="markdown-it.mjs" test
import MarkdownIt from "markdown-it";
import markdownItFireOpal from "fire-opal/markdown-it";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

const md = MarkdownIt().use(
  await markdownItFireOpal({
    langs: ["ts", "python"], // default: every language (about 2 s to load them all)
    themes: { light: githubLight, dark: githubDark },
    fallbackLanguage: "text",
  }),
);

const html = md.render(source);
```

## Options

| Option              | Default        | What it does                                                                                                     |
| ------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------- |
| `langs`             | every language | The languages to load.                                                                                           |
| `theme` / `themes`  |                | The theme, or several by name; with `defaultColor` and `cssVariablePrefix` as for [[consumers/unified\|rehype]]. |
| `defaultLanguage`   | `"text"`       | The language of a fence without one.                                                                             |
| `fallbackLanguage`  |                | The language of a fence in a language that isn't loaded.                                                         |
| `trimEndingNewline` | `true`         | Drop the code's last newline.                                                                                    |

As in Shiki, a fence in a language that isn't loaded **throws** unless `fallbackLanguage` is set.
Shiki's other options (`transformers`, `parseMetaString`, `langAlias`, …) throw too.

## Your own highlighter

`fromHighlighter(highlighter, options)` and `setupMarkdownIt(md, highlighter, options)` take a
highlighter of yours ([[reference/highlighter|createHighlighter]]), whose themes are then given by
name. Loading is then up to you, and the plugin is synchronous:

```js title="from-highlighter.mjs" test
import MarkdownIt from "markdown-it";
import { createHighlighter } from "fire-opal/core";
import { fromHighlighter } from "fire-opal/markdown-it";

const highlighter = await createHighlighter({
  langs: ["ts", "python"],
  themes: [() => import("@shikijs/themes/github-dark")],
});
const md = MarkdownIt().use(
  fromHighlighter(highlighter, { theme: "github-dark", fallbackLanguage: "text" }),
);

const html = md.render(source);
```

## Versions

markdown-it 14 and 15. It is an optional peer dependency: the plugin never imports it, and its
types describe only what it uses, so `@types/markdown-it` (for 14) works too.
