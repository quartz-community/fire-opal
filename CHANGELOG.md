# @quartz-community/opal

## 1.1.0

### Minor Changes

- 1a72f20: Rich tokens: `tokens: "rich"` (in `tokenizerFor`, `rehypeOpal` and `highlightElement`) adds tokens for what Obsidian leaves plain in TypeScript, TSX and JavaScript: type references (`class-name`), property keys (`property`), parameters (`parameter`), property access (`property-access`) and function-valued keys and constants (`function`). Python gets rich tokens too: type hints (`class-name`: annotations, return types, generics, base classes, exceptions), calls (`function`), attribute reads (`property-access`), parameters and keyword arguments (`parameter`) and class fields (`property`). Obsidian's tokens are never changed; the default stays `"obsidian"`, exactly Obsidian's reading view.

  Java gets rich tokens: parameters (methods, constructors, records, lambdas, `catch`) and annotation arguments (`parameter`), fields and enum constants (`property`), field access (`property-access`), lowercase types and casts' types (`class-name`).

  C# gets rich tokens: parameters (`out`/`ref`/`params`, lambdas, delegates, indexers, `catch`), fields, properties, events, enum members, object initializers' members and tuple element names (`property`), member access (`property-access`), casts' types (`class-name`).

  Kotlin gets rich tokens: types (`class-name`: annotations, generics, `as`/`is`, receivers, supertypes, class names), parameters, named arguments and lambda parameters (`parameter`), class properties and enum entries (`property`), member access (`property-access`) and generic and trailing-lambda calls (`function`).

  Go gets rich tokens: types (`class-name`: in signatures, fields, declarations, composite literals, type parameters, assertions and type switches), parameters, results and receivers (`parameter`), struct fields and composite-literal keys (`property`) and field reads (`property-access`).

  Rust gets rich tokens: parameters of functions and closures (`parameter`), struct, variant and struct-literal fields (`property`), field reads (`property-access`) and lower-case types such as `c_int` (`class-name`).

  Lua gets rich tokens: parameters (`parameter`), field reads (`property-access`), calls with a string argument (`function`) and table constructors' field names (`property`).

  PHP gets rich tokens: the class before `::` and every interface after `implements` (`class-name`), and named arguments (`parameter`).

  Ruby gets rich tokens: constants (`class-name`: `Foo::Bar`, base classes, rescued classes), calls with and without parentheses (`function`), methods on a receiver (`property-access`), and method, block and lambda parameters (`parameter`).

  Swift gets rich tokens: parameters and argument labels (`func f(_ a: T, to b: U)`, `init`, `subscript`), labelled arguments in calls and subscripts, closure parameters (`{ [weak self] a, b in }`) (`parameter`), a type's `let`/`var` members and enum cases (`property`), member access and implicit members (`.red`) (`property-access`), and trailing-closure and generic calls (`function`); conditions (`if x {`) call no trailing closure.

  Dart gets rich tokens: lowercase types (`int`, `double`, also before a function's name and after `as`/`is`) (`class-name`), parameters, named, optional and field-initialising parameters (`{required int a, this.x}`), named arguments and lambda parameters (`parameter`), fields, getters and enum values (`property`), member access and cascades (`..x`) (`property-access`), and generic calls (`function`).

  Scala gets rich tokens: types (`class-name`: after `:`, in `[…]`, `new T`, `extends`/`with`, `type X =`, case patterns' types and extractors), `def` names, calls and generic calls (`function`), parameters (all parameter lists, `implicit`/`using`), named arguments and lambda parameters (`parameter`), `val`/`var` members of classes, objects and traits and Scala 3 enum cases (`property`), and member access (`property-access`); infix calls (`xs map f`) and packages stay plain.

  C gets rich tokens: parameters of definitions, prototypes and function pointers (`parameter`), struct and union fields, bit fields, enum constants and designated initializers (`property`), member access `.x`/`->x` (`property-access`), and the types Prism misses where only a type can be: declarations, parameters, members, typedefs, casts and `sizeof` (`class-name`). Ambiguous code (`a * b;`, `(a) - b`) stays plain unless the name is a known type.

  C++ gets C's rich tokens and its own: scopes (`std::`, `ns::`), template arguments (`std::vector<int>`, told from comparisons by a bounded scan), alias and trailing return types and `new T` (`class-name`); lambda, operator, constructor and template (`int N`) parameters (`parameter`); class members and brace member initializers `x_{v}` (`property`). `a < b > c;` and `Foo x(a, b)` stay plain where they could be expressions or variables.

## 1.0.0

### Major Changes

- d38e004: First release. Opal tokenizes code exactly as Obsidian does (Prism 1.30.0 with Obsidian's components), without regular expressions: all 291 Prism languages that have a grammar, by their 395 names, token for token. Includes a rehype plugin (the default export), `tokenizerFor`, `toHast` and Obsidian's code colours (`@quartz-community/opal/styles.css`). Each language is loaded the first time a code block needs it.
