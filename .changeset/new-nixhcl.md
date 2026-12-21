---
"@quartz-community/opal": minor
---

Rich tokens for Nix: attribute sets' keys and attribute paths (`property`, `rec { }` too), selects (`x.a.b`: `property-access`), calls (a name applied to an argument, `mkDerivation { … }`: `function`), lambdas' parameters (`x:`, `{ a, b ? d, ... }@args:`) and their uses in the body, the formals' defaults and string interpolations (`parameter`). A `let` or a `rec` set binding the same name hides a parameter in all of it; `with` hides none. A `let`'s names, `inherit`'s names, list elements and names with a `-` (but a key's or a select's pieces) stay plain.

Rich tokens for HCL (Terraform): attribute accesses (`var.x.y`, `module.m.out[0].id`: `property-access`), calls (`merge(a, b)`, provider functions: `function`), for expressions' variables and their uses (`parameter`, in `${…}` too), objects' keys with `:` (`property`) and type keywords in `type = …` (`class-name`).

Rich tokens for SQL: tables (`FROM a x, b`, `JOIN`, `INSERT INTO`, `UPDATE`, `CREATE TABLE`, `REFERENCES`, `CREATE INDEX … ON`, `MERGE … USING`), common table expressions and views (`class-name`), qualified names' last parts (`t.col`: `property-access`), calls and table functions (`function`), and column definitions (`property`, their types `class-name`). Unqualified columns, aliases, schemas and names whose role a dialect leaves unclear (`SELECT … INTO v`, `EXTRACT(YEAR FROM d)`, `REVOKE … FROM role`) stay plain.
