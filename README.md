# @quartz-community/opal

Opal is a syntax highlighter that gives code the tokens Obsidian gives it. Obsidian's reading view
highlights with Prism 1.30.0; Opal reproduces Prism's tokens, token for token, for every Prism
language Obsidian has (291 languages, 395 names with their aliases), without a single regular
expression. Obsidian themes' `.token` rules apply unchanged.

Like obsidian and quartz, opal is silica: the one that shows its colours.

- **The same tokens as Obsidian.** Every language is checked against Prism itself, on Prism's
  own test fixtures and on real code (RosettaCode, GitHub repositories): more than 10,000 tests.
- **No regular expressions.** Each grammar's patterns are hand-written matchers, so a pathological
  input can't send a regex into exponential backtracking, and most inputs on which Prism is
  quadratic stay linear here (the exceptions are listed in [AGENTS.md](AGENTS.md)).
- **For Markdown pipelines.** A rehype plugin highlights every `<pre><code class="language-…">`,
  and a stylesheet colours the tokens with Obsidian's `--code-*` variables.
- **Synchronous, and loads what it uses.** Each language is loaded the first time a code block
  needs it.

## Installation

```bash
npm install @quartz-community/opal
```

## Usage

### As a rehype plugin

````js
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import rehypeOpal from "@quartz-community/opal";

const html = String(
  await unified()
    .use(remarkParse)
    .use(remarkRehype)
    .use(rehypeOpal)
    .use(rehypeStringify)
    .process("```python\nprint('hello')\n```"),
);
````

Each `<code class="language-…">` inside a `<pre>` whose language Obsidian's Prism knows (by any of
its names, case-insensitive, also `lang-…`) gets Prism's `<span class="token …">` markup; other
blocks are left as they are, as Obsidian leaves them.

| Option       | Type                     | Default      | Description                                                                                                                        |
| ------------ | ------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `tokenTypes` | `boolean`                | `true`       | Add `data-token-type` to each token Obsidian colours: which of its `--code-*` colours it gets (`keyword`, `string`, `comment`, …). |
| `tokens`     | `"obsidian"` \| `"rich"` | `"obsidian"` | `"obsidian"`: Obsidian's tokens, exactly. `"rich"`: those plus [rich tokens](#rich-tokens) in the languages listed there.          |

### Colours

```js
import "@quartz-community/opal/styles.css";
```

The stylesheet is Obsidian's: its `.token` rules for Prism's classes, coloured with its `--code-*`
variables, which default to Obsidian's own light and dark colours (dark mode on
`:root[saved-theme="dark"]`, as Quartz sets it). Every rule is inside `:where()`, so a theme's
rules and variables win.

### Tokens

```js
import { tokenizerFor, toHast } from "@quartz-community/opal";

const tokenize = tokenizerFor("ts"); // undefined for a language Obsidian doesn't highlight
const tokens = tokenize("const a: number = 1;"); // Prism's token stream, after its hooks
const hast = toHast(tokens, "ts"); // the spans Prism writes, as hast
```

`tokenizerFor(name)` gives what `Prism.highlight` tokenizes, with the hooks Obsidian's Prism runs
for that language; `tokenize(text, grammar)` runs a grammar alone, and `grammarFor(name)` and
`languages` give the grammars by name.

## Rich tokens

Obsidian's tokens are the default, and stay exactly Prism's and Obsidian's (the parity tests hold
them to that). With `tokens: "rich"`, Opal adds tokens for what Prism leaves as plain text, in
classes Obsidian's stylesheet already colours, so themes colour them too. Languages with rich
tokens: JavaScript, TypeScript, JSX, TSX, Python, Java, C#, Kotlin, Swift, Dart, Scala, C, C++,
Objective-C, GLSL, HLSL, Arduino, Go, Rust, Ruby, PHP, Lua, Apex, Solidity, Groovy, Gradle,
Vala, D, Crystal, Nix, HCL, SQL, Bash (and shell sessions), PowerShell, R, Julia, OCaml, F#, Nim,
Vala, D, Crystal, Nix, HCL, SQL, Bash (and shell sessions), PowerShell, R, Julia, OCaml, F#, Nim,
Pascal, Fortran, Zig, Odin, V, Haskell, Elm, PureScript, Common Lisp (and Emacs Lisp), Clojure,
Scheme, Racket, GDScript, MATLAB, Tcl, Perl, Elixir and Erlang; the others are unchanged in rich
mode.

JavaScript, TypeScript, JSX and TSX:

| What                                                                   | Token             | Colour            |
| ---------------------------------------------------------------------- | ----------------- | ----------------- |
| types: after `:`, in `<…>`, unions, `as`, `satisfies`, `implements`    | `class-name`      | `--code-function` |
| keys of object literals, interfaces, type literals, classes, enums     | `property`        | `--code-property` |
| shorthand properties: `{ a, b }`, `({ a } = o)`                        | `property`        | `--code-property` |
| parameters: plain, optional, defaulted, rest, destructured, arrow      | `parameter`       | `--code-property` |
| parameters' uses: in the function, its closures, `${…}` and JSX        | `parameter`       | `--code-property` |
| `.prop` that isn't called (TypeScript; JavaScript already has it)      | `property-access` | `--code-function` |
| keys and constants bound to functions (`emit: async (ctx): R => …`)    | `function`        | `--code-function` |
| a declared function's name as a value: `xs.map(f)`, `export default f` | `function`        | `--code-function` |

A parameter's use is a name that refers to it where it is visible: in its function (and its
defaults after it), in functions inside it unless one of their own parameters or a `let`,
`const`, `var`, `function`, `class` or `catch (e)` hides it, and in `typeof x`, `x is T` and
`asserts x`, and in a concise arrow body up to its end (`,`, `;`, a `:` that isn't its own
conditional's, a line that ends it). Members (`a.x`), object keys, shorthand properties
(`{ x }`: a `property`, as TypeScript has it), labels and class bodies are no uses, nor is a name
a `for (const x …)` loop hid, up to the end of the block around the loop; `catch (e)` is a
variable, plain.
A function's name is one after its declaration (`function f`, or an untyped `const f = (…) => …`:
TypeScript goes by a type, and a function type with properties, a component's, is a variable to
it) to the end of its block, unless a parameter or local of the same name hides it; uses before
the declaration (hoisting) stay plain.

Python:

