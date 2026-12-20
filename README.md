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

| Option       | Type                     | Default      | Description                                                                                                                                                          |
| ------------ | ------------------------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokenTypes` | `boolean`                | `true`       | Add `data-token-type` to each token Obsidian colours: which of its `--code-*` colours it gets (`keyword`, `string`, `comment`, …).                                   |
| `tokens`     | `"obsidian"` \| `"rich"` | `"obsidian"` | `"obsidian"`: Obsidian's tokens, exactly. `"rich"`: those plus [rich tokens](#rich-tokens) in JavaScript, TypeScript, JSX, TSX, Python, Java, C#, Kotlin, C and C++. |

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
tokens: **JavaScript, TypeScript, JSX, TSX**, **Python**, **Java**, **C#**, **Kotlin**, **C** and
**C++**; the others are unchanged in rich mode.

JavaScript, TypeScript, JSX and TSX:

| What                                                                | Token             | Colour            |
| ------------------------------------------------------------------- | ----------------- | ----------------- |
| types: after `:`, in `<…>`, unions, `as`, `satisfies`, `implements` | `class-name`      | `--code-function` |
| keys of object literals, interfaces, type literals, classes, enums  | `property`        | `--code-property` |
| parameters: plain, optional, defaulted, rest, destructured, arrow   | `parameter`       | `--code-property` |
| `.prop` that isn't called (TypeScript; JavaScript already has it)   | `property-access` | `--code-function` |
| keys and constants bound to functions (`emit: async (ctx): R => …`) | `function`        | `--code-function` |

Python:

| What                                                                           | Token             | Colour            |
| ------------------------------------------------------------------------------ | ----------------- | ----------------- |
| type hints: after `:` and `->`, in `[…]`, unions, `type X = …`, base classes   | `class-name`      | `--code-function` |
| exceptions in `except` clauses                                                 | `class-name`      | `--code-function` |
| calls: `f(x)`, `obj.m(x)`, `Foo(x)`                                            | `function`        | `--code-function` |
| `.attr` that isn't called                                                      | `property-access` | `--code-function` |
| parameters (`def`, `lambda`; defaults, `*args`, `**kwargs`), keyword arguments | `parameter`       | `--code-property` |
| fields of a class body (`name: str = ""`, `count = 0`)                         | `property`        | `--code-property` |

Import statements, strings and f-strings are left alone; a name Prism already colours (a
builtin such as `int` or `len`, a keyword, a decorator) stays as it is.

Java, C# and Kotlin (Prism already has Java's and C#'s types; Kotlin's are the refiner's):

| What                                                                               | Token             | Colour            |
| ---------------------------------------------------------------------------------- | ----------------- | ----------------- |
| Kotlin's types: after `:`, in `<…>`, `as`/`is`, receivers, supertypes, class names | `class-name`      | `--code-function` |
| types Prism misses: lowercase (`foo bar;`), casts (`(T) x`), `T operator +`        | `class-name`      | `--code-function` |
| parameters: methods, constructors, records, lambdas, `catch`, C#'s `out`/`params`  | `parameter`       | `--code-property` |
| named arguments: Kotlin's `f(name = v)`, Java's annotations `@A(name = v)`         | `parameter`       | `--code-property` |
| fields, C#'s properties and events, Kotlin's `val`/`var` in a class body           | `property`        | `--code-property` |
| enum members, C#'s object initializers (`new T { P = 1 }`) and tuple element names | `property`        | `--code-property` |
| `.field`, `?.field` that isn't called                                              | `property-access` | `--code-function` |
| calls Prism misses: `f (x)`, Kotlin's `f<T>()` and `run { }`                       | `function`        | `--code-function` |

Local variables, labels, case patterns and comparisons (`a < b && c > d`) stay plain; Kotlin's
string templates and C#'s interpolated strings are refined as code.

C and C++ (Prism already has calls, declared functions, `struct`/`enum`/`class` names, C's `*_t`
types and C++'s base classes):

| What                                                                                    | Token             | Colour            |
| --------------------------------------------------------------------------------------- | ----------------- | ----------------- |
| types where only a type can be: `Foo x;`, `Foo *p = …;`, parameters, members, `typedef` | `class-name`      | `--code-function` |
| casts' and `sizeof`'s types: `(Foo *) p`, `(Foo) x`, `sizeof(Foo *)`                    | `class-name`      | `--code-function` |
| parameters: definitions, prototypes, function pointers (`void (*cb)(int)`)              | `parameter`       | `--code-property` |
| struct and union fields (bit fields too), enum constants, designators (`{ .x = 1 }`)    | `property`        | `--code-property` |
| `.x`, `->x` that isn't called                                                           | `property-access` | `--code-function` |
| C++: scopes (`std::`), template arguments, `using X = T`, `-> T`, `new T`               | `class-name`      | `--code-function` |
| C++: lambdas', operators', constructors' and templates' (`int N`) parameters            | `parameter`       | `--code-property` |
| C++: class members (after `public:` too), brace member initializers (`: x_{v}`)         | `property`        | `--code-property` |

What C leaves ambiguous stays plain: `a * b;`, `a & b;` and C++'s `a < b > c;` (a declaration or
an expression), C++'s `Foo x(a, b)` (a variable's initializer or a function's parameters),
`(a) - b`, `(a) * b`, `(f)(x)` (a cast or an expression), unnamed parameters (`f(Foo, Bar)`),
unless the name is a known type: declared in the same code block (`typedef`, `struct`, used as a
type, a template's parameter) or a standard one (`FILE`, `std::string`, `std::vector`). Locals,
labels, `case` labels, namespaces' names, macros' arguments and preprocessor lines stay plain;
Prism's `function` for member initializers `: x(1)` stays.

```js
const tokenize = tokenizerFor("ts", { tokens: "rich" });
```

The rich tokens never change one of Obsidian's: they only split plain text, or wrap a token
Obsidian leaves uncoloured (TSX's `maybe-class-name` in a type). Removing them
(`withoutRefinements`) gives Obsidian's tokens back, which the tests check on every test input.
Capitalised names outside types (a class used as a value, a namespace) stay as Obsidian has them.
They are found in one linear pass over the tokens with a stack of brackets (parameters, object
literal, class or interface body, type), so they cost about a tenth of the tokenizing time in
JavaScript and TypeScript, about a quarter in Python (whose tokenizing is six times faster), and
10–17% in Java, C# and Kotlin, a quarter to a third in C and C++. `npm run oracle:rich` scores them against the TypeScript
compiler's classification and, for the others, tree-sitter's syntax trees (dev only). Adding a language: `src/rich/README.md`.

## Speed

Measured against Prism with Obsidian's components (see
[docs/performance.md](docs/performance.md) and [bench/REPORT.md](bench/REPORT.md)): on the first
pass over a site's code blocks Opal takes about as long as Prism; on large files, once warm, a
median of about 1.3x Prism's time, where Prism relies on the regex engine built into V8.

## License

MIT. The tokenizer is a port of Prism's, and the grammars reproduce Prism's language definitions
(MIT, Lea Verou): see [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md).
