---
title: Errors
---

Fire Opal throws rather than guess: an option it would ignore, or a language it would silently
leave unhighlighted, is an error naming what's wrong. Every message starts with `fire-opal:`.

| Message                                                                                                                  | Why, and what to do                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `no language "x"`                                                                                                        | Fire Opal has no language by that name. See [[languages/index\|Languages]] for the names; use `"text"` for plain text.                |
| `the language "x" isn't loaded: await loadLanguages(["x"]) first`                                                        | It exists but isn't loaded in this set of languages (the message names the call: `loadLanguages`, or a highlighter's `loadLanguage`). |
| ``<function> doesn't support the option `x` ``                                                                           | One of Shiki's options Fire Opal doesn't have (`transformers`, `decorations`, `parseMetaString`, …).                                  |
| ``<function> needs a `theme` or `themes` ``                                                                              | No theme was given.                                                                                                                   |
| `<function> takes a theme's JSON, not a name ("x")`                                                                      | The module-level functions take themes as JSON. Names work with a highlighter's functions, for the themes it loaded.                  |
| `<function>: no theme "x" in this highlighter`                                                                           | Load it first: `createHighlighter({ themes })` or `loadTheme`.                                                                        |
| `Fire Opal has no themes of its own: load "x" as JSON`                                                                   | `loadTheme("github-dark")` or `themes: ["github-dark"]`: give the theme itself, e.g. `() => import("@shikijs/themes/github-dark")`.   |
| `createHighlighter loads Fire Opal's own grammars, by name; a grammar given as JSON (a custom language) isn't supported` | See [[guides/adding-a-grammar\|Adding a grammar]].                                                                                    |
| `defaultColor "x" is not one of the themes`                                                                              | `defaultColor` names a key of `themes`, or is `"light-dark()"` or `false`.                                                            |
| ``defaultColor "light-dark()" needs a `light` and a `dark` theme``                                                       | `light-dark()` needs `themes.light` and `themes.dark`.                                                                                |
| ``codeToTokensWithThemes needs `themes` ``                                                                               | It compares themes; for one, use `codeToTokensBase`.                                                                                  |
| ``<function> supports `includeExplanation: "scopeName"` only``                                                           | Shiki's `true` (with each scope's theme matches) isn't supported.                                                                     |
| `the highlighter is disposed`                                                                                            | It was used after `dispose()`.                                                                                                        |
