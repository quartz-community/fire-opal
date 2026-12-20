---
"@quartz-community/opal": minor
---

Rich tokens colour parameters' uses as their declarations (`parameter`, the property colour) in Ruby: a name that refers to a parameter of its method, block or lambda, in the blocks and lambdas inside it and in `#{…}` interpolations. `def`, `class` and `module` see no parameters around them; a block's parameters and locals (`|x; y|`) hide the names they share. Each `end` closes the construct that takes it (not modifiers such as `x if y`, nor a `while … do`'s `do`; endless methods end with their line). As in Ruby, a parameter in scope is a variable, not a call (`x -1`, `x [1]`), while `x(1)`, `x y` and `x { … }` still call.
