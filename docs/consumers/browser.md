---
title: The browser
---

Fire Opal runs in the browser as it does on a server: no WebAssembly, nothing to fetch but
JavaScript. Bundle it with any bundler that splits code (Vite, Rollup, webpack, esbuild with
`splitting`): each grammar is a chunk of its own, imported by `loadLanguages`, so a page downloads
only the languages it loads.

```js title="main.js" test=bundle
import { codeToHtml, loadLanguages } from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";

for (const block of document.querySelectorAll("pre > code[class*='language-']")) {
  const lang = block.className.match(/language-(\S+)/)[1];
  const [id] = await loadLanguages([lang]); // unknown names are skipped
  if (!id) continue;
  block.parentElement.outerHTML = codeToHtml(block.textContent, { lang: id, theme: githubLight });
}
```

- Import `fire-opal/core`: the plugins aren't needed in a page.
- Themes are JSON: importing one adds it to the bundle. Import it dynamically
  (`await import("@shikijs/themes/github-dark")`) to load it only when needed.
- The engine needs regex lookbehind, Unicode property escapes, the `d` flag and `Object.hasOwn`:
  Chrome and Edge 90, Firefox 88, Safari 16.4 and later. CI runs a smoke test in Chrome.

Highlighting a large document blocks the main thread while it runs (about as long as Shiki's warm
highlighting, much less than Shiki's first). For editors or very large pages, highlight in a Web
Worker and send the HTML back.
