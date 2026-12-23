---
"fire-opal": patch
---

A theme's `colorReplacements` is applied, as Shiki applies it, so a theme from Shiki's `highlighter.getTheme()` (which writes colours such as `inherit` as placeholders) gives Shiki's colours. Themes from `@shikijs/themes`, as Quartz uses them, are unaffected.
