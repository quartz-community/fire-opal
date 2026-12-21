// Rich tokens for Python (src/rich/python.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/python-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: headers, annotations, calls, lambdas. */
const RICH_PIECES = [
  ...PIECES,
  "def f(",
  "def f[T](",
  "class A(",
  "class A[T]:",
  "lambda ",
  "lambda x: ",
  "lambda x=1, *a: ",
  "def f(a, b):\n    ",
  "\n    ",
  "\n  ",
  "\n",
  " a ",
  "[a for a in ",
  " for b in ",
  "except ",
  "except (A, b.C) as e:",
  " -> ",
  "->",
  ") -> T:",
  "x: ",
  "self.x: T = ",
  "a.b",
  ".c(",
  "f(x=",
  "key=",
  ", ",
  ": ",
  "=",
  "*",
  "**",
  "/",
  "[",
  "]",
  "(",
  ")",
  "{",
  "}",
  ":",
  "\n    ",
  "\n        ",
  "\\\n",
  ";",
  "import a.b",
  "from . import (",
  "Dict[str, T]",
  "x | None",
  "@d(k=1)\n",
  "é",
  "éif",
  "def g():\n        ",
  "\n        ",
  " as ",
  " += ",
  " := ",
  "global ",
  "nonlocal ",
  "del ",
  "case ",
  "a, b = ",
  "a[k] = ",
  "\n>>> ",
  "\n... ",
  ">>> def f(a):",
  "...",
];

supersetSuite("python", RICH_PIECES, corpus("python"), 10000);

describe("Python refinements", () => {
  const py = (code: string) => refined("python", code);
  it("parameters: plain, annotated, defaults, *args, **kwargs, keyword-only, positional-only", () => {
    expect(py("def f(a, b: Foo = 1, *args: Bar, c=2, **kw) -> Baz:\n    pass")).toEqual([
      "a:parameter",
      "b:parameter",
      "Foo:class-name",
      "args:parameter",
      "Bar:class-name",
      "c:parameter",
      "kw:parameter",
      "Baz:class-name",
    ]);
    expect(py("def f(self, x, /, *, y): ...")).toEqual([
      "self:parameter",
      "x:parameter",
      "y:parameter",
    ]);
    // a builtin's name as a parameter stays Obsidian's (`id`), the next one is still a parameter
    expect(py("def f(id, type=None, z=0): pass")).toEqual(["z:parameter"]);
  });
  it("lambda parameters, and their colon is no annotation", () => {
    expect(py("g = lambda x, y=1, *a, **k: x.real")).toEqual([
      "x:parameter",
      "y:parameter",
      "a:parameter",
      "k:parameter",
      "x:parameter",
      "real:property-access",
    ]);
    expect(py("d = {k: lambda: 0, j: lambda v: v}")).toEqual(["v:parameter", "v:parameter"]);
  });
  it("type hints: annotations, return types, generics, unions, dotted, PEP 695", () => {
    expect(py("x: Dict[str, List[Foo]] = {}")).toEqual([
      "Dict:class-name",
      "List:class-name",
      "Foo:class-name",
    ]);
    expect(py("self.y: Foo | None = None")).toEqual(["y:property-access", "Foo:class-name"]);
    expect(py("def f() -> np.ndarray: ...")).toEqual(["np:class-name", "ndarray:class-name"]);
    // (Prism has no `function` for a name before `[`)
    expect(py("def f[T: Base](x: T) -> T: ...")).toEqual([
      "f:function",
      "T:class-name",
      "Base:class-name",
      "x:parameter",
      "T:class-name",
      "T:class-name",
    ]);
    expect(py("v: Annotated[int, Field(gt=0)] = 1")).toEqual([
      "Annotated:class-name",
      "Field:function",
      "gt:parameter",
    ]);
  });
  it("attributes, calls and keyword arguments", () => {
    expect(py("a.b.c(d, key=e.f)")).toEqual([
      "b:property-access",
      "c:function",
      "key:parameter",
      "f:property-access",
    ]);
    expect(py("Foo(1)\nfoo (x)")).toEqual(["Foo:function", "foo:function"]);
    expect(py("print(x, end='')")).toEqual(["end:parameter"]);
    expect(py("@app.route('/', methods=['GET'])\ndef f(): pass")).toEqual(["methods:parameter"]);
  });
  it("class bases and fields", () => {
    expect(
      py(
        "class A(Base, mod.Mixin[T], metaclass=M):\n    x: int = 0\n    y = 1\n    def m(self):\n        z = 2\n",
      ),
    ).toEqual([
      "Base:class-name",
      "mod:class-name",
      "Mixin:class-name",
      "T:class-name",
      "metaclass:parameter",
      "x:property",
      "y:property",
      "self:parameter",
    ]);
    // the class body ends with its indentation
    expect(py("class A:\n    x = 1\ny = 2\n")).toEqual(["x:property"]);
    // a body on the header's line
    expect(py("class A: x = 1; y: T = 2\nz = 3\nclass B:e= f(k)\nw = 1")).toEqual([
      "x:property",
      "y:property",
      "T:class-name",
      "e:property",
      "f:function",
    ]);
  });
  it("a soft keyword before a `.` is a module's name", () => {
    expect(py("class A(case.TestCase):\n    pass\nexcept match.Skip as e: pass")).toEqual([
      "TestCase:class-name",
      "Skip:class-name",
    ]);
  });
  it("exceptions", () => {
    expect(
      py("try:\n    pass\nexcept (KeyError, err.Bad) as e:\n    pass\nexcept Other, e:\n    pass"),
    ).toEqual(["KeyError:class-name", "err:class-name", "Bad:class-name", "Other:class-name"]);
  });
  it("leaves alone: dicts, slices, walrus, imports, strings, f-strings, comments, conditions", () => {
    expect(py("d = {a: b, 'c': d}\ns = a[x:y]\nif (n := 1): pass")).toEqual([]);
    expect(py("import os.path\nfrom .mod import (a,\n    b)\nfrom a.b import c as d")).toEqual([]);
    expect(py('s = \'a.b(c=1)\'  # x.y(z)\nt = f\'{a.b(c=1)}\'\nu = """p: Q"""')).toEqual([]);
    expect(py("x = a if b else c\nfor k in d: pass\nwhile x: pass\nelse: pass")).toEqual([]);
  });
  it("leaves alone: names Prism split (its \\w is ASCII-only)", () => {
    expect(py("éif(x)")).toEqual([]);
  });
});

