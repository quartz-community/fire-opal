---
"@quartz-community/opal": minor
---

Rich tokens: `tokens: "rich"` (in `tokenizerFor`, `rehypeOpal` and `highlightElement`) adds tokens for what Obsidian leaves plain in TypeScript, TSX and JavaScript: type references (`class-name`), property keys (`property`), parameters (`parameter`), property access (`property-access`) and function-valued keys and constants (`function`). Python gets rich tokens too: type hints (`class-name`: annotations, return types, generics, base classes, exceptions), calls (`function`), attribute reads (`property-access`), parameters and keyword arguments (`parameter`) and class fields (`property`). Obsidian's tokens are never changed; the default stays `"obsidian"`, exactly Obsidian's reading view.

Lua gets rich tokens: parameters (`parameter`), field reads (`property-access`), calls with a string argument (`function`) and table constructors' field names (`property`).

PHP gets rich tokens: the class before `::` and every interface after `implements` (`class-name`), and named arguments (`parameter`).

Ruby gets rich tokens: constants (`class-name`: `Foo::Bar`, base classes, rescued classes), calls with and without parentheses (`function`), methods on a receiver (`property-access`), and method, block and lambda parameters (`parameter`).
