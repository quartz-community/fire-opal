---
title: marked
---

marked needs no plugin. Load each block's language in `walkTokens` (marked's `async` mode), then
render the block with `codeToHtml` in a `code` renderer:

```js title="marked.mjs" test
import { Marked } from "marked";
import { codeToHtml, isLoaded, loadLanguages } from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

const themes = { light: githubLight, dark: githubDark };
const language = (lang) => lang?.match(/^\S+/)?.[0] ?? ""; // "ts title=x" → "ts"

const marked = new Marked({
  async: true,
  async walkTokens(token) {
    // unknown names are skipped
    if (token.type === "code") await loadLanguages([language(token.lang)]);
  },
  renderer: {
    code({ text, lang }) {
      const name = language(lang);
      return isLoaded(name) ? codeToHtml(text, { lang: name, themes }) + "\n" : false;
    },
  },
});

const html = await marked.parse(source);
```

- Returning `false` from the renderer leaves a block to marked: one without a language, or in a
  language Fire Opal doesn't have, becomes marked's own `<pre><code>`.
- `codeToHtml` writes the whole `<pre>`, so use a `code` renderer rather than `marked-highlight`,
  which wraps what it is given in a `<pre>` of its own.
- Without `async`, load the languages beforehand (`await loadLanguages([...])`) and drop
  `walkTokens`: highlighting itself is synchronous.

Written for marked 18, whose renderer methods take the token (`{ text, lang }`).
