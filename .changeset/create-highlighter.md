---
"fire-opal": minor
---

`createHighlighter({ langs, themes })`: a highlighter with its own languages and themes, as Shiki's. Its `codeToTokensBase`, `codeToTokensWithThemes`, `codeToTokens`, `codeToHast` and `codeToHtml` take its themes by name, and it has Shiki's `loadLanguage`, `loadTheme`, `getLoadedLanguages`, `getLoadedThemes`, `getTheme` and `dispose`. A grammar's includes resolve against the highlighter's own languages (a Markdown fence is highlighted in the languages that highlighter loaded), apart from the module-level functions' and other highlighters'. Grammar data and compiled regexes are shared between instances.
