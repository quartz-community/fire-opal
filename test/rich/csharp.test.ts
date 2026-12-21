// Rich tokens for C# (src/rich/csharp.ts, src/rich/clike.ts): the refinements, the cases they
// must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/csharp-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: members, parameters, lambdas, tuples. */
const RICH_PIECES = [
  ...PIECES,
  "((Func<int, T>) ",
  "(x<y>) - ",
  "F(this (T a, T b) r, ",
  "static extern bool F(int a);",
  "T remove(T a) ",
  "case int x when x > n:",
  "bool I.P { get; } ",
  "class A {",
  "struct S {",
  "enum E { A, B = 2 }",
  "int x, y = 1;",
  'public string Name { get; set; } = "";',
  "int X => 1;",
  "public event EventHandler Changed;",
  "void F(",
  "public A(",
  "int a, ",
  "out T b",
  "params object[] c",
  "this string s",
  "string d = null",
  ") {",
  ") => ",
  "catch (E e) ",
  "(a, b) => ",
  "x => ",
  "delegate (int a) {",
  "(int a, string b) t = ",
  "new P { Q = 1 }",
  "(string) ",
  "(a) + b",
  "a.b",
  "a?.b",
  ".C",
  "F (x)",
  "x switch { A => 1, _ => 2 }",
  "case A: ",
  "label: ",
  "a < b && c > d",
  " ? a : b",
  "public T this[int i] {",
  "operator +(T a, T b)",
  '$"{a.B}"',
  "[Attr] ",
  "é",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ";",
  ",",
  "=",
  ".",
  "=>",
  "a + b",
  "x = a;",
  "this.a = a;",
  "goto a;",
  "a: ",
  "int a = ",
  "o is T a && ",
  "class C(int a) : B(a) {",
  "record R(int a) {",
  "int P { get => a; set { a = value; } }",
  "init => ",
  "static a => a",
  '$"{a}"',
  "foreach (var a in xs) ",
  ") => {",
  "} ",
];

supersetSuite("csharp", RICH_PIECES, corpus("csharp"), 10000);

