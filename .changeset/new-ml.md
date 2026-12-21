---
"@quartz-community/opal": minor
---

Rich tokens for OCaml and F#. OCaml: modules, constructors and exceptions (`List`, `Some`, `Not_found`) and types (annotations, `type t = …`, `val`, `of`) are `class-name`; functions' names (`let f x =`, `let f = fun …`, `and g y =`, methods, `val f : a -> b`) and applications' functions (`f x y`, `List.map f`, `o#m`) `function`; parameters (`let`, `fun`, methods, classes, `~x`, `?(x = 1)`, patterns) and their uses `parameter`; record fields `property` and `r.x` reads `property-access`. F#: the same for `let`, `fun`, members (`member this.M(x)`, `this` a parameter), primary constructors, union cases, records, `module`/`open` paths and the types Prism leaves plain (`: int list`, `Map<string, T>`); a parameter's uses follow the offside rule.
