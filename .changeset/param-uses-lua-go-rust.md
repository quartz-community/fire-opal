---
"@quartz-community/opal": minor
---

Rich tokens colour parameters' uses as their declarations (`parameter`, the property colour) in Lua: in the function and the functions inside it, `self` in `function a:m()` too. Blocks follow Lua's keywords (`function`, `do`, `if`/`elseif`/`else`, `repeat … until`); a `local` hides a parameter after its statement (`local x = x or d`: the right side is still the parameter), as do `for` variables and `local function`. Fixed: a `local a, b = …` in a function inside a table constructor coloured `b` as a table key, and a `function` at the end of a line (in a comment Prism doesn't know) took the next line's call for a function's header.
