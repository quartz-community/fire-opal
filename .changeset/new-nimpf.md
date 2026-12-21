---
"@quartz-community/opal": minor
---

Rich tokens for Nim, Pascal (and Object Pascal) and Fortran.

Nim: types after `:` (parameters, variables, fields, results), in `seq[T]`, after `is` and in `except` (`class-name`), a type section's names; command calls (`echo x`, `doAssert not ok`, `check: …`) and routines' names Prism misses (`function`); `obj.field`, `s.add x` (`property-access`); parameters of routines, lambdas and `do` blocks, keyword arguments (`f(key = 1)`), and parameters' uses in their routine's body (its line after `=` and the lines indented past its header) and closures, up to a `var`, `let`, `const`, loop variable or `except … as e` of the same name (`parameter`); objects' and tuples' fields and object constructors' (`Point(x: 1)`) (`property`). Imports, pragmas, enum values and concepts' bodies stay plain.

Pascal: calls (`WriteLn(x)`, `inherited Create`, a statement that is a name alone: `Randomize;`) and routines' names (`function`); types after `:`, a type section's names and right sides, `class(TBase)`, `on E: EError` (`class-name`); `obj.Field` (`property-access`); parameters and their uses (case-insensitive; in the routine's declarations, body and nested routines, none in `with` statements or bodiless routines) (`parameter`); record and class fields, variant parts and properties (`property`). Upper-case word operators (`AND`, which Prism leaves plain), uses clauses, enumerations' values, variables and labels stay plain.

Fortran: `call s(…)`, functions of the code, `external`s and intrinsics before `(` unless a declaration makes the name an array (`function`); `type(t)`, `class(t)`, `extends(t)` and derived types' names (`class-name`); `a%b` (`property-access`); dummy arguments and their uses, case-insensitive, in their unit and the procedures it contains, and keyword arguments (`parameter`); derived types' components (`property`). Fixed-form comment lines (`C`, `*` in the first column, which Prism has as code), `use`, `implicit` and `format` statements and variables stay plain.
