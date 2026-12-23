---
title: Errors
---

Fire Opal throws rather than guess: an option it would ignore, or a language it would silently
leave unhighlighted, is an error naming what's wrong. Every message starts with `fire-opal:`.

| Message                                                                                            | Why, and what to do                                                                                                                   |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `no language "x"`                                                                                  | Fire Opal has no language by that name. See [[languages/index\|Languages]] for the names; use `"text"` for plain text.                |
| `the language "x" isn't loaded: await loadLanguages(["x"]) first`                                  | It exists but isn't loaded in this set of languages (the message names the call: `loadLanguages`, or a highlighter's `loadLanguage`). |
| ``<function> doesn't support the option `x` ``                                                     | One of Shiki's options Fire Opal doesn't have (`transformers`, `decorations`, `parseMetaString`, …).                                  |
| ``<function> needs a `theme` or `themes` ``                                                        | No theme was given.                                                                                                                   |
| `codeToANSI's colorLevel is 0, 1, 2 or 3`                                                          | `3` truecolor, `2` 256 colours, `1` 16 colours, `0` plain text.                                                                       |
| `<function> takes a theme's JSON, not a name ("x")`                                                | The module-level functions take themes as JSON. Names work with a highlighter's functions, for the themes it loaded.                  |
| `<function>: no theme "x" in this highlighter`                                                     | Load it first: `createHighlighter({ themes })` or `loadTheme`.                                                                        |
| `Fire Opal has no themes of its own: load "x" as JSON`                                             | `loadTheme("github-dark")` or `themes: ["github-dark"]`: give the theme itself, e.g. `() => import("@shikijs/themes/github-dark")`.   |
| `a grammar given as JSON can't be loaded: compile it first`                                        | Compile it with `fire-opal compile` and load the module: see [[guides/your-own-grammar\|Your own grammar]].                           |
| `the language "x" was compiled by fire-opal … for grammar format N; this fire-opal reads format M` | The module was compiled by another fire-opal: compile it again with the one you run.                                                  |
| `defaultColor "x" is not one of the themes`                                                        | `defaultColor` names a key of `themes`, or is `"light-dark()"` or `false`.                                                            |
| ``defaultColor "light-dark()" needs a `light` and a `dark` theme``                                 | `light-dark()` needs `themes.light` and `themes.dark`.                                                                                |
| ``codeToTokensWithThemes needs `themes` ``                                                         | It compares themes; for one, use `codeToTokensBase`.                                                                                  |
| ``<function> supports `includeExplanation: "scopeName"` only``                                     | Shiki's `true` (with each scope's theme matches) isn't supported.                                                                     |
| `the highlighter is disposed`                                                                      | It was used after `dispose()`.                                                                                                        |