| What                                                                           | Token             | Colour            |
| ------------------------------------------------------------------------------ | ----------------- | ----------------- |
| type hints: after `:` and `->`, in `[…]`, unions, `type X = …`, base classes   | `class-name`      | `--code-function` |
| exceptions in `except` clauses                                                 | `class-name`      | `--code-function` |
| calls: `f(x)`, `obj.m(x)`, `Foo(x)`                                            | `function`        | `--code-function` |
| `.attr` that isn't called                                                      | `property-access` | `--code-function` |
| parameters (`def`, `lambda`; defaults, `*args`, `**kwargs`), keyword arguments | `parameter`       | `--code-property` |
| parameters' uses (`self` too) in their function's code, lambdas and closures   | `parameter`       | `--code-property` |
| fields of a class body (`name: str = ""`, `count = 0`)                         | `property`        | `--code-property` |

Import statements, strings and f-strings are left alone; a name Prism already colours (a
builtin such as `int` or `len`, a keyword, a decorator) stays as it is. A parameter's use in a
nested `def` or `class` (a closure) is one unless that body binds the name anywhere, even after
the use: an assignment's, annotation's, `for`'s, `as`'s or `del`'s target, an import, a `def`,
`class`, `:=`, `global`, `nonlocal` or `case` (a class body's names count only for its own code,
not for its methods); a comprehension's variable of the same name stays plain. A REPL session's
prompts (`>>> `, `... `) start their lines, so a `def` typed at a prompt has its parameters' uses.

Java, C# and Kotlin (Prism already has Java's and C#'s types; Kotlin's are the refiner's):

| What                                                                                  | Token             | Colour            |
| ------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| Kotlin's types: after `:`, in `<…>`, `as`/`is`, receivers, supertypes, class names    | `class-name`      | `--code-function` |
| types Prism misses: lowercase (`foo bar;`), casts (`(F<T>) x`), `T operator +`        | `class-name`      | `--code-function` |
| Java's type arguments Prism leaves plain (`Map<foo, OUT>`)                            | `class-name`      | `--code-function` |
| parameters: methods, constructors, records, lambdas, `catch`, C#'s `out`/`params`     | `parameter`       | `--code-property` |
| parameters' uses in their function's, lambda's or `catch` block's code, Kotlin's `it` | `parameter`       | `--code-property` |
| named arguments: Kotlin's `f(name = v)`, Java's annotations `@A(name = v)`            | `parameter`       | `--code-property` |
| fields, C#'s properties and events, Kotlin's `val`/`var` in a class body              | `property`        | `--code-property` |
| enum members, C#'s object initializers (`new T { P = 1 }`) and tuple element names    | `property`        | `--code-property` |
| `.field`, `?.field` that isn't called                                                 | `property-access` | `--code-function` |
| calls Prism misses: `f (x)`, Kotlin's `f<T>()` and `run { }`                          | `function`        | `--code-function` |

Local variables, labels, case patterns and comparisons (`a < b && c > d`) stay plain; Kotlin's
string templates and C#'s interpolated strings are refined as code. A parameter's use is a name
that refers to it in its function's code, lambdas, local functions, local or anonymous classes,
string templates and interpolations included (Kotlin: `it` in a lambda without parameters, and
`when` conditions). A C# class's or struct's primary constructor parameter is used in the whole
body (a record's members use its properties: plain); a Kotlin class's parameter in its header,
property initializers and `init` blocks (its functions use its properties). Members (`a.x`),
labels (`x:`, `break x`), Java's and C#'s case patterns (their `when` guards are expressions),
C#'s `value` (Prism's keyword) and a declaration that hides the name stay plain: a local class's
field, a C# lambda's local, Kotlin's `val x = x` (after it) and `for (x in xs)`. An expression
body ends with its argument or statement (Kotlin: with a line that ends it; `if (c)` at a line's
end goes on).

Swift, Dart and Scala (Prism has Swift's and Dart's capitalised types and calls; Scala's types and
calls are the refiner's):

| What                                                                                    | Token             | Colour            |
| --------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| Scala's types: after `:`, in `[…]`, `new T`, `extends`/`with`, `type X =`, patterns     | `class-name`      | `--code-function` |
| Dart's lowercase and private types (`int x`, `x as int`, `List<int>`, `extends _Base`)  | `class-name`      | `--code-function` |
| Dart's record types in type arguments (`Future<(int, {bool b})>`, `<(int, T)>[]`)       | `class-name`      | `--code-function` |
| Dart's function types: `int Function(String, int b)` (`String`, `int`; `b` a parameter) | `class-name`      | `--code-function` |
| parameters, Swift's argument labels (`_ a`, `to b`), closure and lambda parameters      | `parameter`       | `--code-property` |
| Dart's named, optional and field parameters (`{required int a, this.x}`)                | `parameter`       | `--code-property` |
| parameters' uses in their function's and closures' code (Dart)                          | `parameter`       | `--code-property` |
| labelled and named arguments: `f(name: v)` (Swift, Dart), `f(name = v)` (Scala)         | `parameter`       | `--code-property` |
| members: `let`/`var` in a Swift type, Dart's fields and getters, `val`/`var` in Scala   | `property`        | `--code-property` |
| enum cases (`case a, b`) and Dart's enum values                                         | `property`        | `--code-property` |
| `.field`, `?.field`, Swift's `.member`, Dart's cascades (`..field`) not called          | `property-access` | `--code-function` |
| calls Prism misses: trailing closures (`xs.map { }`), `f<T>()`, all of Scala's calls    | `function`        | `--code-function` |

Swift's conditions (`if x {`, `for x in xs {`) call no trailing closure; Scala's infix calls
(`xs map f`; the name after one is an operand) and packages (`java.util`) stay plain, as do
imports and case patterns' bindings (a `package object` and a `package a { … }` hold code).
A Dart, Swift or Scala parameter's use is a name that refers to it in its function's code: arrow
bodies, closures, lambdas, interpolations, Dart's constructors' initializer lists, case guards
(Swift's `where`, Scala's `if`) and Swift's case patterns without `let` (`case n:`, `case .a(n)`)
included, Swift's `$0`, `newValue` and `oldValue`, and a Scala class's parameters in its
whole body; a Swift parameter's argument label (`from` in `from start: Int`) is no name in its
code. Scala's `= …` bodies end with the line that ends them (an indentation-only body's later lines
stay plain). A field parameter (`this.x`) is a parameter in the initializer list and names
the field in the body, as an initializer's `x = …` does: plain; so is the name after a local, a
loop variable or a pattern's variable of the same name hides it (Swift: `if let x = x` in its
block, `guard let x = x` after it; Scala: `case x =>`, `x <- xs`).

Go:

