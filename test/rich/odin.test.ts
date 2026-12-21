// Rich tokens for Odin (src/rich/odin.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/odin-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, types, signatures, literals. */
const RICH_PIECES = [
  ...PIECES,
  "f :: proc(",
  "a, b: int",
  "c := 3",
  ") -> (r: T, ok: bool) {",
  " -> T {",
  "T :: struct {",
  "struct($T: typeid) where N > 0\n{",
  "E :: enum u8 {",
  "union {",
  "x: [dynamic]^T",
  "map[K]V",
  "bit_set[E; u8]",
  "pkg.T",
  "Maybe(int)",
  "T{x = 1}",
  "[]int{1, 2}",
  "x := x",
  "x: T = ",
  "cast(T)",
  "x.(T)",
  "new(T)",
  "f(x, name = 1)",
  "for v, i in xs {",
  "if x := f(); x {",
  "switch v in u {",
  "case int, ^T:",
  "@(private)\n",
  "#force_inline ",
  "$T",
  "x.y",
  ".Red",
  "label: for ",
  "\n{",
  "x",
  "\n",
  "é",
];

supersetSuite("odin", RICH_PIECES, corpus("odin"), 10000);

describe("Odin refinements", () => {
  const odin = (code: string) => refined("odin", code);
  it("declarations' types: containers, aliases, variables", () => {
    expect(odin("Entity :: struct {\n\tpos: Vec2,\n\tusing base: Base,\n}")).toEqual([
      "Entity:class-name",
      "pos:property",
      "Vec2:class-name",
      "base:property",
      "Base:class-name",
    ]);
    expect(odin("Kind :: enum u8 { A, B = 2 }")).toEqual([
      "Kind:class-name",
      "u8:class-name",
      "A:property",
      "B:property",
    ]);
    expect(odin("Shape :: union { Circle, ^Square }")).toEqual([
      "Shape:class-name",
      "Circle:class-name",
      "Square:class-name",
    ]);
    expect(odin("Id :: distinct int\nVec2 :: [2]f32")).toEqual([
      "Id:class-name",
      "int:class-name",
      "Vec2:class-name",
      "f32:class-name",
    ]);
    expect(odin("x: [dynamic]^rl.Color\nm: map[string]int")).toEqual([
      "Color:class-name",
      "string:class-name",
      "int:class-name",
    ]);
  });
  it("signatures: parameters, results, types", () => {
    expect(odin("add :: proc(a, b: int, c := 3) -> (r: int, ok: bool) {}")).toEqual([
      "a:parameter",
      "b:parameter",
      "int:class-name",
      "c:parameter",
      "r:parameter",
      "int:class-name",
      "ok:parameter",
      "bool:class-name",
    ]);
    expect(odin("F :: proc(int, string) -> bool")).toEqual([
      "int:class-name",
      "string:class-name",
      "bool:class-name",
    ]);
    expect(odin("f :: #force_inline proc() {}")).toEqual(["f:function"]);
  });
  it("expressions: literals, members, named arguments, casts", () => {
    expect(odin("e := Entity{pos = {1, 2}}")).toEqual(["Entity:class-name", "pos:property"]);
    expect(odin("s := []int{1, 2}")).toEqual(["int:class-name"]);
    expect(odin("x := a.b.c\ny := .Red")).toEqual([
      "b:property-access",
      "c:property-access",
      "Red:property-access",
    ]);
    expect(odin("f(x, flags = .A)")).toEqual(["flags:parameter", "A:property-access"]);
    expect(odin("x := cast(f32)y\nz := v.(int)\np := new(Node)")).toEqual([
      "f32:class-name",
      "int:class-name",
      "Node:class-name",
    ]);
    expect(odin("switch v in u {\ncase int, ^Foo:\n}")).toEqual([
      "int:class-name",
      "Foo:class-name",
    ]);
  });
  it("leaves alone: constants, packages, labels, attributes, headers, lengths", () => {
    expect(odin("N :: 5\nX :: Other")).toEqual([]);
    expect(odin("fmt.println(x)")).toEqual([]);
    expect(odin("outer: for x in xs {\n\tbreak outer\n}")).toEqual([]);
    expect(odin('@(private = "file")\nx := 1')).toEqual([]);
    expect(odin("if x {\n}\nfor y in ys {\n}")).toEqual([]);
    expect(odin("a: [N]int")).toEqual(["int:class-name"]);
    expect(odin("x := size_of(T)")).toEqual([]);
    expect(odin('// x: T\n/* y: U */ s := "a.b"')).toEqual([]);
  });
});

describe("Odin parameter uses", () => {
  const p = (code: string) => params("odin", code);
  it("in the body, Allman style too", () => {
    expect(p("f :: proc(a: int) -> (r: int) {\n\tr = a + 1\n\treturn\n}")).toBe(
      "f :: proc([a]: int) -> ([r]: int) {\n\t[r] = [a] + 1\n\treturn\n}",
    );
    expect(p("f :: proc(a: int) -> int\n{\n\treturn a\n}")).toBe(
      "f :: proc([a]: int) -> int\n{\n\treturn [a]\n}",
    );
  });
  it("a declaration hides one after its statement", () => {
    expect(p("f :: proc(x: int) {\n\tx := x\n\tg(x)\n}")).toBe(
      "f :: proc([x]: int) {\n\tx := [x]\n\tg(x)\n}",
    );
    expect(p("f :: proc(x: int) {\n\t{\n\t\tx: int = 1\n\t\tg(x)\n\t}\n\tg(x)\n}")).toBe(
      "f :: proc([x]: int) {\n\t{\n\t\tx: int = 1\n\t\tg(x)\n\t}\n\tg([x])\n}",
    );
  });
  it("a header's names last through its `else`s; a loop's after its range", () => {
    expect(
      p("f :: proc(x: int) {\n\tif x, ok := g(x); ok {\n\t} else {\n\t\th(x)\n\t}\n\th(x)\n}"),
    ).toBe(
      "f :: proc([x]: int) {\n\tif x, ok := g([x]); ok {\n\t} else {\n\t\th(x)\n\t}\n\th([x])\n}",
    );
    expect(p("f :: proc(d: T) {\n\tfor d in d.ds {\n\t\tg(d)\n\t}\n}")).toBe(
      "f :: proc([d]: T) {\n\tfor d in [d].ds {\n\t\tg(d)\n\t}\n}",
    );
  });
  it("nested procedures see none of them", () => {
    expect(p("f :: proc(x: int) {\n\tg := proc(y: int) -> int { return x + y }\n\th(x)\n}")).toBe(
      "f :: proc([x]: int) {\n\tg := proc([y]: int) -> int { return x + [y] }\n\th([x])\n}",
    );
  });
  it("leaves alone: members, keys, named arguments, a proc type's parameters", () => {
    expect(p("f :: proc(x: int) {\n\tg(s.x, T{x = x}, x = x)\n}")).toBe(
      "f :: proc([x]: int) {\n\tg(s.x, T{x = [x]}, [x] = [x])\n}",
    );
    expect(p("F :: proc(x: int)\ny := x")).toBe("F :: proc([x]: int)\ny := x");
  });
});

describe("Odin rich tokens: linear time", () => {
  richGrowth("odin", {
    "nested blocks": "f :: proc(a: int) {\n",
    "unclosed brackets": "f(",
    containers: "struct { x: struct { ",
    literals: "T{x = T{",
    types: "x: [dynamic]map[",
    headers: "if x := f(); x {\n",
    declarations: "x := x\n",
    "parameter uses": "f :: proc(a, b: int) { a + b\n",
    members: "a.b.",
  });
});
