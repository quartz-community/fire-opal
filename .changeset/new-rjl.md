---
"@quartz-community/opal": minor
---

Rich tokens for R and Julia, whose Prism grammars colour no names at all.

R: calls (`f(x)`, `is.na(x)`, `pkg::f(x)`, `x$f(x)`) and `f <- function(…)`'s name (`function`), `$` and `@` members (`property-access`), parameters (`function(x, y = 1)`, `\(x)`) and named arguments (`f(n = 1)`, `df[i, drop = FALSE]`) (`parameter`), and parameters' uses in their function and the functions inside it, up to an assignment that makes the name an inner function's own variable (`x <- …`, `… -> x`, `for (x in …)`). Namespaces, formulas' terms, names in backticks and variables stay plain.

Julia: calls (`f(x)`, `f.(x)`, `push!(v)`, `obj.f(x)`), macros (`@show`) and definitions' names (`function`); types after `::`, in `Vector{T}`, `where {T <: Real}`, `<: T` and `struct`/`abstract type` names (`class-name`); field reads (`property-access`); parameters of `function`s, short definitions (`f(x) = …`), arrows (`x -> …`, `(a, b) -> …`) and `do` blocks, and keyword arguments (`parameter`); struct fields (`property`); and parameters' uses in their function and its closures, up to a new variable of the same name (a loop's, a `let`'s, a comprehension's, `catch e`, `local x`). Symbols, modules, `import`/`using` lines and variables stay plain.
