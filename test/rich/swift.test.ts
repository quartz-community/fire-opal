// Rich tokens for Swift (src/rich/swift.ts, src/rich/clike.ts): the refinements, the cases they
// must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/swift-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, labels, closures, conditions. */
const RICH_PIECES = [
  ...PIECES,
  "Array<Array<Int>>, ",
  "Ptr<T>? = nil, ",
  "if let a, b.c(",
  "struct S<T: P>: Q {",
  "class C {",
  "class func ",
  "enum E { case a, b(Int) }",
  "extension X: P where T == Int {",
  "func f(",
  "func g<T>(",
  "init(",
  "init?(",
  "subscript(",
  "_ a: Int, ",
  "label b: [String: T] = [:]",
  "for c: inout T",
  ") -> R {",
  ") throws -> some View {",
  "let x: T = ",
  "var a, b: Int",
  "static let z = ",
  "f(x: ",
  "super.init(frame: ",
  "a[row: 1]",
  "{ a, b in ",
  "{ [weak self] (a: Int) -> Int in ",
  "{ [x = y] _ in ",
  "{ $0 }",
  "xs.map { ",
  "if x {",
  "guard let y = z else {",
  "for x in xs {",
  "switch e { case .a: break\ndefault: () }",
  "case let .b(v) where v > n:",
  "case n, ..<g:",
  " as? T",
  " is T",
  "foo<Int>(",
  "a < b && c > d",
  "obj.prop",
  ".red",
  "import Foundation\n",
  '"\\(a.b)"',
  "é",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  "<",
  ">",
  ":",
  ",",
  "=",
  ".",
  "->",
  " in ",
  "\n",
  "\n    ",
  "a + b",
  "$0 ",
  "let a = a",
  "if let a = a {",
  "guard let a = a else {",
  "for a in xs ",
  "case .x(let a): ",
  "set { newValue }",
  '"\\(a)"',
  "} ",
];

supersetSuite("swift", RICH_PIECES, corpus("swift"), 10000);

describe("Swift refinements", () => {
  const sw = (code: string) => refined("swift", code);
  it("functions: parameters, argument labels, initialisers, subscripts", () => {
    expect(sw('func f(_ a: Int, label b: String = "", for c: inout [T]) -> R? {}')).toEqual([
      "a:parameter",
      "label:parameter",
      "b:parameter",
      "c:parameter",
    ]);
    expect(sw("init?(x: Int) {}\nsubscript(i: Int) -> T { get { } set(v) { } }")).toEqual([
      "x:parameter",
      "i:parameter",
      "v:parameter",
    ]);
    expect(sw("func g(with _: () -> Void) {}")).toEqual(["with:parameter"]);
  });
  it("types: members, enum cases, class members", () => {
    expect(
      sw(
        "struct P<T>: Hashable {\n  let x: Int\n  var a, b: [String: T] = [:]\n  static let z = 1\n  func f() { let local = 1 }\n}",
      ),
    ).toEqual(["x:property", "a:property", "b:property", "z:property"]);
    expect(sw("enum E: Int {\n  case a, c\n  indirect case d\n}")).toEqual([
      "a:property",
      "c:property",
      "d:property",
    ]);
    expect(sw("class A {\n  class func f() {}\n  class var x: Int { 1 }\n}")).toEqual([
      "x:property",
    ]);
  });
  it("calls: labels, trailing closures, closures, generic calls, members", () => {
    expect(sw("g(x: a, y: b).h.k\nsuper.init(frame: r)\nm[row: 1] = 2")).toEqual([
      "x:parameter",
      "y:parameter",
      "h:property-access",
      "k:property-access",
      "frame:parameter",
      "row:parameter",
    ]);
    expect(sw("let c = xs.map { a, b in a.count }.filter { $0 > 1 }")).toEqual([
      "map:function",
      "a:parameter",
      "b:parameter",
      "a:parameter",
      "count:property-access",
      "filter:function",
      "$0:parameter",
    ]);
    expect(sw("f { [weak self] (a: Int, _) -> Int in a }\nfoo<Int>(1)")).toEqual([
      "f:function",
      "a:parameter",
      "a:parameter",
      "foo:function",
    ]);
    expect(sw('x = .red\nlet s = "\\(obj.prop)"')).toEqual([
      "red:property-access",
      "prop:property-access",
    ]);
  });
  it("leaves alone: conditions, patterns, locals, comparisons, imports", () => {
    expect(
      sw("if x {}\nguard let y = z else { return }\nwhile ok {}\nfor i in xs {}\nswitch e {}"),
    ).toEqual([]);
    expect(
      sw("switch e {\ncase .a: 1\ncase let .b(v): v\ncase x where x > 0: x\ndefault: 0\n}"),
    ).toEqual(["a:property-access"]);
    expect(sw("let c = a < b && c > d\nvar e = a < b")).toEqual([]);
    expect(sw("import Foundation\nlet (a, b) = t")).toEqual([]);
  });
  it("nested and optional generics close their types; conditions' clauses are expressions", () => {
    // (Prism's `>>`, `>?` are one operator)
    expect(sw("func f(a: Array<Array<Int>>, b: Int) {}")).toEqual(["a:parameter", "b:parameter"]);
    expect(sw("init(prev: Ptr<T>? = nil, next: Ptr<T>? = nil) {}")).toEqual([
      "prev:parameter",
      "next:parameter",
    ]);
    expect(
      sw("if let a, message.contains(a) {}\nguard let f = g(), !phrase.isEmpty else {}"),
    ).toEqual(["isEmpty:property-access"]);
    // (a capitalised internal name: Prism's; a short argument's subscript takes labels)
    expect(
      sw("func f(\n  openURLContexts URLContexts: Set<U>) {}\nxs.map { $0[keyPath: p] }"),
    ).toEqual(["openURLContexts:parameter", "map:function", "$0:parameter", "keyPath:parameter"]);
  });
});

