---
"@quartz-community/opal": minor
---

Rich tokens: `tokens: "rich"` (in `tokenizerFor`, `rehypeOpal` and `highlightElement`) adds tokens for what Obsidian leaves plain in TypeScript, TSX and JavaScript: type references (`class-name`), property keys (`property`), parameters (`parameter`), property access (`property-access`) and function-valued keys and constants (`function`). Python gets rich tokens too: type hints (`class-name`: annotations, return types, generics, base classes, exceptions), calls (`function`), attribute reads (`property-access`), parameters and keyword arguments (`parameter`) and class fields (`property`). Obsidian's tokens are never changed; the default stays `"obsidian"`, exactly Obsidian's reading view.

Go gets rich tokens: types (`class-name`: in signatures, fields, declarations, composite literals, type parameters, assertions and type switches), parameters, results and receivers (`parameter`), struct fields and composite-literal keys (`property`) and field reads (`property-access`).
