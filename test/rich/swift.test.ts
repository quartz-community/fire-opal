// Rich tokens for Swift (src/rich/swift.ts, src/rich/clike.ts): the refinements, the cases they
// must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/swift-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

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
      "count:property-access",
      "filter:function",
    ]);
    expect(sw("f { [weak self] (a: Int, _) -> Int in a }\nfoo<Int>(1)")).toEqual([
      "f:function",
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
  });
});