describe("C# refinements", () => {
  const cs = (code: string) => refined("csharp", code);
  it("parameters: modifiers, defaults, params, attributes, delegates, indexers, operators", () => {
    expect(
      cs("void F(int a, out T b, ref int c, params object[] d, string e = null, [In] T f) {}"),
    ).toEqual([
      "a:parameter",
      "b:parameter",
      "c:parameter",
      "d:parameter",
      "e:parameter",
      "f:parameter",
    ]);
    expect(cs("static bool Is(this string s) => s.Length > 0;")).toEqual([
      "s:parameter",
      "s:parameter",
      "Length:property-access",
    ]);
    expect(cs("public delegate void Handler(object sender, int count);")).toEqual([
      "sender:parameter",
      "count:parameter",
    ]);
    expect(
      cs(
        "class A { public T this[int i] { get => xs[i]; } public static A operator +(A l, A r) => l; }",
      ),
    ).toEqual([
      "i:parameter",
      "i:parameter",
      "A:class-name",
      "l:parameter",
      "r:parameter",
      "l:parameter",
    ]);
    expect(cs("class A { void ICollection.CopyTo (Array array, int index) {} }")).toEqual([
      "CopyTo:function",
      "array:parameter",
      "index:parameter",
    ]);
  });
  it("lambdas, anonymous methods, catch", () => {
    expect(cs("xs.ForEach((a, b) => a.Go()); ys.Select(y => y.Name);")).toEqual([
      "a:parameter",
      "b:parameter",
      "a:parameter",
      "y:parameter",
      "y:parameter",
      "Name:property-access",
    ]);
    expect(cs("h += delegate (string a, int pos) { };")).toEqual(["a:parameter", "pos:parameter"]);
    expect(cs("try {} catch (IOException e) {}")).toEqual(["e:parameter"]);
  });
  it("fields, properties, events, enum members, initializers, tuples", () => {
    expect(
      cs(
        'class A {\n  private int count, total = 1;\n  public string Name { get; set; } = "";\n  public int Age { get; private set; }\n  public event EventHandler Changed;\n  int X => 1;\n  void F() { int local = 0; }\n}',
      ),
    ).toEqual([
      "count:property",
      "total:property",
      "Name:property",
      "Age:property",
      "Changed:property",
      "X:property",
    ]);
    expect(cs("enum E { A, B = 2 }")).toEqual(["A:property", "B:property"]);
    expect(cs("var p = new P { Q = 1, R = x.S };")).toEqual([
      "Q:property",
      "R:property",
      "S:property-access",
    ]);
    expect(cs('(int a, string b) t = (1, "");')).toEqual(["a:property", "b:property"]);
  });
  it("member access, casts, interpolations", () => {
    expect(cs("var x = items.Count + o?.Name;")).toEqual([
      "Count:property-access",
      "Name:property-access",
    ]);
    expect(cs("var o = (T) Enum.Parse(t, v);")).toEqual(["T:class-name"]);
    // (generic casts: Prism's operators; `(x<y>) - z`, `(a < b ? 1 : 0)` are no casts)
    expect(cs("var o = ((Node<T>) x).P + ((Func<int, T>)(g => g))(1);")).toEqual([
      "Node:class-name",
      "T:class-name",
      "P:property-access",
      "Func:class-name",
      "T:class-name",
      "g:parameter",
      "g:parameter",
    ]);
    expect(cs("var o = (x<y>) - z + (a < b ? 1 : 0);")).toEqual([]);
    expect(cs('var s = $"{p.Name} is {p.Age}";')).toEqual([
      "Name:property-access",
      "Age:property-access",
    ]);
  });
  it("leaves alone: comparisons, ternaries, parenthesised expressions, switch arms, locals", () => {
    expect(cs("bool c = a < b && c > d;\nx = y ? a : b;\nz = (a) + b;")).toEqual([]);
    expect(cs("var r = x switch { A => 1, B b => 2, _ => 3 };")).toEqual([]);
    expect(cs("switch (x) { case A: break; }\nlabel: x++;")).toEqual([]);
    expect(cs("if (done) return;\nwhile (ok) Step();")).toEqual([]);
    expect(cs("foreach (var item in list) {} var q = from p in people select p;")).toEqual([]);
    expect(cs('using System.Linq;\nstring s = "a.b(c)"; // x.y')).toEqual([]);
  });
  it("tuple types as parameters (and an extension's receiver), extern functions, keywords as names", () => {
    expect(cs("static bool F(this (T[] a, T v) r, (int x, int y) p, int b) => r.a;")).toEqual([
      "a:property",
      "v:property",
      "r:parameter",
      "x:property",
      "y:property",
      "p:parameter",
      "b:parameter",
      "r:parameter",
      "a:property-access",
    ]);
    expect(
      cs('[DllImport("x")]\npublic static extern bool Open(string name, out IntPtr h);'),
    ).toEqual(["name:parameter", "h:parameter"]);
    expect(cs("class A { private T remove(T[] items, int at) { return at; } }")).toEqual([
      "T:class-name",
      "items:parameter",
      "at:parameter",
      "at:parameter",
    ]);
  });
  it("a constraint's `class` opens no class body", () => {
    expect(cs("class A { void F<T>() where T : class, new() { int x = 1; } }")).toEqual([]);
  });
  it("explicit interface members", () => {
    expect(
      cs(
        "class A { bool ICollection.IsSynchronized { get { return false; } } int IList.Count => 1; }",
      ),
    ).toEqual(["IsSynchronized:property", "Count:property"]);
  });
});

