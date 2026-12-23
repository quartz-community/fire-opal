---
title: Eleventy
---

Eleventy's Markdown is markdown-it, so it takes Fire Opal's [[consumers/markdown-it|markdown-it plugin]].
The plugin is made asynchronously (it loads the languages), and Eleventy's configuration function
can be async:

```js title="eleventy.config.js" test=eleventy
import markdownItFireOpal from "fire-opal/markdown-it";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

export default async function (eleventyConfig) {
  const fireOpal = await markdownItFireOpal({
    langs: ["ts", "python", "html"],
    themes: { light: githubLight, dark: githubDark },
    fallbackLanguage: "text",
  });
  eleventyConfig.amendLibrary("md", (md) => md.use(fireOpal));
}
```

- `langs` defaults to every language, which takes about 2 seconds to load; list yours to start
  faster.
- With `fallbackLanguage`, a fence in a language you didn't list is plain text instead of an error.
- Add the CSS that switches to the dark theme: see [[guides/themes|Themes and dark mode]].

Written for Eleventy 3, whose configuration can be an async ES module.
