---
"@quartz-community/opal": minor
---

Rich tokens for GDScript, MATLAB, Tcl, Perl, Elixir and Erlang.

GDScript: member reads (`obj.attr`, `$Node.position`: `property-access`); capitalised names (`Vector2`, `Input`), `is`'s types and typed arrays' types (`class-name`); parameters of functions, lambdas, setters and signals, and their uses in the function's indented body and its lambdas (`parameter`). Annotations, node paths, enum members and declared names stay plain.

MATLAB: field reads (`s.field`), parameters of `function`s and anonymous functions and their uses up to the function's `end` (nested functions see their parent's where every function has its `end`), command syntax (`hold on`) and function handles (`@numel`) (`function`), `classdef` names and superclasses (`class-name`), a `properties` block's names (`property`). Outputs, variables, `"…"` strings and `...` continuations' comments stay plain.

Tcl: a command's name in a script (the top level, `[…]`, and the bodies of `proc`, `if`, `while`, `for`, `foreach`, `catch`, `try`, `eval`, `namespace eval`, `dict for`, …), math functions in expressions (`function`), `proc`'s parameters (`parameter`). Other braces are data and stay plain, as do quoted lines and names with `::` or `.`.

Perl: calls (`f(…)`, `Foo::f(…)`, a name before a value: `croak "x"`), Perl's builtin functions (`push`, `shift`, `keys`, …) and methods (`$o->m`) (`function`); class invocants (`Foo::Bar->new`), `package` names and `isa`'s class (`class-name`). Hash keys, labels, filehandles, modules after `use`/`no`/`require`, heredocs' text and data after `__END__` stay plain.

Elixir: field reads (`map.key`: `property-access`), a module's functions without parentheses (`IO.puts "x"`: `function`), parameters (the names in `def` heads' patterns and `fn` clauses' heads) and their uses, up to a match, `<-` or clause head that binds the name again (`parameter`). Pins, defaults' values, binaries' types and local calls without parentheses stay plain.

Erlang (atoms are tokens Obsidian leaves uncoloured: the rich tokens wrap some): records' names (`#cart{…}`, `-record(cart, …)`: `class-name`), their fields (`property`) and field reads (`property-access`), functions' references (`add/2`, `fun f/1`: `function`).
