// Rich tokens for Dart (src/rich/dart.ts, src/rich/clike.ts): the refinements, the cases they must
// leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/dart-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, parameters, arrows, cascades. */
const RICH_PIECES = [
  ...PIECES,
  "class A extends B with M implements I {",
  "enum E { a, b }",
  "_N._(int this.a, ",
  "f({bool m: false, ",
  "Future<(int, {bool b})> f(",
  "<(int a, String)>[",
  "Map<K, (A, B)>> m",
  "extension type X(int v) ",
  "f(a, extension, b)",
  "for (final extension in ",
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
  "extends _B ",
  " on _E ",
  "case _E.x:",
  "int Function(int, String s)? ",
  "operator []=(",
  "void set(",
  "get y => ",
  "A._(",
  "@N<T Function(U)>(",
  "= (v) ",
  "_L<T> ",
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
  "a + b",
  "var a = a;",
  "for (final a in xs) ",
  "var (a, b) = ",
  "case int a: ",
  " : a = a, ",
  "=> a",
  "'$a ${a}'",
  "(a) { ",
  "} ",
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
      "a:parameter",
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
      "x:parameter",
      "y:property-access",
      "c:parameter",
      "p:parameter",
      "q:parameter",
      "p:parameter",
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
  it("type arguments with record types (Prism's operators): types, field names plain", () => {
    expect(
      dt(
        "class A {\n  Map<String, (int, {bool b})> m = {};\n  Future<Result<(H, List<Uri>), F>>\n  run(\n    Hook hook,\n  ) async => f(hook);\n}\nfinal t = <(int ms, int tick)>[];",
      ),
    ).toEqual([
      "int:class-name",
      "bool:class-name",
      "m:property",
      "hook:parameter",
      "hook:parameter",
      "int:class-name",
      "int:class-name",
    ]);
    // (no comparison: `a < (b)` has a space; `<(b)>` with no name or literal after it)
    expect(dt("if (a < (b) && c > (d)) {}\nx = f<(int)>;")).toEqual([]);
  });
  it("supertypes, private types, function types", () => {
    expect(dt("class _A extends _Base<int> with _M implements double, _I {}")).toEqual([
      "_A:class-name",
      "_Base:class-name",
      "int:class-name",
      "_M:class-name",
      "double:class-name",
      "_I:class-name",
    ]);
    expect(dt("mixin M on _B {}\ntry {} on _E catch (e) {}")).toEqual([
      "_B:class-name",
      "_E:class-name",
      "e:parameter",
    ]);
    expect(dt("switch (s) {\n  case _State.done:\n    break;\n}")).toEqual([
      "_State:class-name",
      "done:property-access",
    ]);
    // a function type's lone names are types (not parameters), its return type before it
    expect(dt("void f(double Function(double, int?) g, int Function(int a) h) {}")).toEqual([
      "double:class-name",
      "double:class-name",
      "int:class-name",
      "g:parameter",
      "int:class-name",
      "int:class-name",
      "a:parameter",
      "h:parameter",
    ]);
    expect(dt("typedef F = num Function(num);\nclass A { bool Function(String) test; }")).toEqual([
      "num:class-name",
      "num:class-name",
      "bool:class-name",
      "test:property",
    ]);
    expect(dt("class C { _List<T> _rest; _List<T> get rest => _rest; }")).toEqual([
      "_List:class-name",
      "_rest:property",
      "_List:class-name",
      "rest:property",
    ]);
  });
  it("operators, methods named get and set, named constructors, getters without a type", () => {
    expect(
      dt("class M { void operator []=(K key, V value) {} V operator [](Object? key) {} }"),
    ).toEqual(["key:parameter", "value:parameter", "key:parameter"]);
    expect(dt("class H { void set(String name, Object v) {} get y => 1; }")).toEqual([
      "name:parameter",
      "v:parameter",
      "y:property",
    ]);
    expect(dt("class T { T._(this.zone, Duration d); external factory T.raw(String n); }")).toEqual(
      ["zone:parameter", "d:parameter", "n:parameter"],
    );
    expect(dt("Arena get zoneArena {}")).toEqual(["zoneArena:property"]);
  });
  it("named arguments in nested and const calls, annotations with type arguments, lambdas", () => {
    expect(dt("f(http.get(u, headers: h));\nreturn const App(home: x);")).toEqual([
      "headers:parameter",
      "home:parameter",
    ]);
    expect(dt("class C { static const d = const Duration(seconds: 1); const C(this.x); }")).toEqual(
      ["d:property", "seconds:parameter", "x:parameter"],
    );
    expect(dt("@Native<Int Function(Handle)>(isLeaf: true)\nexternal int f(Handle h);")).toEqual([
      "isLeaf:parameter",
      "int:class-name",
      "h:parameter",
    ]);
    expect(dt("p.handler = (msg) { };\nreturn (v) {};")).toEqual([
      "handler:property-access",
      "msg:parameter",
      "v:parameter",
    ]);
    // (a call of `set`, a parenthesised value, `on` as a name)
    expect(dt("set(a, b);\nx = (a) + b;\nf(on: 1);")).toEqual([]);
  });
  it("leaves alone: locals, comparisons, spreads, maps, case patterns", () => {
    expect(dt("var a = 1;\nfinal b = a < c && d > e;")).toEqual([]);
    // (Prism's `generics`, both: comparisons)
    expect(dt("f(a < b, c > d);\nif (i < n && j > m) {}")).toEqual([]);
    expect(dt("final l = [...xs];\nfinal m = {a: 1};")).toEqual([]);
    expect(dt("switch (x) {\n  case a:\n    break;\n}")).toEqual([]);
    // (`extension` as a name: no declaration follows)
    expect(dt("f(a, extension, b) {\n  for (final extension in extensions) { int x; }\n}")).toEqual(
      ["a:parameter", "b:parameter", "int:class-name"],
    );
  });
  it("private and lowercase named constructors, typed field parameters, old defaults", () => {
    expect(
      dt(
        "class _N {\n  _N._(int this.a, _T this.b);\n  const _N.c({T super.k});\n  PCG.seeded() {}\n}",
      ),
    ).toEqual([
      "_N:class-name",
      "_N:class-name",
      "int:class-name",
      "a:parameter",
      "_T:class-name",
      "b:parameter",
      "_N:class-name",
      "k:parameter",
      "PCG:class-name",
    ]);
    expect(dt("String f({bool m: false, List<String> xs: const []}) => xs;")).toEqual([
      "bool:class-name",
      "m:parameter",
      "xs:parameter",
      "xs:parameter",
    ]);
  });
  it("extension types: the representation, `type` plain", () => {
    expect(dt("extension type Meters(int v) {}\nextension type const M._(T v) {}")).toEqual([
      "int:class-name",
      "v:parameter",
    ]);
  });
});