| What                                                                                    | Token             | Colour            |
| --------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| types: in signatures, fields, `var`/`const`/`type`, `[]T`, `map[K]V`, `chan T`, `pkg.T` | `class-name`      | `--code-function` |
| type parameters and constraints (`[T any]`), type assertions, type switch cases         | `class-name`      | `--code-function` |
| parameters, results and receivers (grouped `a, b int`, variadic `...T`)                 | `parameter`       | `--code-property` |
| parameters', results' and receivers' uses in the function's body and its closures       | `parameter`       | `--code-property` |
| struct fields, and the keys of composite literals (`Point{X: 1}`)                       | `property`        | `--code-property` |
| `.field` that isn't called                                                              | `property-access` | `--code-function` |

Map keys, array indexes, labels, imports, strings and struct tags are left alone; a package or
variable before `.` in an expression stays plain. A parameter's use follows Go's scopes: `:=`
in the function body's top level reuses a parameter (`x, err := f()` assigns `err`), in a nested
block, an `if`/`for`/`switch` header or a `case` it declares a new name that hides it (after its
statement: in `x := x + 1` the right side is the parameter), as do `var` and `const`. A function
type's or an interface method's parameters name nothing.

Rust (Prism already colours capitalised names, calls, paths, macros and lifetimes):

| What                                                                                   | Token                    | Colour            |
| -------------------------------------------------------------------------------------- | ------------------------ | ----------------- |
| parameters of functions and closures, in patterns (`mut x`, `(a, b)`, `S { x, y }`)    | `parameter`              | `--code-property` |
| parameters' uses in their function, its closures and macros' arguments (`f!(x)`)       | `parameter`              | `--code-property` |
| struct, union and variant fields; struct literal and struct pattern fields (`x: 1`)    | `property`               | `--code-property` |
| `.field` that isn't called                                                             | `property-access`        | `--code-function` |
| a path's last name that isn't called (`.map(String::from)`, `str::parse`, `mem::drop`) | `property-access`        | `--code-function` |
| lower-case types (`c_int`): after `:` and `->`, in aliases, casts, turbofish, `impl`   | `class-name`             | `--code-function` |
| the last name of a `crate::`/`super::`/`self::` path: a type, or a call                | `class-name`, `function` | `--code-function` |
| a macro after a `crate::`/`super::`/`self::` path (`crate::m!(…)`)                     | `property`               | `--code-property` |

`use` declarations, `let` and `match` bindings, paths in patterns (`E::v =>`) and shorthand
fields (`S { x }`) are left alone.
A `fn` sees only its own parameters (not an outer `fn`'s); a closure sees those around it. A
`let` hides a parameter after its statement (`let x = x.trim();`: the right side is the
parameter), `if let`/`while let` in their blocks, a `match` arm's pattern in its guard and value,
a `for` pattern in its body. Format strings stay as they are.

Ruby:

| What                                                                                                             | Token             | Colour            |
| ---------------------------------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| constants: `Foo::Bar`, base classes, `rescue` classes, `include` modules                                         | `class-name`      | `--code-function` |
| calls: `f(x)`, `puts x`, `attr_reader :a`, `empty?`, `select { … }`                                              | `function`        | `--code-function` |
| `.name`, `&.name`, `::name`, `256.times`, `$1.to_i` (methods on a receiver; `function` with `(`)                 | `property-access` | `--code-function` |
| parameters (`def`, with or without parentheses, `def [](k)`, `def x.== o`; blocks' `\|a, b\|`; lambdas' `->(x)`) | `parameter`       | `--code-property` |
| parameters' uses: in the method, its blocks and lambdas, and `#{…}`; a block's or lambda's in its body           | `parameter`       | `--code-property` |
| numbered parameters in blocks (`xs.map { _1 * 2 }`)                                                              | `parameter`       | `--code-property` |

A call without parentheses needs an argument on its line (`puts x`, `puts $1`,
`class_eval <<-RUBY, …`, not a bare `x`, nor the ambiguous `p [x]`, `puts -x`); its `do` block is
the name's only where no such call comes before it (`loop do`, `x = loop do`,
`@x ||= lambda do`, `@xs << lambda do`). A name that is a parameter in scope is the parameter,
not a call (`x -1`, `x [1]`, `Dir.chdir path do`; but `x(1)`, `x y`, `x { … }` call). `def`, `class` and `module` see no parameters around them; a block's own
parameters hide the names they share (its locals `|x; y|` too). Other locals and hash keys stay
plain, and `#{…}` interpolations are refined as code.

Lua (Prism already colours calls with parentheses or a table, `f(x)`, `t:m{…}`):

| What                                                          | Token             | Colour            |
| ------------------------------------------------------------- | ----------------- | ----------------- |
| parameters (`function f(a, b)`, `local function`, `obj:m(x)`) | `parameter`       | `--code-property` |
| parameters' uses (`self` in `function a:m()` too)             | `parameter`       | `--code-property` |
| `.field` reads                                                | `property-access` | `--code-function` |
| calls with a string argument (`require "x"`, `obj:m [[s]]`)   | `function`        | `--code-function` |
| field names in table constructors (`{ key = v }`)             | `property`        | `--code-property` |

A parameter's use is a name that refers to it in its function or in a function inside it, up to
a `local` of the same name (after its statement: in `local x = x or d` the right side is still
the parameter), a `for` variable or a `local function`, to the end of their block. A plain
`x = …` assigns the parameter. Fields, labels and `goto`'s target stay plain.

OCaml and F# (Prism colours OCaml's keywords, labels and type variables only; F#'s types after
`name:`, `type`/`of`/`new`, and `name(` calls):

| What                                                                                       | Token             | Colour            |
| ------------------------------------------------------------------------------------------ | ----------------- | ----------------- |
| OCaml's modules, constructors and exceptions (`List`, `Some`, `Not_found`)                 | `class-name`      | `--code-function` |
| types: annotations (`(x : int)`, `: t list`), `type t = …`, `val`, `of`, F#'s `<…>`        | `class-name`      | `--code-function` |
| F#'s modules and namespaces (`module A.B`, `open System.IO`), union cases (`\| Circle of`) | `class-name`      | `--code-function` |
| functions: `let f x =`, `let f = fun …`, `and g y =`, methods, OCaml's `val f : a -> b`    | `function`        | `--code-function` |
| applications: the first name of a row on a line (`f x y`, `List.map f`), `o#m`             | `function`        | `--code-function` |
| parameters: `let`, `fun`, methods, classes, `~x`, `?(x = 1)`, `(a, b)`, F#'s `this`        | `parameter`       | `--code-property` |
| parameters' uses in their function's code and the functions there                          | `parameter`       | `--code-property` |
| record fields (`{ x : int }`, `{ x = 1 }`, `{ r with x = 1 }`), F#'s properties            | `property`        | `--code-property` |
| `.field` reads (`r.x`, `xs.Length`)                                                        | `property-access` | `--code-function` |

