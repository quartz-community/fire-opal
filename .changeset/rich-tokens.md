---
"@quartz-community/opal": minor
---

Rich tokens: `tokens: "rich"` (in `tokenizerFor`, `rehypeOpal` and `highlightElement`) adds tokens for what Obsidian leaves plain in TypeScript, TSX and JavaScript: type references (`class-name`), property keys (`property`), parameters (`parameter`), property access (`property-access`) and function-valued keys and constants (`function`). Python gets rich tokens too: type hints (`class-name`: annotations, return types, generics, base classes, exceptions), calls (`function`), attribute reads (`property-access`), parameters and keyword arguments (`parameter`) and class fields (`property`). Obsidian's tokens are never changed; the default stays `"obsidian"`, exactly Obsidian's reading view.

Java gets rich tokens: parameters (methods, constructors, records, lambdas, `catch`) and annotation arguments (`parameter`), fields and enum constants (`property`), field access (`property-access`), lowercase types and casts' types (`class-name`).

C# gets rich tokens: parameters (`out`/`ref`/`params`, lambdas, delegates, indexers, `catch`), fields, properties, events, enum members, object initializers' members and tuple element names (`property`), member access (`property-access`), casts' types (`class-name`).

Kotlin gets rich tokens: types (`class-name`: annotations, generics, `as`/`is`, receivers, supertypes, class names), parameters, named arguments and lambda parameters (`parameter`), class properties and enum entries (`property`), member access (`property-access`) and generic and trailing-lambda calls (`function`).

C gets rich tokens: parameters of definitions, prototypes and function pointers (`parameter`), struct and union fields, bit fields, enum constants and designated initializers (`property`), member access `.x`/`->x` (`property-access`), and the types Prism misses where only a type can be: declarations, parameters, members, typedefs, casts and `sizeof` (`class-name`). Ambiguous code (`a * b;`, `(a) - b`) stays plain unless the name is a known type.

C++ gets C's rich tokens and its own: scopes (`std::`, `ns::`), template arguments (`std::vector<int>`, told from comparisons by a bounded scan), alias and trailing return types and `new T` (`class-name`); lambda, operator, constructor and template (`int N`) parameters (`parameter`); class members and brace member initializers `x_{v}` (`property`). `a < b > c;` and `Foo x(a, b)` stay plain where they could be expressions or variables.
