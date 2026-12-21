// Rich tokens for Java (src/rich/java.ts, src/rich/clike.ts): the refinements, the cases they must
// leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/java-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, parameters, lambdas, casts. */
const RICH_PIECES = [
  ...PIECES,
  "new HashMap<K, V>() { ",
  "case P p when p.x > n -> ",
  "Foo.class, ",
  "class A {",
  "class a {",
  "enum E { a, b; ",
  "record R(int x) {}",
  "interface I {",
  "int x, y = 1;",
  "private final List<T> xs;",
  "Map<foo, BAR> ",
  "void f(",
  "public A(",
  "int a, ",
  "final String b",
  "int... c",
  "String[] d",
  "int e[]",
  ") {",
  ") throws E {",
  "catch (E | F e) ",
  "(a, b) -> ",
  "x -> ",
  "(String) ",
  "(a) + b",
  "a.b",
  ".c",
  "f (x)",
  "@A(k = 1) ",
  "case A -> ",
  "case a: ",
  "switch (x) {",
  "label: ",
  "a < b && c > d",
  " ? a : b",
  "new A() {",
  "foo bar;",
  "é",
  "éif",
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
  "->",
  "::",
  "a + b",
  "x = a;",
  "this.a = a;",
  "break a;",
  "a: ",
  "int a = ",
  "o instanceof T a && ",
  "new T() { int a; void g(int b) { ",
  "for (int a : xs) ",
  ") -> {",
  "} ",
];

supersetSuite("java", RICH_PIECES, corpus("java"), 10000);

describe("Java refinements", () => {
  const java = (code: string) => refined("java", code);
  it("parameters: typed, final, generic, varargs, arrays, annotated", () => {
    expect(
      java("void f(int a, final String b, List<T> c, @NonNull T d, int... e, int g[]) {}"),
    ).toEqual([
      "a:parameter",
      "b:parameter",
      "c:parameter",
      "d:parameter",
      "e:parameter",
      "g:parameter",
    ]);
    expect(java("class A { A(int x) {} public <T> T id(T t) { return t; } }")).toEqual([
      "x:parameter",
      "t:parameter",
      "t:parameter",
    ]);
    // a lowercase type is a type
    expect(java("void f(foo x) {}")).toEqual(["foo:class-name", "x:parameter"]);
  });
  it("lambdas, catch, records", () => {
    expect(java("xs.forEach((a, b) -> a.go()); ys.map(y -> y.z);")).toEqual([
      "a:parameter",
      "b:parameter",
      "a:parameter",
      "y:parameter",
      "y:parameter",
      "z:property-access",
    ]);
    expect(java("try {} catch (IOException | RuntimeException e) {}")).toEqual(["e:parameter"]);
    expect(java("record Point(int x, int y) {}")).toEqual(["x:parameter", "y:parameter"]);
  });
  it("fields: lists, initializers, arrays, after methods and nested classes", () => {
    expect(
      java(
        "class A {\n  private int count, total = 1;\n  static List<String> names = new ArrayList<>();\n  int[] arr;\n  void f() { int local = 0; }\n  class B {}\n  long serial = 1L;\n}",
      ),
    ).toEqual([
      "count:property",
      "total:property",
      "names:property",
      "arr:property",
      "serial:property",
    ]);
    expect(java("enum E { a, b; int x; }")).toEqual(["a:property", "b:property", "x:property"]);
    expect(java("new Runnable() { int n; public void run() {} };")).toEqual(["n:property"]);
    expect(java("new HashMap<K, V>() { long serial = 1L; };")).toEqual(["serial:property"]);
  });
  it("field access, calls Prism misses, annotation arguments, lowercase types", () => {
    expect(java("this.count = obj.field.other;")).toEqual([
      "count:property-access",
      "field:property-access",
      "other:property-access",
    ]);
    expect(java("foo (x); café(y);")).toEqual(["foo:function", "café:function"]);
    expect(java('@Named(value = "x", k = 1) int x;')).toEqual(["value:parameter", "k:parameter"]);
    expect(java("class foo {}\nfoo bar = null;")).toEqual(["foo:class-name", "foo:class-name"]);
    expect(java("Object o = (thing) x;")).toEqual(["thing:class-name"]);
  });
  it("type arguments: the names Prism leaves plain in its `generics`", () => {
    expect(java("interface F<IN, OUT> extends Function<IN, OUT> {}\nMap<foo, bar> m;")).toEqual([
      "IN:class-name",
      "OUT:class-name",
      "IN:class-name",
      "OUT:class-name",
      "foo:class-name",
      "bar:class-name",
    ]);
    // a lowercase generic type before a declared name
    expect(java("class C { box<T> x; void f(box<T> y) {} }")).toEqual([
      "box:class-name",
      "x:property",
      "box:class-name",
      "y:parameter",
    ]);
    // a comparison's (Prism's `generics` too)
    expect(java("f(a < b, c > d);")).toEqual([]);
  });
  it("leaves alone: comparisons, ternaries, parenthesised expressions, labels, cases, locals", () => {
    expect(java("boolean c = a < b && c > d;\nx = cond ? a : b;\ny = (a) + b;")).toEqual([]);
    expect(java("outer: for (int i = 0; i < n; i++) { break outer; }")).toEqual([]);
    expect(java("switch (x) { case a -> f(); case b: break; }")).toEqual([]);
    expect(java("if (done) return;\nwhile (ok) step();")).toEqual([]);
    expect(java("int x = 1; String s = t; for (String u : list) {}")).toEqual([]);
    expect(java('import java.util.List;\nString s = "a.b(c)"; // x.y')).toEqual([]);
  });
  it("class literals declare nothing", () => {
    // (`Foo.class, id`: `id` is an argument, not a class's name)
    expect(
      java("class A { void f() { g(Foo.class, engineId); h(X.class, y::z); } class B {} }"),
    ).toEqual([]);
  });
});

