---
"@quartz-community/opal": minor
---

Rich tokens colour parameters' uses as their declarations (`parameter`, the property colour) in Java and C#: a name that refers to a parameter of its method, constructor, lambda, local function, indexer or `catch` block, or of one around it (lambdas, local functions, local and anonymous classes), in C#'s interpolated strings too. C#'s primary constructors (`class C(int x)`, `struct S(int y)`) get their parameters coloured, and their uses in the whole body (a record's members use its properties: plain). Members (`a.x`), labels (`x:`, `break x`, `goto x`), case patterns and declarations that hide the name (a local class's field, a C# lambda's local) stay plain; a lambda's expression body ends with its argument or its statement. Fixed: C#'s `init => …` accessor was coloured as a lambda's parameter.
