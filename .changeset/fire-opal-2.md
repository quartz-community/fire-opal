---
"fire-opal": major
---

Opal is now **fire-opal** (`npm i fire-opal`; was `@quartz-community/opal`), a fast TextMate-grammar highlighter: Shiki's scopes and themes, exactly, without Oniguruma.

- **TextMate grammars only.** The Prism mode (Prism's tokens, `tokenizerFor`, `fire-opal/prism`, `styles.css`) and the `tokens: "rich"` option are removed. Shiki 4.7's grammars run on fire-opal's own engine (243 of 245 scope-exact with Shiki), plus grammars for languages Shiki doesn't have or can't ship under a permissive licence: 390 languages, all MIT, Apache-2.0, BSD, ISC, Unlicense or the TextMate bundles' grant (see `LICENSE-THIRD-PARTY.md`).
- **Grammars load on demand:** `await loadLanguages(["python", "cpp"])` (any alias, including Prism's and Obsidian's names), then `scopeTokenizerFor`, `highlightWithTheme` and `themedHast` are synchronous. The main entry is about 100 KB and imports in a few milliseconds.
- **Themes:** any Shiki / VS Code theme (`compileTheme`, `Theme`).
- **rehype:** `rehypeFireOpal` (the default export), Shiki-compatible markup with one theme or several as CSS variables (`themes: { light, dark }`).
