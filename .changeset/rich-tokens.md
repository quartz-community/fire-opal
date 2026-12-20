---
"@quartz-community/opal": minor
---

Rich tokens: `tokens: "rich"` (in `tokenizerFor`, `rehypeOpal` and `highlightElement`) adds tokens for what Obsidian leaves plain in TypeScript, TSX and JavaScript: type references (`class-name`), property keys (`property`), parameters (`parameter`), property access (`property-access`) and function-valued keys and constants (`function`). Python gets rich tokens too: type hints (`class-name`: annotations, return types, generics, base classes, exceptions), calls (`function`), attribute reads (`property-access`), parameters and keyword arguments (`parameter`) and class fields (`property`). Obsidian's tokens are never changed; the default stays `"obsidian"`, exactly Obsidian's reading view.

Java gets rich tokens: parameters (methods, constructors, records, lambdas, `catch`) and annotation arguments (`parameter`), fields and enum constants (`property`), field access (`property-access`), lowercase types and casts' types (`class-name`).

C# gets rich tokens: parameters (`out`/`ref`/`params`, lambdas, delegates, indexers, `catch`), fields, properties, events, enum members, object initializers' members and tuple element names (`property`), member access (`property-access`), casts' types (`class-name`).

Kotlin gets rich tokens: types (`class-name`: annotations, generics, `as`/`is`, receivers, supertypes, class names), parameters, named arguments and lambda parameters (`parameter`), class properties and enum entries (`property`), member access (`property-access`) and generic and trailing-lambda calls (`function`).

Go gets rich tokens: types (`class-name`: in signatures, fields, declarations, composite literals, type parameters, assertions and type switches), parameters, results and receivers (`parameter`), struct fields and composite-literal keys (`property`) and field reads (`property-access`).

Rust gets rich tokens: parameters of functions and closures (`parameter`), struct, variant and struct-literal fields (`property`), field reads (`property-access`) and lower-case types such as `c_int` (`class-name`).

Lua gets rich tokens: parameters (`parameter`), field reads (`property-access`), calls with a string argument (`function`) and table constructors' field names (`property`).

PHP gets rich tokens: the class before `::` and every interface after `implements` (`class-name`), and named arguments (`parameter`).

Ruby gets rich tokens: constants (`class-name`: `Foo::Bar`, base classes, rescued classes), calls with and without parentheses (`function`), methods on a receiver (`property-access`), and method, block and lambda parameters (`parameter`).
