---
title: Astro
---

## Markdown

Astro's Markdown takes the [[consumers/unified|rehype plugin]], with Astro's own highlighting turned
off:

```js title="astro.config.mjs" test=astro
import { defineConfig } from "astro/config";
import { unified } from "@astrojs/markdown-remark";
import rehypeFireOpal from "fire-opal/rehype";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

export default defineConfig({
  markdown: {
    syntaxHighlight: false,
    processor: unified({
      rehypePlugins: [[rehypeFireOpal, { themes: { light: githubLight, dark: githubDark } }]],
    }),
  },
});
```

`syntaxHighlight: false` belongs under `markdown`, not in `unified()`: without it, Astro's Shiki
highlights the blocks first and Fire Opal finds none left to highlight.

## Components

In a component, load the language in the frontmatter and set the HTML:

```astro title="src/pages/page.astro" test=astro-page
---
import { codeToHtml, loadLanguages } from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["python"]);
const html = codeToHtml("print('hi')", { lang: "python", theme: githubDark });
---
<Fragment set:html={html} />
```

Written for Astro 7, where `markdown.processor: unified(…)` replaces the deprecated
`markdown.rehypePlugins` (which earlier versions use: `rehypePlugins: [[rehypeFireOpal, {…}]]`).
