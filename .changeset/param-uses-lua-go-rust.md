---
"@quartz-community/opal": minor
---

Rich tokens colour parameters' uses as their declarations (`parameter`, the property colour) in Lua and Go.

Lua: in the function and the functions inside it, `self` in `function a:m()` too. Blocks follow Lua's keywords (`function`, `do`, `if`/`elseif`/`else`, `repeat … until`); a `local` hides a parameter after its statement (`local x = x or d`: the right side is still the parameter), as do `for` variables and `local function`. Fixed: a `local a, b = …` in a function inside a table constructor coloured `b` as a table key, and a `function` at the end of a line (in a comment Prism doesn't know) took the next line's call for a function's header.

Go: parameters, named results and receivers in the function's body and its function literals, following Go's scopes: `:=` in the body's top level reuses a parameter (`x, err := f()` assigns `err`), while in a nested block, an `if`/`for`/`switch`/`select` header (through its `else`s) or a `case` it declares a name that hides it, from the end of its statement (`x := x + 1`: the right side is the parameter); `var` and `const` too. A function type's and an interface method's parameters name nothing.
