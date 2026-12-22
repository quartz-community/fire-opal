---
"fire-opal": major
---

Opal is now **fire-opal** (`npm i fire-opal`; was `@quartz-community/opal`), a fast TextMate-grammar highlighter: Shiki's scopes and themes, exactly, without Oniguruma.

- **TextMate grammars only.** The Prism mode (Prism's tokens, `tokenizerFor`, `fire-opal/prism`, `styles.css`) and the `tokens: "rich"` option are removed. Shiki 4.7's grammars run on fire-opal's own engine (243 of 245 scope-exact with Shiki), plus grammars for languages Shiki doesn't have or can't ship under a permissive licence: 390 languages, all MIT, Apache-2.0, BSD, ISC, Unlicense or the TextMate bundles' grant (see `LICENSE-THIRD-PARTY.md`).
- **Grammars load on demand:** `await loadLanguages(["python", "cpp"])` (any alias, including Prism's and Obsidian's names), then `scopeTokenizerFor`, `highlightWithTheme` and `themedHast` are synchronous. The main entry is about 100 KB and imports in a few milliseconds.
- **`fenceLanguages(host, info)`:** the languages Markdown's (MDX's, MDC's, AsciiDoc's) grammar embeds for a code block's info string, by its own fence rules (`rpy` is Python there, `pl` Perl): load those to highlight the block as the host does.
- **Themes:** any Shiki / VS Code theme (`compileTheme`, `Theme`), normalised as Shiki does: a theme without editor colours gets Shiki's (by `type`: `#bbbbbb` on `#1e1e1e` dark, `#333333` on `#fffffe` light), and colours that aren't hex (`var(--k)`, Shiki's css-variables theme) are kept. `FontStyle` is a plain object (`FontStyle.Italic`, …) and a type, no longer a `const enum` (it works under `isolatedModules`).
- **rehype:** `rehypeFireOpal` (the default export), Shiki-compatible markup with one theme or several as CSS variables (`themes: { light, dark }`). With several themes, every theme's font styles are variables as in Shiki (`--shiki-light-font-style`, `--shiki-dark-font-weight`, …; the default theme's were plain `font-style` / `font-weight` before), `defaultColor: "light-dark()"` is supported, themes given as `undefined` are left out, and `\r\n` line ends give the same lines as `\n`.
- **CommonJS:** `require("fire-opal")` works (Node 22's `require(esm)`).
