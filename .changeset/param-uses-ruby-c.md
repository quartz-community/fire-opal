---
"@quartz-community/opal": minor
---

Rich tokens colour parameters' uses as their declarations (`parameter`, the property colour) in Ruby: a name that refers to a parameter of its method, block or lambda, in the blocks and lambdas inside it and in `#{…}` interpolations. `def`, `class` and `module` see no parameters around them; a block's parameters and locals (`|x; y|`) hide the names they share. Each `end` closes the construct that takes it (not modifiers such as `x if y`, nor a `while … do`'s `do`; endless methods end with their line). As in Ruby, a parameter in scope is a variable, not a call (`x -1`, `x [1]`), while `x(1)`, `x y` and `x { … }` still call.

C and C++ colour parameters' uses in the function's body: C++'s member initializers (`Foo(int x) : x_(x)`), lambdas and their captures (`[x, &y]`), `catch (E e)` bodies and template value parameters (`int N`) in their declaration too. A local of the same name hides a parameter to the end of its block (a `for (int x …)` head's, a range-for's and a structured binding's to the end of the loop's body, an init-capture's `[x = y]` in the lambda's body); prototypes, function pointers' parameters (`void (*cb)(int x)`) and a body whose `{` an `#if` arm leaves unpaired bind nothing; members, labels and `goto`'s target stay plain.
