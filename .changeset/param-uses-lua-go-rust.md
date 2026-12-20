---
"@quartz-community/opal": minor
---

Rich tokens colour parameters' uses as their declarations (`parameter`, the property colour) in Lua, Go and Rust.

Lua: in the function and the functions inside it, `self` in `function a:m()` too. Blocks follow Lua's keywords (`function`, `do`, `if`/`elseif`/`else`, `repeat … until`); a `local` hides a parameter after its statement (`local x = x or d`: the right side is still the parameter), as do `for` variables and `local function`. Fixed: a `local a, b = …` in a function inside a table constructor coloured `b` as a table key, and a `function` at the end of a line (in a comment Prism doesn't know) took the next line's call for a function's header.

Go: parameters, named results and receivers in the function's body and its function literals, following Go's scopes: `:=` in the body's top level reuses a parameter (`x, err := f()` assigns `err`), while in a nested block, an `if`/`for`/`switch`/`select` header (through its `else`s) or a `case` it declares a name that hides it, from the end of its statement (`x := x + 1`: the right side is the parameter); `var` and `const` too. A function type's and an interface method's parameters name nothing.

Rust: in the function's body, its closures and macros' arguments (`println!("{}", x)`; format strings stay as they are). A `fn` sees only its own parameters; a closure sees those around it (Prism's closure parameters, and `|x| …` after `=>` or `return`, which Prism leaves as operators). A `let` hides a parameter after its statement (`let x = x.trim();`: the right side is the parameter), as do `if let`/`while let` in their blocks, a `match` arm's pattern in its guard and value, and a `for` pattern in its body; shorthand fields (`S { x }`), paths and fields stay plain. A struct literal after a name Prism takes for a constant (`V3 { x, y }`) is no longer taken for a block.
