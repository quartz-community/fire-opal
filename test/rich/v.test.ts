// Rich tokens for V (src/rich/v.ts): the refinements, the cases they must leave alone, that they
// only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/v-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: signatures, bodies, types, initializers. */
const RICH_PIECES = [
  ...PIECES,
  "fn f(",
  "fn (mut c Config) add[T](",
  "a int, mut b []T",
  ") !Item {",
  ") (int, string) {",
  "fn [x] (a int) int {",
  "struct S {",
  "pub mut:\n",
  "\tname string = 'x' @[json: 'n']\n",
  "enum E {\n",
  "interface I {\n",
  "type A = B | C",
  "Point{x: 1}",
  "[]int{len: 3}",
  "map[string]int{}",
  "f(a, name: 'x')",
  "x as T",
  "x is T",
  "match x {",
  "sql db {",
  "x.y",
  ".red",
  "'${x.y}'",
  "import os { read }\n",
  "@[inline]\n",
  "x := ",
  "\n|| ",
  "x",
  "\n",
  "é",
];

supersetSuite("v", RICH_PIECES, corpus("v"), 10000);

describe("V refinements", () => {
  const v = (code: string) => refined("v", code);
  it("declarations: structs' fields, enums' values, interfaces, sum types", () => {
    expect(
      v("struct S {\n\tBase\npub mut:\n\titems []Item = [] @[json: 'i']\n\topt ?int\n}"),
    ).toEqual(["Base:class-name", "items:property", "Item:class-name", "opt:property"]);
    expect(v("enum Color {\n\tred\n\tgreen = 2\n}")).toEqual(["red:property", "green:property"]);
    expect(v("interface Shape {\n\tdraw(c Canvas) bool\n\tname string\n}")).toEqual([
      "c:parameter",
      "Canvas:class-name",
      "name:property",
    ]);
    expect(v("type Expr = Add | Num\n\t| Neg")).toEqual([
      "Add:class-name",
      "Num:class-name",
      "Neg:class-name",
    ]);
  });
  it("signatures: receivers, generics, parameters, results", () => {
    expect(v("fn (mut c Config) add[T](item T, opts ?Opts) !Item {}")).toEqual([
      "c:parameter",
      "Config:class-name",
      "add:function",
      "T:class-name",
      "item:parameter",
      "T:class-name",
      "opts:parameter",
      "Opts:class-name",
      "Item:class-name",
    ]);
    expect(v("fn f(args []string, cb fn (mut Emitter, T)) map[string]Foo {}")).toEqual([
      "args:parameter",
      "cb:parameter",
      "Emitter:class-name",
      "T:class-name",
      "Foo:class-name",
    ]);
  });
  it("expressions: initializers, keys, members, casts", () => {
    expect(v("p := &Point{x: 1, y: a.b}")).toEqual([
      "Point:class-name",
      "x:property",
      "y:property",
      "b:property-access",
    ]);
    expect(v("b := []Item{len: 3, init: Item{}}")).toEqual([
      "Item:class-name",
      "len:property",
      "init:property",
      "Item:class-name",
    ]);
    expect(v("call(a, name: 'x')\nc := .red")).toEqual(["name:property", "red:property-access"]);
    expect(v("n := x as Num\nif x is ast.Ident {\n}")).toEqual([
      "Num:class-name",
      "Ident:class-name",
    ]);
    expect(v("println('${c.name}')")).toEqual(["name:property-access"]);
  });
  it("leaves alone: headers, match arms, the ORM's blocks, maps' keys, imports, attributes", () => {
    expect(v("if x {\n}\nfor y in ys {\n}")).toEqual([]);
    expect(v("match e {\n\tAdd { 1 }\n\telse { 0 }\n}")).toEqual([]);
    expect(v("rows := sql db {\n\tselect from User\n}")).toEqual([]);
    expect(v("m := {'a': 1, k: 2}")).toEqual([]);
    expect(v("import os { read_file }\nmodule main")).toEqual([]);
    expect(v("@[heap]\nstruct S {}")).toEqual([]);
    expect(v("a := [1, 2, 3]\nb := [x, y]!")).toEqual([]);
    expect(v("// x.y\n/* T{a: 1} */ s := 'a.b'")).toEqual([]);
  });
});

describe("V parameter uses", () => {
  const p = (code: string) => params("v", code);
  it("in the body", () => {
    expect(p("fn (mut c Config) add(item Item) {\n\tc.items << item\n}\nx := item")).toBe(
      "fn (mut [c] Config) add([item] Item) {\n\t[c].items << [item]\n}\nx := item",
    );
  });
  it("closures see their own parameters and what they capture", () => {
    expect(p("fn f(a int, b int) {\n\tg := fn [a] (x int) int { return a + b + x }\n}")).toBe(
      "fn f([a] int, [b] int) {\n\tg := fn [[a]] ([x] int) int { return [a] + b + [x] }\n}",
    );
  });
  it("leaves alone: members, keys, a function type's parameters", () => {
    expect(p("fn f(x int) {\n\tg(s.x, T{x: x}, x: x)\n}")).toBe(
      "fn f([x] int) {\n\tg(s.x, T{x: [x]}, x: [x])\n}",
    );
    expect(p("type F = fn (x int) int\ny := x")).toBe("type F = fn ([x] int) int\ny := x");
  });
});

describe("V rich tokens: linear time", () => {
  richGrowth("v", {
    "nested blocks": "fn f(a int) {\n",
    "unclosed brackets": "f(",
    initializers: "T{x: T{",
    types: "x := []map[string][]",
    structs: "struct S {\n\tx int\n",
    closures: "fn [a] (x int) int {",
    "parameter uses": "fn f(a int, b int) { a + b\n",
    members: "a.b.",
    strings: "'${x}' ",
  });
});