describe("C# parameter uses", () => {
  const p = (code: string) => params("csharp", code);
  it("in methods, expression bodies, lambdas, local functions, interpolations", () => {
    expect(p("class A {\n  int F(int a, string s)\n  {\n    return a + s.Length;\n  }\n}")).toBe(
      "class A {\n  int F(int [a], string [s])\n  {\n    return [a] + [s].Length;\n  }\n}",
    );
    expect(p('class A { string F(int a) => $"{a}: {a.B}"; int G(int b) => b; }')).toBe(
      'class A { string F(int [a]) => $"{[a]}: {[a].B}"; int G(int [b]) => [b]; }',
    );
    expect(p("xs.Where(x => x > n).Select((a, i) => { return a * i; }, x);")).toBe(
      "xs.Where([x] => [x] > n).Select(([a], [i]) => { return [a] * [i]; }, x);",
    );
    expect(p("void F(int a) { int L(int b) => a + b; Func<int, int> g = static c => c; }")).toBe(
      "void F(int [a]) { int L(int [b]) => [a] + [b]; Func<int, int> g = static [c] => [c]; }",
    );
    expect(p("class C { C(int a) : base(a) { } T this[int i] { get => xs[i]; } }")).toBe(
      "class C { C(int [a]) : base([a]) { } T this[int [i]] { get => xs[[i]]; } }",
    );
  });
  it("primary constructors: in the whole body (not a record's: its properties)", () => {
    expect(p("class C(int x, string s) : B(x) { int P => x; void F() { G(s); } }")).toBe(
      "class C(int [x], string [s]) : B([x]) { int P => [x]; void F() { G([s]); } }",
    );
    expect(p("struct S(int y) { int Y => y; }\nrecord R(int X) { int Z => X; }")).toBe(
      "struct S(int [y]) { int Y => [y]; }\nrecord R(int [X]) { int Z => X; }",
    );
  });
  it("leaves alone: members, labels, named arguments, shadowing locals, after the body", () => {
    expect(p("class A { void F(int a) { this.a = o.a; G(a: 1); a: goto a; } int b = a; }")).toBe(
      "class A { void F(int [a]) { this.a = o.a; G(a: 1); a: goto a; } int b = a; }",
    );
    // (a lambda's local may hide an outer parameter: C# 8)
    expect(p("void F(int a) { Action g = () => { var a = 1; H(a); }; H(a); }")).toBe(
      "void F(int [a]) { Action g = () => { var a = 1; H(a); }; H([a]); }",
    );
    expect(p("void F(int a) { G(() => { if (o is T a && a.Ok) H(a); }); }")).toBe(
      "void F(int [a]) { G(() => { if (o is T a && a.Ok) H(a); }); }",
    );
    // (an accessor, not a lambda's parameter)
    expect(p("int Q { init => q = value; }")).toBe("int Q { init => q = value; }");
    expect(p("var r = x switch { 1 => a, _ => b };")).toBe("var r = x switch { 1 => a, _ => b };");
    // (a guard is an expression; its pattern's variable hides the parameter)
    expect(p("void F(int n, int x) { switch (o) { case int x when x > n: break; } G(x); }")).toBe(
      "void F(int [n], int [x]) { switch (o) { case int x when x > [n]: break; } G(x); }",
    );
    expect(p("int F(int n) => o switch { int i when i > n => n, _ => 0 };")).toBe(
      "int F(int [n]) => o switch { int i when i > [n] => [n], _ => 0 };",
    );
  });
});

describe("C# rich tokens: linear time", () => {
  richGrowth("csharp", {
    "nested parentheses": "F((a, ",
    "unclosed brackets": "void F(int a, ",
    "class bodies": "class A { int x, y = 1; int P { get; set; } void F(int a) { a.B(); } ",
    lambdas: "(a, b) => ",
    casts: "(T) (T) ",
    "generic casts": "((F<A, B>) ",
    initializers: "new P { Q = ",
    "parameter uses": "void F(int a) { a + a; ",
    "nested lambdas": "F(a => b => a + b, ",
    "primary constructors": "class C(int a) : B(a) { ",
  });
});
