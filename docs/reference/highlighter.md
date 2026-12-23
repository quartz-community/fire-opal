---
title: Highlighter instances
---

The module-level functions share one set of loaded languages. `createHighlighter` makes a
highlighter with its own, as Shiki's does, and its functions take its themes by name.

```ts title="highlighter.ts" test
import { createHighlighter } from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";

const hl = await createHighlighter({
  langs: ["ts", "md"],
  themes: [githubLight, () => import("@shikijs/themes/github-dark")],
});

const html = hl.codeToHtml(code, {
  lang: "ts",
  themes: { light: "github-light", dark: "github-dark" },
});
await hl.loadLanguage("python");
hl.getLoadedLanguages(); // ids and other names, embedded languages too
hl.dispose();
```

## Options

| Option   | What it does                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `langs`  | Languages to load, by any of their names, and modules of `fire-opal compile`. An unknown name throws.                                                            |
| `themes` | Themes to load: a theme's JSON, a function that imports it (`() => import("@shikijs/themes/…")`), or a module with it as `default`. Each is known by its `name`. |

## Members

Shiki's:

- `codeToTokensBase`, `codeToTokensWithThemes`, `codeToTokens`, `codeToHast`, `codeToHtml`: as the
  [[reference/functions|module-level functions]], with the highlighter's languages and themes by name.
- `codeToANSI(code, lang, theme, options)`: as @shikijs/cli's `codeToANSIFromHighlighter`, the
  theme by name (or as JSON).
- `loadLanguage(...langs)`, `loadTheme(...themes)`.
- `getLoadedLanguages()`: ids and other names; `getLoadedThemes()`: names; `getTheme(name)`.
- `dispose()`, also `Symbol.dispose` (`using hl = await createHighlighter(…)`). After `dispose`,
  every member throws.

## Fire Opal's languages, and your own

A highlighter loads Fire Opal's grammars by name, and grammars of your own as the modules
`fire-opal compile` writes (see [[guides/your-own-grammar|Your own grammar]]). A grammar given as
JSON, as Shiki takes custom languages, throws: compile it first.

## Separate languages

A grammar's includes resolve against the highlighter's own languages. A Markdown fence in Python is
highlighted in a highlighter that loaded Python, whatever the module-level functions or another
highlighter loaded, so tests, workers or tenants with different language sets don't affect each
other.

## Cost

Instances share the grammars' data and compiled regexes, so a second one costs only linking its
grammars. Two instances used in turn are about 5% slower than one.
