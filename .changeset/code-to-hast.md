---
"fire-opal": minor
---

`codeToHast(code, { lang, theme | themes, defaultColor, cssVariablePrefix })`: one piece of code as hast, in the markup the rehype plugin writes (Shiki's `codeToHast`), for consumers without rehype. Plain text for Shiki's plain-text languages (`text`, the default). An option Fire Opal doesn't support (Shiki's `transformers`, …) is an error naming it, not ignored. The rehype plugin's output is unchanged.
