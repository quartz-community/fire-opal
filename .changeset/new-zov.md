---
"@quartz-community/opal": minor
---

Rich tokens for Zig, Odin and V.

Zig: members, enum literals and error names (`x.y`, `.red`, `error.Oops`: `property-access`); initializers' keys (`.{ .x = 1 }`), struct and union fields and enum values (`property`); error sets' names (`const E = error{…}`: `class-name`); parameters, captures (`if (o) |v|`, `for (xs, 0..) |x, i|`, `catch |err|`, `=> |*p|`) and their uses (`parameter`): Zig has no shadowing, so a name is a parameter's use wherever the parameter is visible (its function's body and the containers nested there; a capture's block or expression).

Odin: types (declarations' `x: T`, signatures, `[]T`, `[dynamic]^T`, `map[K]V`, `bit_set[E; u8]`, `pkg.T`, `Maybe(T)`, `$T`, `T{…}`, `cast(T)`, `x.(T)`, `new(T)`, a type switch's cases) and type declarations (`Entity :: struct`, `distinct`, `enum`, `union`, `[2]f32`): `class-name`; members and implicit selectors (`x.y`, `.Red`); struct fields, enum values and compound literals' keys (`T{x = 1}`); parameters, named results and named arguments (`f(x, flags = .A)`); parameters' uses in their procedure (not in nested ones), up to a declaration that hides them (`x := x`).

V: types (signatures, receivers, fields, `[]T`, `map[K]V`, `?T`, `!T`, `&T`, `fn (T) U`, `pkg.T`, `x as T`, `x is T`, sum types, embedded structs, `T{…}`); generic functions' names (`fn add[T](`); members and enum values (`x.y`, `.red`); struct fields, enum values, interface fields, initializers' and named arguments' keys (`T{x: 1}`, `[]int{len: 3}`, `f(a, name: 'x')`); receivers, parameters, closures' captures and their uses. Map literals' keys, `match` arms and the ORM's `sql db {…}` stay plain.
