---
"fire-opal": minor
---

Entries `fire-opal/core` (everything but the rehype plugin: languages, themes, the token functions, `codeToHast`, `codeToHtml`, `createHighlighter`) and `fire-opal/rehype` (the plugin, also its default export). `fire-opal` is unchanged: it has all of `core` and the plugin. The entries share their modules, so languages loaded through one are loaded for all.
