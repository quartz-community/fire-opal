---
title: Theme options
---

Every output (`codeToHtml`, `codeToHast`, the token functions) and both plugins take these, as
Shiki's do.

| Option              | Default                       | What it does                                                                                                                                                                                                                                                                                                                   |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `theme`             |                               | One theme.                                                                                                                                                                                                                                                                                                                     |
| `themes`            |                               | Several, by key (`{ light, dark, … }`). The default one's colours are written as `color` / `background-color`, the others' as CSS variables (`--shiki-dark`, `--shiki-dark-bg`); every theme's font styles as variables (`--shiki-light-font-style`, `--shiki-dark-font-weight`, …). A theme given as `undefined` is left out. |
| `defaultColor`      | `"light"`, or the first theme | The theme written as plain colours. `"light-dark()"`: CSS's `light-dark()` of the `light` and `dark` themes. `false`: every theme as variables only.                                                                                                                                                                           |
| `cssVariablePrefix` | `"--shiki-"`                  | The variables' prefix.                                                                                                                                                                                                                                                                                                         |

## What a theme is

A theme is a VS Code or Shiki theme's JSON (`tokenColors`, or Shiki's `settings`, and `colors`), or
a `Theme` from `compileTheme`. `@shikijs/themes` has Shiki's themes; a VS Code extension's theme file
works as it is. Fire Opal ships no themes.

Colours are resolved by vscode-textmate's rules, so they are Shiki's. A theme's
`colorReplacements` is applied as Shiki applies it.

The module-level functions take a theme's JSON, never a name. A [[reference/highlighter|highlighter]]'s
functions take the names of the themes it loaded.

See [[guides/themes|Themes and dark mode]] for the CSS that switches between themes.