describe("Swift parameter uses", () => {
  const p = (code: string) => params("swift", code);
  it("the internal name (not the label), closures, `$0`, interpolations, accessors", () => {
    expect(
      p('func f(from start: Int, _ x: Int) -> Int {\n  return g(x: x, s: "\\(start)")\n}'),
    ).toBe(
      'func f([from] [start]: Int, _ [x]: Int) -> Int {\n  return g([x]: [x], [s]: "\\([start])")\n}',
    );
    expect(p("func f(n: Int) {\n  let z = xs.map { a in a + n }.filter { $0 > n }\n}\nn")).toBe(
      "func f([n]: Int) {\n  let z = xs.map { [a] in [a] + [n] }.filter { [$0] > [n] }\n}\nn",
    );
    expect(
      p("var p: Int {\n  get { q }\n  set { q = newValue }\n  didSet { log(oldValue) }\n}"),
    ).toBe("var p: Int {\n  get { q }\n  set { q = [newValue] }\n  didSet { log([oldValue]) }\n}");
    expect(p("init(a: Int) { self.a = a }")).toBe("init([a]: Int) { self.a = [a] }");
    // (after an `if let`'s `,`, an expression)
    expect(p("func f(m: String) {\n  if let a, m.contains(a), g(m) {}\n}")).toBe(
      "func f([m]: String) {\n  if let a, [m].contains(a), g([m]) {}\n}",
    );
  });
  it("leaves alone: `if let`'s and `guard let`'s locals, loop and pattern variables", () => {
    expect(p("func f(x: Int?) {\n  if let x = x { use(x) }\n  use(x)\n}")).toBe(
      "func f([x]: Int?) {\n  if let x = [x] { use(x) }\n  use([x])\n}",
    );
    expect(p("func f(x: Int?) {\n  guard let x = x else { return use(x) }\n  use(x)\n}")).toBe(
      "func f([x]: Int?) {\n  guard let x = [x] else { return use([x]) }\n  use(x)\n}",
    );
    expect(
      p("func f(a: Int, b: E) {\n  let a = a + 1\n  use(a)\n  for b in bs { use(b) }\n}"),
    ).toBe("func f([a]: Int, [b]: E) {\n  let a = [a] + 1\n  use(a)\n  for b in bs { use(b) }\n}");
    expect(p("func f(y: Int) {\n  switch v { case .some(let y): use(y) }\n}")).toBe(
      "func f([y]: Int) {\n  switch v { case .some(let y): use(y) }\n}",
    );
    // (`case let` binds every name of its pattern)
    expect(p("func f(v: Int) {\n  switch e { case let .b(v): use(v) }\n  use(v)\n}")).toBe(
      "func f([v]: Int) {\n  switch e { case let .b(v): use(v) }\n  use(v)\n}",
    );
  });
  it("case patterns without `let` are expressions; guards are", () => {
    expect(
      p(
        "func f(n: Int, g: Int) {\n  switch e {\n  case n, ..<g: 1\n  case .a(n): 2\n  case let x where x > n: 3\n  case .b where xs[n] == g: 4\n  }\n}",
      ),
    ).toBe(
      "func f([n]: Int, [g]: Int) {\n  switch e {\n  case [n], ..<[g]: 1\n  case .a([n]): 2\n  case let x where x > [n]: 3\n  case .b where xs[[n]] == [g]: 4\n  }\n}",
    );
  });
});

describe("Swift rich tokens: linear time", () => {
  richGrowth("swift", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "func f(a: [Int: ",
    "type bodies": "struct A: B {\n  let y: T = 1\n  func f(a: Int) -> R { a.b() }\n",
    closures: "{ a, b in ",
    generics: "f<A<B<",
    comparisons: "a < b && ",
    conditions: "if a { ",
    "parameter uses": "func f(a: Int) {\n  a + a\n",
    "if let": "func f(a: Int?) {\n  if let a = a { ",
    "short arguments": "xs.map { $0 + ",
  });
});
