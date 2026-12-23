---
"fire-opal": minor
---

`codeToHtml(code, options)`: one piece of code as an HTML string, Shiki's `codeToHtml`, for consumers that want a string (markdown-it, marked, server code). It writes the `<pre>` directly, byte for byte the string `hast-util-to-html` writes for `codeToHast`'s tree, and takes the same options and throws the same errors as `codeToHast`.