An application's function needs its first argument on its line (`f x`; `g` in `f g x` is an
argument, and a name alone, `x |> g`, stays plain). Names a pattern binds (`let x =`,
`| Some x ->`), punned fields (`{ x }`), values qualified by a module (`List.length`) and
attributes stay plain. An OCaml parameter's use follows `let … in`, `match`/`function` cases,
`fun`, `for` and the end of its function (the next item, `and`, a bracket, `end`); `let open M`
and `M.(…)` don't hide it. An F# parameter is visible in its function's lines (the offside rule:
the lines indented past its header, in its bracket); a `let` or a pattern that binds its name
makes it plain for the rest of its function.

Haskell, Elm and PureScript (Prism colours keywords, operators, builtins such as `map` and
`show`, and every capitalised name: types, constructors, modules; the other names are
uncoloured `hvariable` tokens, which the rich tokens wrap):

| What                                                                                   | Token             | Colour            |
| -------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| functions: `f x y = …`, signatures of a function's type (`f :: a -> b`, Elm's `f : …`) | `function`        | `--code-function` |
| values with a function's signature or a lambda (`k = \x -> …`)                         | `function`        | `--code-function` |
| applications: the first name of a row (`f x y`, `M.lookup k m`, Elm's `f -x`)          | `function`        | `--code-function` |
| parameters: equations' patterns, operators' operands (`x <+> y = …`), lambdas          | `parameter`       | `--code-property` |
| parameters' uses in their equation (guards, `where`) and the functions there           | `parameter`       | `--code-property` |
| record fields: `data P = P { a :: Int }`, `r { a = 1 }`, `{ a : Int }`, `{ a: 1 }`     | `property`        | `--code-property` |
| PureScript's row labels (`( a :: Int \| r )`)                                          | `property`        | `--code-property` |
| Elm's and PureScript's field reads (`r.a`, `.a`, `_.a`)                                | `property-access` | `--code-function` |

The code's layout is followed: a `where`, `let`, `do` or `of` block's items start at its column,
a line further left ends it, and a line further right goes on with its item (an application's
argument on the next line counts). An application's function needs an argument after it (`g` in
`f g x` is one; a name alone, `x |> g`, stays plain). Names a pattern binds (a `case`'s, `x <-`,
`let (a, b) =`), type variables, export and import lists, kinds' annotations, punned fields
outside a function's patterns and Haskell's `r.field` (a composition without spaces otherwise)
stay plain. A `where`'s, a `let`'s or a list comprehension's generator's name hides a parameter
of the same name in all of its scope, also before it; a `case`, a lambda or `x <-` from where it
binds.

PHP (Prism already colours nearly every name: variables, `->property`, calls, type hints, `new`):

| What                                                                        | Token        | Colour            |
| --------------------------------------------------------------------------- | ------------ | ----------------- |
| the class before `::` (`Foo::bar()`, `Foo::class`; with its `::`)           | `class-name` | `--code-function` |
| the second and later names after `implements`, types before `...$a` / `&$a` | `class-name` | `--code-function` |
| traits a class uses (`use Logs, \Ns\Caches;` in its body)                   | `class-name` | `--code-function` |
| named arguments (`f(name: 1)`)                                              | `parameter`  | `--code-property` |

