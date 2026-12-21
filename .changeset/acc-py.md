---
"@quartz-community/opal": patch
---

Python's rich tokens are more complete: a parameter's uses in nested `def` and `class` bodies (closures, `self` in an inner function) are coloured unless that body binds the name anywhere in it (an assignment's, annotation's, `for`'s, `as`'s or `del`'s target, an import, `def`, `class`, `:=`, `global`, `nonlocal`, `case`; a class body's names count only for its own code); a REPL session's prompts (`>>> `, `... `) start their lines, so a `def` typed at a prompt gets its parameters' uses; a class body on its header's line (`class A: x = 1`) has its fields. Fixed: a name on the line after an Ellipsis (`...`) was taken for an attribute and left plain; a soft keyword used as a module's name (`except case.SkipTest`, `class A(case.TestCase)`) made the class name after it an attribute.