describe("Dart parameter uses", () => {
  const p = (code: string) => params("dart", code);
  it("in functions, arrow bodies, closures, interpolations, initializer lists", () => {
    expect(p("int f(int a, [int b = 1], {required int c}) => a + b + c;\na;")).toBe(
      "int f(int [a], [int [b] = 1], {required int [c]}) => [a] + [b] + [c];\na;",
    );
    expect(
      p("void g(int a) {\n  xs.forEach((v) { print(v + a); });\n  print('$a ${a.abs()}');\n}"),
    ).toBe(
      "void g(int [a]) {\n  xs.forEach(([v]) { print([v] + [a]); });\n  print('$[a] ${[a].abs()}');\n}",
    );
    expect(p("class A {\n  A(int y, {int z = 0}) : w = y + z {\n    print(y);\n  }\n}")).toBe(
      "class A {\n  A(int [y], {int [z] = 0}) : w = [y] + [z] {\n    print([y]);\n  }\n}",
    );
    expect(p("T m<T>(T f(E e)) => g(this, f);\nfoo(a: a);")).toBe(
      "T m<T>(T f(E [e])) => g(this, [f]);\nfoo([a]: a);",
    );
    expect(p("int f(int a) => switch (a) { 1 => a, _ => 0 };")).toBe(
      "int f(int [a]) => switch ([a]) { 1 => [a], _ => 0 };",
    );
  });
  it("leaves alone: field parameters, initialized fields, hiding locals and patterns, members", () => {
    // (`this.x` is a parameter in the initializer list, the field in the body)
    expect(p("class A {\n  A(this.x, {this.z}) : y = x + z {\n    print(x);\n  }\n}")).toBe(
      "class A {\n  A(this.[x], {this.[z]}) : y = [x] + [z] {\n    print(x);\n  }\n}",
    );
    expect(p("class A {\n  A(this.x) : y = x;\n  f() => x;\n}")).toBe(
      "class A {\n  A(this.[x]) : y = [x];\n  f() => x;\n}",
    );
    expect(p("class A {\n  A(int x) : x = x;\n}")).toBe("class A {\n  A(int [x]) : x = [x];\n}");
    expect(p("void f(int a) {\n  if (c) {\n    var a = 1;\n    g(a);\n  }\n  g(a);\n}")).toBe(
      "void f(int [a]) {\n  if (c) {\n    var a = 1;\n    g(a);\n  }\n  g([a]);\n}",
    );
    expect(
      p(
        "void f(int a, int b) {\n  for (final a in xs) g(a);\n  var (b, c) = r;\n  g(a, b, o.a);\n}",
      ),
    ).toBe(
      "void f(int [a], int [b]) {\n  for (final a in xs) g(a);\n  var (b, c) = r;\n  g(a, b, o.a);\n}",
    );
    expect(p("void f(int a) {\n  switch (o) { case int a: g(a); }\n}")).toBe(
      "void f(int [a]) {\n  switch (o) { case int a: g(a); }\n}",
    );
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
    "function types": "int Function(",
    supertypes: "class A extends _B implements ",
    "parameter uses": "void f(int a) { a + a; ",
    "arrow bodies": "f((a) => (b) => a + b, ",
    "initializer lists": "A(int a) : b = a, ",
    "record types": "Future<(int, ",
  });
});