describe("Python parameter uses", () => {
  const p = (code: string) => params("python", code);
  const py = (code: string) => refined("python", code);
  it("in the function's code, assignments included; `self` too", () => {
    expect(p("def f(a, b=1, *args, **kw):\n    a += b\n    return g(a, *args, k=kw[a])")).toBe(
      "def f([a], [b]=1, *[args], **[kw]):\n    [a] += [b]\n    return g([a], *[args], [k]=[kw][[a]])",
    );
    expect(p("class A:\n    def m(self, x):\n        self.x = x\n        return {x: self}")).toBe(
      "class A:\n    def m([self], [x]):\n        [self].x = [x]\n        return {[x]: [self]}",
    );
    expect(p("def f(x): return x\nx")).toBe("def f([x]): return [x]\nx");
  });
  it("in lambdas, and lambdas' own", () => {
    expect(p("def f(a):\n    g = lambda b, c=a: a + b + c\n    return g, b")).toBe(
      "def f([a]):\n    g = lambda [b], [c]=[a]: [a] + [b] + [c]\n    return g, b",
    );
    expect(p("h = lambda x: x\nx")).toBe("h = lambda [x]: [x]\nx");
    expect(p("k = (lambda x: x, x)")).toBe("k = (lambda [x]: [x], x)");
  });
  it("defaults and decorators are the code around the function", () => {
    expect(p("def f(a):\n    @d(a)\n    def g(b=a):\n        pass")).toBe(
      "def f([a]):\n    @d([a])\n    def g([b]=[a]):\n        pass",
    );
  });
  it("in nested functions and classes (closures) that don't bind the name", () => {
    expect(p("def f(a):\n    def g():\n        return a\n    return a")).toBe(
      "def f([a]):\n    def g():\n        return [a]\n    return [a]",
    );
    expect(p("class A:\n    def m(self):\n        def inner(x):\n            self.x = x\n")).toBe(
      "class A:\n    def m([self]):\n        def inner([x]):\n            [self].x = [x]\n",
    );
    // a class body sees the function around it; its methods skip the class's own names
    expect(p("def f(a):\n    class B:\n        x = a\n    a")).toBe(
      "def f([a]):\n    class B:\n        x = [a]\n    [a]",
    );
    expect(p("def f(a):\n    class B:\n        a = 1\n        def m(s):\n            a\n")).toBe(
      "def f([a]):\n    class B:\n        a = 1\n        def m([s]):\n            [a]\n",
    );
    // targets that bind nothing: attributes, subscripts (their index), keyword arguments
    expect(p("def f(a, k):\n    def g():\n        a.x = d[k] = h(k=1)\n        a, k\n")).toBe(
      "def f([a], [k]):\n    def g():\n        [a].x = d[[k]] = h([k]=1)\n        [a], [k]\n",
    );
    expect(p("def f(a, k):\n    def g():\n        del a[k], a.x\n        a\n")).toBe(
      "def f([a], [k]):\n    def g():\n        del [a][[k]], [a].x\n        [a]\n",
    );
    // two levels up; a one-line body
    expect(p("def f(a):\n    def g():\n        def h(): return a\n")).toBe(
      "def f([a]):\n    def g():\n        def h(): return [a]\n",
    );
  });
  it("after an Ellipsis statement", () => {
    expect(p("def f(q):\n    ...\n    q")).toBe("def f([q]):\n    ...\n    [q]");
  });
  it("in a REPL's session: `>>> ` and `... ` prompts start lines", () => {
    // a doctest's
    expect(p(">>> def f(x, y):\n...     return x + y\n...\n>>> f(1, 2)\n3\n>>> x")).toBe(
      ">>> def f([x], [y]):\n...     return [x] + [y]\n...\n>>> f(1, 2)\n3\n>>> x",
    );
    // an interpreter's (no `...`), a class body
    expect(p(">>> def g(a):\n\tif a: return a\n\n>>> class A:\n...     z = 1\n")).toBe(
      ">>> def g([a]):\n\tif [a]: return [a]\n\n>>> class A:\n...     z = 1\n",
    );
    expect(py(">>> class A:\n...     z = 1")).toEqual(["z:property"]);
    // not a prompt: a shift, an Ellipsis, a prompt in brackets
    expect(p("def f(a):\n    ... \n    a >> b\n    (a,\n... a)")).toBe(
      "def f([a]):\n    ... \n    [a] >> b\n    ([a],\n... [a])",
    );
  });
  it("leaves alone: a closure's use of a name its body binds, anywhere in it", () => {
    const binds = [
      "a = 1",
      "a += 1",
      "a <<= 1",
      "x, a = 1, 2",
      "(x, a) = t",
      "[x, a] = t",
      "x = a = 1",
      "a: int",
      "a: int = 1",
      "for a in t: pass",
      "for (x, a) in t: pass",
      "with t as a: pass",
      "with t as (x, a): pass",
      "try: pass\n        except E as a: pass",
      "import a",
      "import x as a",
      "from x import (y,\n            a)",
      "def a(): pass",
      "class a: pass",
      "global a",
      "nonlocal a",
      "del a",
      "del x, (a)",
      "(a := 1)",
      "if t: a = 1",
      "match t:\n            case x, a: pass",
    ];
    for (const b of binds) {
      const code = `def f(a):\n    def g():\n        print(a)\n        h()\n        ${b}\n        a\n`;
      expect(p(code).split("def g()")[1], b).not.toContain("[a]");
    }
    // the innermost function that binds it
    expect(p("def f(a):\n    def g():\n        a = 1\n        def h():\n            a\n")).toBe(
      "def f([a]):\n    def g():\n        a = 1\n        def h():\n            a\n",
    );
    // a class body's own name (its code doesn't see the function's)
    expect(p("def f(a):\n    class B:\n        a = a\n")).toBe(
      "def f([a]):\n    class B:\n        a = a\n",
    );
    // the nested function's own parameter, and a lambda's
    expect(p("def f(a):\n    def g(a):\n        return lambda a: a\n")).toBe(
      "def f([a]):\n    def g([a]):\n        return lambda [a]: [a]\n",
    );
  });
  it("leaves alone: after the function, comprehensions' targets, imports, f-strings", () => {
    expect(p("def f(a):\n    pass\na = 1\nprint(a)")).toBe(
      "def f([a]):\n    pass\na = 1\nprint(a)",
    );
    expect(p("def f(x, n):\n    return [x * n for x in range(n)], x")).toBe(
      "def f([x], [n]):\n    return [x * [n] for x in range([n])], [x]",
    );
    expect(p("def f(a, b):\n    a.b\n    import a\n    return f'{a}'")).toBe(
      "def f([a], [b]):\n    [a].b\n    import a\n    return f'{a}'",
    );
  });
});

describe("Python rich tokens: linear time", () => {
  richGrowth("python", {
    "nested parentheses": "f(a=(b, ",
    "unclosed brackets": "x: Dict[",
    parameters: "def f(a: T = 1, *b, **c) -> R:\n    pass\n",
    lambdas: "lambda a, b=1: ",
    "class bodies": "class A(B):\n    x: int = 1\n",
    indentation: "class A:\n" + "    ",
    attributes: "a.b.c(",
    imports: "from a import (b,\n",
    "parameter uses": "def f(a, b):\n    a + b\n",
    "nested functions": "def f(a):\n  a\n  ",
    comprehensions: "def f(a):\n    [a for a in [a for b in ",
    "lambda bodies": "lambda a: lambda b: a + b, ",
    closures: "def f(a):\n  def g():\n    a = a\n    def h():\n      a; a; a\n",
    prompts: ">>> def f(a):\n...     a\n... \n",
    "deep closures": "def f(a):\n def g():\n  def h():\n   def i():\n    a; a = 1; a\n",
  });
});
