---
"@quartz-community/opal": minor
---

Rich tokens: `tokens: "rich"` (in `tokenizerFor`, `rehypeOpal` and `highlightElement`) adds tokens for what Obsidian leaves plain in TypeScript, TSX and JavaScript: type references (`class-name`), property keys (`property`), parameters (`parameter`), property access (`property-access`) and function-valued keys and constants (`function`). Obsidian's tokens are never changed; the default stays `"obsidian"`, exactly Obsidian's reading view.
