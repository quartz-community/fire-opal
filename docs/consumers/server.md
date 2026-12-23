---
title: A server
---

Make a highlighter once, at start-up, with its languages and themes loaded; each request is then
synchronous. Its functions take the themes by name.

```js title="server.mjs" test=server
import { createServer } from "node:http";
import { createHighlighter } from "fire-opal/core";

const highlighter = await createHighlighter({
  langs: ["ts", "python", "rust"],
  themes: [() => import("@shikijs/themes/github-dark")],
});

createServer(async (req, res) => {
  const lang = new URL(req.url, "http://localhost").searchParams.get("lang") ?? "text";
  let code = "";
  for await (const chunk of req) code += chunk;
  try {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(highlighter.codeToHtml(code, { lang, theme: "github-dark" }));
  } catch (e) {
    res.statusCode = 400; // a language Fire Opal doesn't have, or the highlighter didn't load
    res.end(e.message);
  }
}).listen(3000);
```

- A language the highlighter didn't load throws, naming it and how to load it
  (`await highlighter.loadLanguage("…")`). Load on demand where requests can name any language;
  loading a language again costs nothing.
- Highlighting time grows linearly with the code, one long line included, so a request can't make
  the highlighter backtrack for minutes. Limit the request size as for any other work.
- Several highlighters can coexist (one per tenant, per worker); they share the grammars' data and
  compiled regexes. See [[reference/highlighter|Highlighter instances]].

The same code runs on Bun and Deno (`Deno.serve`, `Bun.serve`): see [[guides/runtimes|Runtimes]].
