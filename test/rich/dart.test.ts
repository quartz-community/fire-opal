// Rich tokens for Dart (src/rich/dart.ts, src/rich/clike.ts): the refinements, the cases they must
// leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/dart-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, parameters, arrows, cascades. */
const RICH_PIECES = [
  ...PIECES,
  "class A extends B with M implements I {",
  "enum E { a, b }",
  "final int x;",
  "String? name;",
  "static const y = 1;",
  "late final z = ",
  "int get area => ",
  "set area(int v) {}",
  "A(this.x, {required int z, super.key})",
  "A.named(int a, [int? b = 2])",
  "void f(int a, void g(K k)) ",
  "int? h() ",
  "T f<T>(",
  "external void e(int a);",
  "=> ",
  "async ",
  "f(name: ",
  "xs.forEach((x) { ",
  "(a, b) => ",
  "..c = 2",
  "?..d()",
  "...xs",
  "x as int",
  " is! double",
  "for (int i = 0; i < n; i++) ",
  "switch (x) { case 1: final int y = 1; }",
  "@override\n",
  "@A(b: 1)",
  "a < b && c > d",
  "List<int> ",
  "<num>[]",
  "a < b, c > d",
  "obj.prop",
  "obj?.prop",
  '"${a.b} $c"',
  "é",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  "<",
  ">",
  "?",
  ":",
  ",",
  "=",
  ";",
  ".",
  "\n",
];

supersetSuite("dart", RICH_PIECES, corpus("dart"), 10000);

describe("Dart refinements", () => {
  const dt = (code: string) => refined("dart", code);
  it("functions: parameters, optional and named ones, field parameters, return types", () => {
    expect(dt("void f(int a, [int? b = 2], {required T c, this.d}) {}")).toEqual([
      "int:class-name",
      "a:parameter",
      "int:class-name",
      "b:parameter",
      "c:parameter",
      "d:parameter",
    ]);
    expect(dt("int add(int a, int b) => a + b;\nexternal double e(num x);")).toEqual([
      "int:class-name",
      "int:class-name",
      "a:parameter",
      "int:class-name",
      "b:parameter",
      "double:class-name",
      "num:class-name",
      "x:parameter",
    ]);
    expect(dt("T first<T>(List<T> xs, bool test(T x)) {}")).toEqual([
      "first:function",
      "xs:parameter",
      "bool:class-name",
      "x:parameter",
    ]);
  });
  it("classes: fields, getters, setters, constructors, enums", () => {
    expect(
      dt(
        "class P {\n  final int x;\n  String? name;\n  static const y = 1;\n  late double z;\n  P(this.x, {super.key});\n  int get area => x;\n  set area(int v) {}\n}",
      ),
    ).toEqual([
      "int:class-name",
      "x:property",
      "name:property",
      "y:property",
      "double:class-name",
      "z:property",
      "x:parameter",
      "key:parameter",
      "int:class-name",
      "area:property",
      "int:class-name",
      "v:parameter",
    ]);
    expect(dt("enum Color { red, green }")).toEqual(["red:property", "green:property"]);
  });
  it("calls: named arguments, lambdas, cascades, members, type tests", () => {
    expect(dt("f(a: 1, b: (x) { x.y; }, c: (p, q) => p);")).toEqual([
      "a:parameter",
      "b:parameter",
      "x:parameter",
      "y:property-access",
      "c:parameter",
      "p:parameter",
      "q:parameter",
    ]);
    expect(dt("final s = Paint()..color = c..strokeWidth = 2;\nobj?.prop;\nx as int;")).toEqual([
      "color:property-access",
      "strokeWidth:property-access",
      "prop:property-access",
      "int:class-name",
    ]);
  });
  it("type arguments: the names Prism leaves plain in its `generics`", () => {
    expect(
      dt(
        "List<int> xs = <double>[];\nclass A<T extends num> {}\nFuture<Map<String, _Node>> f() => g<bool>();",
      ),
    ).toEqual([
      "int:class-name",
      "double:class-name",
      "num:class-name",
      "_Node:class-name",
      "g:function",
      "bool:class-name",
    ]);
  });
  it("leaves alone: locals, comparisons, spreads, maps, case patterns", () => {
    expect(dt("var a = 1;\nfinal b = a < c && d > e;")).toEqual([]);
    // (Prism's `generics`, both: comparisons)
    expect(dt("f(a < b, c > d);\nif (i < n && j > m) {}")).toEqual([]);
    expect(dt("final l = [...xs];\nfinal m = {a: 1};")).toEqual([]);
    expect(dt("switch (x) {\n  case a:\n    break;\n}")).toEqual([]);
  });
});

describe("Dart rich tokens: linear time", () => {
  richGrowth("dart", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "void f(int a, {",
    "class bodies": "class A {\n  final int x;\n  int f(int a) => a.b;\n",
    lambdas: "f((a) { ",
    cascades: "a..b",
    comparisons: "a < b && ",
  });
});
