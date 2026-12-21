---
"@quartz-community/opal": minor
---

Rich tokens for Haskell, Elm and PureScript, whose names Prism leaves uncoloured (`hvariable`) unless they are capitalised or builtins: functions' names (`f x = …`, signatures of a function's type, values with one or a lambda) and applications' functions (`f x y`, `M.lookup k m`) are `function`; parameters (equations' patterns, operators' operands, lambdas) and their uses in the equation, its guards and its `where` are `parameter`; record fields (`data P = P { a :: Int }`, `r { a = 1 }`, Elm's `{ a : Int }`, PureScript's `{ a: 1 }` and rows) are `property`; Elm's and PureScript's field reads (`r.a`, `.a`, `_.a`) are `property-access`. The refiner follows the layout (`where`, `let`, `do`, `of` blocks by column); names a pattern binds, type variables and import lists stay plain, and a `where`'s, `let`'s or generator's name hides a parameter in all of its scope.
