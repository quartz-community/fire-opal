---
"@quartz-community/opal": patch
---

Rich tokens: the names Prism's Dart and Java grammars leave plain in type arguments are types (`class-name`: Dart's `List<int>`, `<double>[]`, `<T extends num>`; Java's `Function<INPUTS, OUTPUT>`), and so are C++'s types in declarations with an initializer (`Vec<T> v = x;`, `Vec<T> v{x}`, `Foo &r = x;`). Comparisons (`f(a < b, c > d)`, `a < b > c;`) stay plain. Where a build refines several languages, the rich mode's own work is about 14% less (the engine no longer makes a megamorphic call per token).