describe("Java parameter uses", () => {
  const p = (code: string) => params("java", code);
  it("in methods, constructors, lambdas and catch blocks", () => {
    expect(p("class A { A(int x, String s) { this.x = x; g(s.length(), x + 1); } }")).toBe(
      "class A { A(int [x], String [s]) { this.x = [x]; g([s].length(), [x] + 1); } }",
    );
    expect(p("void f(int a) throws E, F { return a; }")).toBe(
      "void f(int [a]) throws E, F { return [a]; }",
    );
    expect(p("xs.map((a, b) -> a + b, a); ys.forEach(y -> { use(y); }); y;")).toBe(
      "xs.map(([a], [b]) -> [a] + [b], a); ys.forEach([y] -> { use([y]); }); y;",
    );
    expect(p("try { } catch (IOException e) { log(e); } e;")).toBe(
      "try { } catch (IOException [e]) { log([e]); } e;",
    );
    // (an outer parameter in a lambda and an anonymous class: captured)
    expect(p("void f(int n) { r = () -> n; new T() { void g() { h(n); } }; }")).toBe(
      "void f(int [n]) { r = () -> [n]; new T() { void g() { h([n]); } }; }",
    );
  });
  it("leaves alone: after the body, members, labels, declarations, abstract methods", () => {
    expect(p("class A { void f(int a) { } int b = a; abstract void g(int a); int c = a; }")).toBe(
      "class A { void f(int [a]) { } int b = a; abstract void g(int [a]); int c = a; }",
    );
    expect(p("void f(int a) { this.a = o.a; a: for (;;) { break a; continue a; } }")).toBe(
      "void f(int [a]) { this.a = o.a; a: for (;;) { break a; continue a; } }",
    );
    // (a local class's method may declare a local of the name)
    expect(p("void f(int a) { new T() { void g() { int a = 1; h(a); } }; h(a); }")).toBe(
      "void f(int [a]) { new T() { void g() { int a = 1; h(a); } }; h([a]); }",
    );
    // (a lambda's expression body ends with its argument, its statement)
    expect(p("f(x -> x, x); Runnable r = () -> g(); int y = x -> 1; y;")).toBe(
      "f([x] -> [x], x); Runnable r = () -> g(); int y = [x] -> 1; y;",
    );
    expect(p("record P(int x) { int g() { return x; } }")).toBe(
      "record P(int [x]) { int g() { return x; } }",
    );
    expect(p("switch (k) { case a -> f(a); }")).toBe("switch (k) { case a -> f(a); }");
    // (a guard is an expression; its pattern's variable hides the parameter)
    expect(p("void f(int n, int p) { switch (o) { case P p when p.x > n -> n; } }")).toBe(
      "void f(int [n], int [p]) { switch (o) { case P p when p.x > [n] -> [n]; } }",
    );
  });
});

describe("Java rich tokens: linear time", () => {
  richGrowth("java", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "void f(int a, ",
    "class bodies": "class A { int x, y = 1; void f(int a) { a.b(); } ",
    lambdas: "(a, b) -> ",
    casts: "(T) (T) ",
    fields: "int x, ",
    "parameter uses": "void f(int a) { a + a; ",
    "nested lambdas": "f(a -> (b) -> a + b, ",
    "lambda bodies": "x -> { x; ",
  });
});
