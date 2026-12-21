// Rich tokens for D (src/rich/d.ts, src/rich/clike.ts): the refinements, the cases they must leave
// alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/d-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, templates, lambdas. */
const RICH_PIECES = [
  ...PIECES,
  "struct S(T) {",
  "class C : Base, I {",
  "enum E { a, b }",
  "enum n = 1;",
  "alias A = int;",
  "int x, y;",
  "T max(T)(",
  "int a, ",
  "in string b",
  "ref T[] c",
  ") pure nothrow @safe {",
  ") if (isT!T) {",
  "this(int v) {",
  "(int x) => ",
  "a => ",
  "xs.map!(a => a)",
  "to!string(x)",
  "cast(T) x",
  "foreach (i, x; xs) ",
  "Node* p;",
  "a.b",
  "é",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ";",
  ",",
  ":",
  "=",
  "!",
  "} ",
];

supersetSuite("d", RICH_PIECES, corpus("d"), 10000);

describe("D refinements", () => {
  const dl = (code: string) => refined("d", code);
  it("types Prism leaves plain: aggregates, templates, supertypes, aliases, pointers", () => {
    expect(dl("struct Point { int x, y; }\nenum Color { red, Green }")).toEqual([
      "Point:class-name",
      "x:property",
      "y:property",
      "Color:class-name",
      "red:property",
      "Green:property",
    ]);
    expect(dl("T max(T)(T a, T b) {}")).toEqual([
      "T:class-name",
      "T:class-name",
      "T:class-name",
      "a:parameter",
      "T:class-name",
      "b:parameter",
    ]);
    expect(dl("class Shape : Base, Drawable {}\nalias Sides = uint;")).toEqual([
      "Base:class-name",
      "Drawable:class-name",
      "Sides:class-name",
    ]);
  });
  it("parameters with storage classes, attributes and contracts; constructors; lambdas", () => {
    expect(dl("bool f(in string s, ref int[] xs) pure nothrow @safe { }")).toEqual([
      "s:parameter",
      "xs:parameter",
    ]);
    expect(dl("bool f(string s) in { } do { }")).toEqual(["s:parameter"]);
    expect(dl("class C { this(double a) { } }")).toEqual(["a:parameter"]);
    expect(dl("auto sq = (int x) => x * x; xs.map!(a => a * 2).array;")).toEqual([
      "x:parameter",
      "x:parameter",
      "x:parameter",
      "map:function",
      "a:parameter",
      "a:parameter",
      "array:property-access",
    ]);
  });
  it("leaves alone: constants, locals, comparisons", () => {
    expect(dl("enum maxSides = 12; int i = 0; auto b = a < c && d > e;")).toEqual([]);
  });
});

describe("D parameter uses", () => {
  const p = (code: string) => params("d", code);
  it("in functions and lambdas, not after them", () => {
    expect(p("int f(int a) { return g(a, (b) => a + b); } a;")).toBe(
      "int f(int [a]) { return g([a], ([b]) => [a] + [b]); } a;",
    );
    // (a local of the name hides it)
    expect(p("int f(int a) { int a = 1; return a; }")).toBe(
      "int f(int [a]) { int a = 1; return a; }",
    );
  });
});

describe("D rich tokens: linear time", () => {
  richGrowth("d", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "void f(int a, ",
    templates: "T f(T)(",
    "class bodies": "class A : B { int x; void f(int a) { a.b(); } ",
    instances: "a!(b!(",
    "parameter uses": "void f(int a) { a + a; ",
  });
});
