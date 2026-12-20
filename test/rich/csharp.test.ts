// Rich tokens for C# (src/rich/csharp.ts, src/rich/clike.ts): the refinements, the cases they
// must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/csharp-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: members, parameters, lambdas, tuples. */
const RICH_PIECES = [
  ...PIECES,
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
    ).toEqual(["i:parameter", "A:class-name", "l:parameter", "r:parameter"]);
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
  it("explicit interface members", () => {
    expect(
      cs(
        "class A { bool ICollection.IsSynchronized { get { return false; } } int IList.Count => 1; }",
      ),
    ).toEqual(["IsSynchronized:property", "Count:property"]);
  });
});

describe("C# rich tokens: linear time", () => {
  richGrowth("csharp", {
    "nested parentheses": "F((a, ",
    "unclosed brackets": "void F(int a, ",
    "class bodies": "class A { int x, y = 1; int P { get; set; } void F(int a) { a.B(); } ",
    lambdas: "(a, b) => ",
    casts: "(T) (T) ",
    initializers: "new P { Q = ",
  });
});
