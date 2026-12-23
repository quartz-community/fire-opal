---
"fire-opal": minor
---

`fire-opal/markdown-it`: a markdown-it plugin, @shikijs/markdown-it's with Fire Opal. `md.use(await markdownItFireOpal({ langs, theme | themes, … }))`, or `fromHighlighter(highlighter, options)` with a highlighter of yours. The same options (`defaultLanguage`, `fallbackLanguage`, `trimEndingNewline` and the theme options) and markup as Shiki's plugin: a fence in a language that isn't loaded throws unless `fallbackLanguage` is set. markdown-it 14 and 15; it is an optional peer dependency and never imported.