C and C++ (Prism already has calls, declared functions, `struct`/`enum`/`class` names, C's `*_t`
types and C++'s base classes):

| What                                                                                                              | Token             | Colour            |
| ----------------------------------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| types where only a type can be: `Foo x;`, `Foo *p = …;`, `Foo *p;`, `Foo *a, *b;`, parameters, members, `typedef` | `class-name`      | `--code-function` |
| unnamed parameters' types: prototypes (`void f(Foo, Bar);`), function pointers, `f(const Foo)`                    | `class-name`      | `--code-function` |
| casts' and `sizeof`'s types: `(Foo *) p`, `(Foo) x`, `sizeof(Foo *)`                                              | `class-name`      | `--code-function` |
| parameters: definitions, prototypes, function pointers (`void (*cb)(int)`)                                        | `parameter`       | `--code-property` |
| parameters' uses in the body (C++: member initializers, lambdas, captures, `catch`)                               | `parameter`       | `--code-property` |
| struct and union fields (bit fields too), enum constants, designators (`{ .x = 1 }`)                              | `property`        | `--code-property` |
| `.x`, `->x` that isn't called                                                                                     | `property-access` | `--code-function` |
| C++: scopes (`std::`), template arguments, `using X = T`, `-> T`, `new T`, `A<T>::x`, `A<T>{…}`                   | `class-name`      | `--code-function` |
| C++: declarations with an initializer: `Vec<T> v = x;`, `Vec<T> v{x}`, `Foo &r = x;`                              | `class-name`      | `--code-function` |
| C++: values made with braces: `return Foo{1}`, `throw E{…}`, `f(T{})`                                             | `class-name`      | `--code-function` |
| C++: lambdas', operators', constructors' and templates' (`int N`) parameters                                      | `parameter`       | `--code-property` |
| C++: class members (after `public:` too), brace member initializers (`: x_{v}`)                                   | `property`        | `--code-property` |

What C leaves ambiguous stays plain: `a * b;`, `a*b;`, `a & b;` and C++'s `a < b > c;` (a
declaration or an expression; with `= x` after them, only a declaration; `Foo *p;` and `Foo* p;`,
where the `*` touches one name only, are written as declarations; `Vec<T, 2> v;` lists arguments no
comparison has), C++'s `Foo x(a, b)` (a variable's initializer or a function's parameters),
`(a) - b`, `(a) * b`, `(f)(x)` (a cast or an expression), a K&R definition's names (`int f(a, b)`),
unless the name is a known type: declared in the same code block (`typedef`, `struct`, used as a
type, a template's parameter) or a standard one (`FILE`, `std::string`, `std::vector`). Locals,
labels, `case` labels, namespaces' names, macros' arguments and preprocessor lines stay plain;
Prism's `function` for member initializers `: x(1)` stays. Macros standing for keywords keep the declarations around
them: a namespace's (`NS_START {`), a calling convention (`T API f(`, `void (WINAPI *f)(`), `f() NOEXCEPT {`,
an attribute or a qualifier (`int a UNUSED`, `T x GUARDED_BY(m);`, `T *RESTRICT p`: plain, the name
declared), a function's name (`WRAPPER(int, open)(const char *path) {`), a statement alone on its
line (`FOO(x)`).
A parameter's use needs the function's body: a prototype's and a function pointer's parameters
(`void (*cb)(int x)`) have none, nor does a body whose `{` an `#if` arm leaves unpaired. A local
of the same name hides it to the end of its block (a `for (int x …)` head's, C++'s range-for and
`auto [a, b]` names to the end of the loop's body, and the names a C++ condition declares, `if (auto
x = f(); x)`, `while (T *p = …)`, to the end of its body); C++'s template value parameters (`int N`) are
visible in their declaration. Members (`s.x`, `S::x`), labels, `goto`'s target and macros' bodies
stay plain.

Nix (Prism already has keywords, many builtins such as `map` and `import`, strings and paths):

| What                                                                      | Token             | Colour            |
| ------------------------------------------------------------------------- | ----------------- | ----------------- |
| attribute sets' keys and attribute paths (`{ a.b = 1; }`, `rec { … }`)    | `property`        | `--code-property` |
| selects: `x.a.b`, `x.${y}.c`                                              | `property-access` | `--code-function` |
| calls: a name applied to an argument (`mkDerivation { … }`, `f x`)        | `function`        | `--code-function` |
| lambdas' parameters: `x:`, `{ a, b ? d, ... }@args:`                      | `parameter`       | `--code-property` |
| parameters' uses in the lambda's body, its formals' defaults and `"${…}"` | `parameter`       | `--code-property` |

A lambda's body ends where its expression does: at a `;`, a `,` or a bracket's end that isn't its
own, or a `then`, `else` or `in` around it. A `let` or a `rec { }` binding the same name hides a
parameter in all of it (before its binding too: a `let` is recursive); a plain set's keys and a
`with` don't (Nix's lexical names win over a `with`'s). A `let`'s names, `inherit`'s names, a list's
elements (`[ a b ]` is no call), `x ? a.b`'s attribute and names with a `-` (Prism splits
`foo-bar` at its operator `-`; a key's or a select's pieces are coloured) stay plain.

HCL and Terraform (Prism already has block types and labels, keys before `=`, and in `${…}`
`var.x` and calls):

| What                                                                | Token             | Colour            |
| ------------------------------------------------------------------- | ----------------- | ----------------- |
| attribute accesses: `var.x.y`, `module.m.out[0].id`, `each.value`   | `property-access` | `--code-function` |
| calls: `merge(a, b)`, `provider::aws::arn_parse(x)`                 | `function`        | `--code-function` |
| for expressions' variables, and their uses in the body and `"${…}"` | `parameter`       | `--code-property` |
| objects' keys with `:` (`{ a: 1 }`)                                 | `property`        | `--code-property` |
| type keywords in a `type = …` attribute (`list(string)`: `string`)  | `class-name`      | `--code-function` |

The names before an access (`var`, `local`, `each`, other variables), unquoted block labels and
the keywords Prism leaves plain (`for`, `in`, `if`) stay plain; a for expression's variables
aren't visible in its collection (`for x in x`), and a `:` in it waits for its ternary's `?`.

SQL (Prism already has keywords, in any case and of many dialects, its own list of functions,
strings, variables and numbers):

| What                                                                                 | Token             | Colour            |
| ------------------------------------------------------------------------------------ | ----------------- | ----------------- |
| tables: `FROM a x, b`, `JOIN`, `INSERT INTO`, `UPDATE`, `CREATE TABLE`, `REFERENCES` | `class-name`      | `--code-function` |
| common table expressions (`WITH x AS (…)`), views, `CREATE INDEX i ON t`             | `class-name`      | `--code-function` |
| qualified names' last parts: `t.col`, `s.t.col`                                      | `property-access` | `--code-function` |
| calls (`upper(x)`) and table functions (`FROM generate_series(1, 9)`)                | `function`        | `--code-function` |
| column definitions in `CREATE TABLE t (…)`                                           | `property`        | `--code-property` |
| their types where Prism has no keyword (`VARCHAR2(20)`, `NUMBER`)                    | `class-name`      | `--code-function` |

Columns without a qualifier, aliases, schemas, `t.col`'s qualifier (a table or an alias) and every
name where a statement's dialect leaves it unclear stay plain: `SELECT … INTO v` (a variable or a
table), `FROM` in a call's arguments (`EXTRACT(YEAR FROM d)`) or after `DISTINCT`,
`REVOKE … FROM role`, `COPY t FROM …`, `ON DUPLICATE KEY UPDATE a`, `EXECUTE … USING x`, a table
after a comment (Prism's `#` comment takes T-SQL's `#temp`), and a `FROM` list after a name
Prism has as a keyword (`FROM user u, b`).

Bash and shell sessions (`$ cmd`; Prism already colours the commands and builtins it knows,
keywords, variables, options such as `-v` and `--name`, and functions defined with a `{` body):

| What                                                                                  | Token       | Colour            |
| ------------------------------------------------------------------------------------- | ----------- | ----------------- |
| commands Prism doesn't know, where a command starts (`mytool`, `./configure`, `g++`)  | `function`  | `--code-function` |
| function definitions Prism misses (`f() ( … )`, `function f (`)                       | `function`  | `--code-function` |
| options Prism misses: with a `-` in the name (`--dry-run`), right before `;` `\|` `)` | `parameter` | `--code-property` |

A command starts a line (one a `\` doesn't continue) or follows `;`, `&`, `|`, `&&`, `||`, `!`,
a group's `{`, a subshell's `(`, `if`/`then`/`do`/`else`/`while`/`until`, the assignments before
it (`X=1 cmd`), or opens `$(…)`, `` `…` `` (in strings too) and `<(…)`; it is a whole word (not
`foo"x"` or `foo$x`), and a prompt (`$ cmd`, in a note) keeps its place. Arguments stay plain,
also the commands that wrappers run (`sudo cmd`, `xargs cmd`: arguments, as tree-sitter has them),
`[ … ]`/`[[ … ]]` tests, arrays, `case` patterns, a `for`'s words and here-documents. Where Prism
loses track of the quotes (a quote it leaves unpaired, a `)` that closes nothing, as after
`"$(cd "$(dirname "$0")")"`), the rest of the block stays plain: its strings' text may look like
code there.

PowerShell (Prism already colours cmdlets with an approved verb, its aliases, keywords and
variables):

| What                                                                                   | Token             | Colour            |
| -------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| types: `[System.IO.File]`, `[List[string]]`, casts, attributes (`[Parameter(…)]`)      | `class-name`      | `--code-function` |
| class and enum names, base types (`class Foo : Bar`)                                   | `class-name`      | `--code-function` |
| `.Member` and `[Type]::Member` that aren't called                                      | `property-access` | `--code-function` |
| method calls (`$a.Trim()`, `[Math]::Round(…)`), commands Prism doesn't know (`mytool`) | `function`        | `--code-function` |
| function, filter and method definitions (`function Build`, `Run() {`)                  | `function`        | `--code-function` |
| a command's parameters (`-Path`, `-Force`)                                             | `parameter`       | `--code-property` |
| hashtable keys (`@{ Key = 1 }`)                                                        | `property`        | `--code-property` |

A type's names are in Prism's `namespace` token, which Obsidian leaves uncoloured: its text is
split around them. A parameter is a name right after a `-` in a command's arguments (not in an
expression: `'{0}' -f $x`, `$a -ceq $b` stay plain). A command's other arguments, a `switch`'s
conditions, an enum's members, attributes' arguments and names Prism splits (`Do-Thing`, whose
verb it doesn't know: its `-` is an operator) stay plain; so does the rest of a block after a
quote Prism leaves unpaired. A prompt (`PS C:\> cmd`) keeps the command's place.

R (Prism colours no names at all: only keywords, operators, numbers, strings):

| What                                                                       | Token             | Colour            |
| -------------------------------------------------------------------------- | ----------------- | ----------------- |
| calls: `f(x)`, `is.na(x)`, `pkg::f(x)`, `x$f(x)`; `f <- function(…)`'s `f` | `function`        | `--code-function` |
| `x$name`, `x@slot` that isn't called                                       | `property-access` | `--code-function` |
| parameters (`function(x, y = 1)`, `\(x)`), named arguments (`f(n = 1)`)    | `parameter`       | `--code-property` |
| parameters' uses in their function and the functions inside it             | `parameter`       | `--code-property` |

A parameter's use is a name that refers to it in its function (its defaults after it too) or in a
function inside it, up to an assignment that makes the name a variable of that inner function
(`x <- …`, `… -> x`, `for (x in …)`: after its statement; in the parameter's own function they
assign the parameter, and `<<-` assigns the one around). Namespaces (`pkg::`) and their data
(`pkg::name`), formulas' terms, names in backticks and other variables stay plain.

Julia (Prism colours no names either):

| What                                                                           | Token             | Colour            |
| ------------------------------------------------------------------------------ | ----------------- | ----------------- |
| calls (`f(x)`, `f.(x)`, `push!(v)`, `obj.f(x)`), macros (`@show`), def names   | `function`        | `--code-function` |
| types: after `::`, `Vector{T}`, `where {T <: Real}`, `struct`/`abstract` names | `class-name`      | `--code-function` |
| `obj.field` that isn't called                                                  | `property-access` | `--code-function` |
| parameters (`function`, `f(x) = …`, `x -> …`, `do x`), keyword arguments       | `parameter`       | `--code-property` |
| parameters' uses in their function and its closures                            | `parameter`       | `--code-property` |
| struct fields (`x::T`, `y`, `const z`)                                         | `property`        | `--code-property` |

A parameter's use is a name that refers to it in its function (`end`'s blocks, or an `f(x) = …`'s
or an arrow's expression) or in a closure inside it (where `x = …` assigns it too), up to a new
variable of the same name: a loop's or a `let`'s (after their line), a comprehension's, `catch e`
or `local x`. Symbols (`:name`), modules (`Base.`), `import`/`using` lines and other variables stay
plain, as do names Prism split (`2x`, `approxπ`, `$x`).

Common Lisp (and Emacs Lisp), Clojure, Scheme and Racket (Prism already colours keywords, Scheme's,
Racket's and Clojure's list heads, `:keywords`, quoted symbols, and Common Lisp's `defun` names and
lambda lists):

| What                                                                                          | Token        | Colour            |
| --------------------------------------------------------------------------------------------- | ------------ | ----------------- |
| Common Lisp: calls and macros, a list's head in code (`(foo x)`, `(loop …)`, `(dolist …)`)    | `function`   | `--code-function` |
| function names: `(defn f …)`, `(defmethod m …)`, `flet`'s and `labels`' functions             | `function`   | `--code-function` |
| parameters: `(define (f a . rest))`, `(lambda (x))`, `(fn [{:keys [a]} & more])`, `#:k [b 1]` | `parameter`  | `--code-property` |
| parameters' uses in their function and its closures (and in later parameters' defaults)       | `parameter`  | `--code-property` |
| Clojure: type hints (`^String s`), class names (`Date`, `java.util.Date`), records, protocols | `class-name` | `--code-function` |

The forms say what a name is: a list's head in code is a call, and the special forms each dialect
has say what their arguments are (lambda lists, bindings, clauses, data). A parameter's use is a
name that refers to it where no `let`, `do`, `loop` clause, `dolist`, `multiple-value-bind`, Clojure
binding vector (`let`, `for`, `loop`, `doseq`, …), `match` pattern or internal `define` hides it.
Quoted data (`'(a b)`, a quasiquote's template outside its `,x` / `~x` unquotes, `#(…)`),
`declare` forms, `defclass` and `defstruct` slots, `case` keys, binding names (`(let ((x 1)))`),
`syntax-rules` and other macros' patterns and templates stay plain; so do unknown `def…` macros
in Common Lisp, whose lists may be data. Names Prism took for a head keep its colour, even where
they bind (Scheme's `(let ((x 1))`: `x` is Prism's `function`).

Objective-C, GLSL, HLSL and Arduino take C's refinements (Arduino C++'s; its grammar
leaves C++'s keywords such as `const`, `static`, `class` plain, and they stay plain), and:

| What                                                                                                                    | Token                          | Colour                               |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------ |
| Objective-C: `@interface Foo<T> : Bar <P>`, `@class A;`, a method's and a cast's types                                  | `class-name`                   | `--code-function`                    |
| Objective-C: a method's selector parts (`- (void)run:(int)n with:(id)x`), a message's (`[a run:1 with:x]`, `[a count]`) | `function`                     | `--code-function`                    |
| Objective-C: methods' and blocks' parameters (`^(int x) {…}`) and their uses                                            | `parameter`                    | `--code-property`                    |
| Objective-C: `@property` names, instance variables                                                                      | `property`                     | `--code-property`                    |
| GLSL: interface blocks (`uniform Camera { mat4 view; } cam;`: `Camera`, `view`)                                         | `class-name`, `property`       | `--code-function`, `--code-property` |
| GLSL and HLSL: parameters with qualifiers (`in vec3 p`, `out float d`), swizzles (`v.xyz`)                              | `parameter`, `property-access` | `--code-property`, `--code-function` |
| HLSL: `cbuffer` names, template arguments (`StructuredBuffer<Particle>`, `InputPatch<T, 3> ip`)                         | `class-name`                   | `--code-function`                    |

A message's receiver (`[NSArray array]`), a category's name, `@synthesize`'s names and property
attributes (`nonatomic`) stay plain; in `[a f:b ? c : d]` only `f` is a selector. Type
constructors (`vec3(1.0)`, `float4(p, 1)`, Arduino's `String(n)`) make values, not declarations.
HLSL's semantics and registers (`: SV_Target`, `: register(b0)`) and a `cbuffer`'s globals stay
plain.

Apex, Solidity, Groovy, Gradle, Vala and D are dialects of the C-like refiner (Java's, C#'s and
Kotlin's rows above apply), with what each language adds:

| What                                                                                        | Token        | Colour            |
| ------------------------------------------------------------------------------------------- | ------------ | ----------------- |
| types Prism leaves plain: supertypes after the first, `List<T>` (Apex, Groovy, Vala), `T[]` | `class-name` | `--code-function` |
| Solidity's `mapping(K => V)`, `T public x`, `S memory s`, `L.T[] calldata a`, `is A, B`     | `class-name` | `--code-function` |
| D's templates (`T f(T)(T a)`, `struct S(T)`), aggregates, `alias`, `class C : B, I`         | `class-name` | `--code-function` |
| parameters and their uses (Solidity's named returns, events, errors, `catch Error(…)`)      | `parameter`  | `--code-property` |
| Groovy's closures (`{ a, b = 0 -> }`, `it`), named arguments (`f(k: v)`, `apply from: x`)   | `parameter`  | `--code-property` |
| fields, Solidity's state variables and struct literals (`S({a: 1})`, `x.call{value: v}`)    | `property`   | `--code-property` |
| Groovy's and Gradle's command calls (`println x`, `id 'a' version '1'`), D's `map!(f)`      | `function`   | `--code-function` |
| Solidity's modifiers' invocations (`) public onlyOwner {`)                                  | `function`   | `--code-function` |

Apex's SOQL queries (Prism's `sql`) are left alone; Apex's built-in types are case-insensitive
keywords. A Groovy name at a statement's start followed by an argument on its line is a command
call when it is lowercase, a type before a declared name when capitalised (`String s`); Gradle's
Groovy keywords Prism leaves plain (`return`, `for`, `int`) are never calls. Crystal takes Ruby's
refiner (Ruby's rows apply) with its types after `:` (`def f(a : Int32) : Bool`), its procs
(`->(n : Int32) { n }`, not proc types `A -> B` or method pointers `->obj.m`) and its macros.

Zig, Odin and V (Prism already has Zig's types where it writes them, `x: T`, `) T {`; V's builtin
types and declared names; Odin's calls and `name :: proc` only):

| What                                                                                             | Token             | Colour            |
| ------------------------------------------------------------------------------------------------ | ----------------- | ----------------- |
| types: Odin's and V's in declarations, signatures, `[]T`, `map[K]V`, `^T`/`&T`, `T{…}`, casts    | `class-name`      | `--code-function` |
| `x.y`, `.red` (an enum literal), Zig's `error.Oops`, that aren't called                          | `property-access` | `--code-function` |
| parameters (Odin's named results, V's receivers, Zig's captures `\|x\|`), Odin's named arguments | `parameter`       | `--code-property` |
| parameters' uses in their function's body                                                        | `parameter`       | `--code-property` |
| struct and union fields, enum values, initializers' keys (`.{ .x = 1 }`, `T{x = 1}`, `T{x: 1}`)  | `property`        | `--code-property` |

Zig and V forbid shadowing, so a parameter's name is its use wherever it is visible: in Zig its
function's body and the containers nested there (a generic's `T`), a capture's in the block or
expression after it; in V its function's body, and a closure's own and captured (`fn [x] () {}`)
names. Odin's procedures see no names around them; there a declaration (`x := x`, `x: T`) hides a
parameter after its statement, an `if`/`for`/`switch` header's names last to the end of its
`else`s. The object before `.` (a variable or a package: `std.mem`, `fmt.println`), constants
(`N :: 5`: a value or a type), V's `match` arms (types or values) and map literals' keys, the ORM's
`sql db {…}`, labels, attributes (`@(private)`, `@[json: 'x']`) and imports stay plain.

GDScript, MATLAB, Tcl, Perl, Elixir and Erlang:

| What                                                                           | Token                           | Colour            |
| ------------------------------------------------------------------------------ | ------------------------------- | ----------------- |
| member reads: `obj.attr` (GDScript), `s.field` (MATLAB), `map.key` (Elixir)    | `property-access`               | `--code-function` |
| GDScript: capitalised names (`Vector2`), `x is int`, `Array[int]`              | `class-name`                    | `--code-function` |
| Perl: `Foo::Bar->new`, `package Foo::Bar`, `isa Foo`; MATLAB: `classdef` names | `class-name`                    | `--code-function` |
| Perl: calls (`f(…)`, `croak "x"`), builtins (`push`, `shift`), methods (`->m`) | `function`                      | `--code-function` |
| MATLAB: `hold on`, `@numel`; Tcl: a script's commands, math functions          | `function`                      | `--code-function` |
| Elixir: `IO.puts "x"`; Erlang: `f/2`, `fun f/1`                                | `function`                      | `--code-function` |
| parameters and their uses (GDScript, MATLAB, Elixir); Tcl's `proc` parameters  | `parameter`                     | `--code-property` |
| MATLAB: a `properties` block's names; Erlang: records' fields                  | `property`                      | `--code-property` |
| Erlang: records' names (`#cart{…}`, `-record(cart, …)`), field reads           | `class-name`, `property-access` | `--code-function` |

GDScript's bodies are indented lines (a lambda's on its header's line ends at `,`); a `var`, `for`
or pattern's `var` hides a parameter to its function's end. Annotations, node paths (`$A/B`,
`%Unique`), enum members and declared names stay plain. MATLAB's functions end at their `end`
(or the next `function` where a file's functions have none; nested ones see their parent's
parameters only where every function has its `end`); `a(i)` is Prism's call either way, and
variables, outputs, `"…"` strings' words and a `...` continuation's comment stay plain. Perl's
hash keys, labels, filehandles (`print STDERR …`), `use`'d modules, heredocs' text and data after
`__END__` stay plain. Tcl's commands are coloured only in scripts for certain (top level, `[…]`,
`proc`'s, `if`'s, `while`'s, `foreach`'s, `catch`'s, `namespace eval`'s bodies, …); other braces
are data, and names with `::` or `.` stay plain. Elixir's pins, defaults' values, binaries' types
and local calls without parentheses stay plain; a match (`x = …`), a `<-` or a `case` clause's
head binds a name again and hides the parameter from there.

Nim (Prism has its calls with brackets, `f(x)`, and colours no other names):

| What                                                                                  | Token             | Colour            |
| ------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| types: after `:` (parameters, variables, fields, results), `seq[T]`, `is T`, `except` | `class-name`      | `--code-function` |
| a type section's names (`P*[T] = ref object of B`: `P`, `T`, `B`)                     | `class-name`      | `--code-function` |
| command calls (`echo x`, `inc i`, `check: …`), a routine's name without `(`           | `function`        | `--code-function` |
| `obj.field`, `s.add x` (Prism has `obj.f(x)`)                                         | `property-access` | `--code-function` |
| parameters (routines, lambdas, `do (x: T):`), keyword arguments (`f(key = 1)`)        | `parameter`       | `--code-property` |
| parameters' uses in their routine's body and its closures                             | `parameter`       | `--code-property` |
| objects' and tuples' fields (`x*, y: T`, `tuple[a, b: int]`, `Point(x: 1)`)           | `property`        | `--code-property` |

A routine's body is the rest of its header's line after `=` and the lines indented past the
header (a lambda in brackets: to its bracket's `,` or end); a parameter's use is a name that
refers to it there, up to a `var`, `let` or `const` of the same name (after its statement), a
loop's variable or `except … as e` (in their block). A command call is a name before an argument
on its line (a name, a literal, `[`, or a prefix operator with no space after it: `echo $x`, not
`a - 1`). Imports, pragmas (`{. … .}`), enum values and concepts' bodies stay plain.

Pascal and Object Pascal (`objectpascal`; Prism colours no names, and its word operators are
lower case only: `AND` stays plain):

| What                                                                                         | Token             | Colour            |
| -------------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| calls (`WriteLn(x)`, `inherited Create`) and statements that are a name alone (`Randomize;`) | `function`        | `--code-function` |
| routines' names (`procedure TFoo.Bar`: `TFoo` a `class-name`)                                | `function`        | `--code-function` |
| types: after `:`, a type section's names and right sides, `class(TBase)`, `on E: EError`     | `class-name`      | `--code-function` |
| `obj.Field`                                                                                  | `property-access` | `--code-function` |
| parameters, and their uses in the routine (its declarations, body and nested routines)       | `parameter`       | `--code-property` |
| records' and classes' fields (variant parts too), properties                                 | `property`        | `--code-property` |

Names compare case-insensitively. A parameter's use is a name that refers to it from its routine's
header to its body's `end`, unless a nested routine's parameter or declaration of the same name
hides it; a routine without a body (a method's declaration, one in a unit's `interface`,
`forward`, `external`) has none, nor has a `with` statement (its names may be fields). Uses
clauses, enumerations' values, variables, constants, labels and a property's accessors stay
plain.

Fortran (Prism colours no names; `a(i)` is a call or an array's element):

| What                                                                                             | Token             | Colour            |
| ------------------------------------------------------------------------------------------------ | ----------------- | ----------------- |
| `call s(…)`; a function of the code, an `external` or an intrinsic before `(`; procedures' names | `function`        | `--code-function` |
| `type(t)`, `class(t)`, `extends(t)`, `type is (t)`, derived types' names                         | `class-name`      | `--code-function` |
| `a%b`, `a%f()`                                                                                   | `property-access` | `--code-function` |
| dummy arguments and their uses (their declarations too), keyword arguments (`f(n=3)`, `len=8`)   | `parameter`       | `--code-property` |
| derived types' components                                                                        | `property`        | `--code-property` |

Names compare case-insensitively. A name before `(` is a call only where the code says so: a
function or subroutine of the block, an `external`, or an intrinsic (`sqrt`, `size`), and not
where a declaration in its unit or a unit around it makes the name a variable (`real :: sum(3)`)
or a `use … only:` may bring it; any other `a(i)` stays plain. A dummy argument's use is a name
that refers to it in its unit or the procedures it contains, unless one of those declares the
name. Fixed-form code's comment lines (`C`, `*` or any letter in the first column, which Prism
has as code), `use`, `implicit`, `format`, `data` and `parameter` statements' names, variables,
modules and common blocks stay plain.

```js
const tokenize = tokenizerFor("ts", { tokens: "rich" });
```

The rich tokens never change one of Obsidian's: they only split plain text, or wrap a token
Obsidian leaves uncoloured (TSX's `maybe-class-name` in a type, PHP's `Foo::`). Removing them
(`withoutRefinements`) gives Obsidian's tokens back, which the tests check on every test input.
In JavaScript and TypeScript, capitalised names outside types (a class used as a value, a
namespace) stay as Obsidian has them.
They are found in one linear pass over the tokens with a stack of brackets (parameters, object
literal, class or interface body, type). What they add to the exact tokens' time, warm, on a
~200 KB block of each language (`npx tsx scripts/rich-bench.ts`, one quiet run, parameters' uses
included; the most where the exact tokenizing is fastest, 7–11 ms for C, Python, Lua, Nix,
PowerShell, Objective-C, R, Julia and Dart against 43–64 ms for JavaScript and TypeScript, so a few
milliseconds per 200 KB either way):

| Rich tokens add | Languages                                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| under 10%       | PHP 2%, Bash 5%, SQL 9%, Perl 4%                                                                                                                                              |
| 10–20%          | JavaScript 13%, TypeScript 11%, JSX 11%, TSX 10%, Java 12%, C# 14%, Kotlin 12%, HLSL 13%, Rust 15%, HCL 12%, PowerShell 14%, Zig 15%, Tcl 18%                                 |
| 20–30%          | Scala 22%, C++ 25%, Ruby 24%, Go 30%, F# 21%, Apex 25%, Vala 22%, Crystal 29%, Odin 26%, V 24%, Common Lisp 25%, Scheme 25%, Racket 20%, GDScript 28%, Elixir 30%, Erlang 21% |
| 30–45%          | Swift 31%, Dart 41%, Python 44%, Lua 33%, Objective-C 36%, Arduino 38%, Nix 35%, OCaml 35%, Solidity 34%, D 35%, Nim 31%, Pascal 42%, Elm 42%, PureScript 44%, MATLAB 43%     |
| 45–70%          | C 51%, GLSL 51%, R 55%, Julia 67%, Groovy 61%, Gradle 54%, Fortran 48%, Haskell 66%, Clojure 50%                                                                              |

All the languages in one process, as in a site build (`--mixed`): 18%.

## Speed

Measured against Prism with Obsidian's components (see
[docs/performance.md](docs/performance.md) and [bench/REPORT.md](bench/REPORT.md)): on the first
pass over a site's code blocks Opal takes about as long as Prism; on large files, once warm, a
median of about 1.3x Prism's time, where Prism relies on the regex engine built into V8.

## License

MIT. The tokenizer is a port of Prism's, and the grammars reproduce Prism's language definitions
(MIT, Lea Verou): see [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md).
