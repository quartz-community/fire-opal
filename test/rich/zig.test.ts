// Rich tokens for Zig (src/rich/zig.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/zig-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: members, containers, parameters, captures. */
const RICH_PIECES = [
  ...PIECES,
  "fn f(",
  "fn (",
  "comptime T: type",
  "x: T",
  ") void {",
  ") !T {",
  "struct {",
  "union(enum) {",
  "enum(u8) {",
  "error{",
  "x: i32,",
  "a,",
  ".{ .x = ",
  "T{ .x = ",
  "x.y",
  ".red",
  "error.Oops",
  "if (o) |v| ",
  "for (xs, 0..) |x, i| ",
  "while (it.next()) |x| : (i += 1) ",
  "catch |err| ",
  "else |e| ",
  "=> |*p| ",
  "blk: {",
  "outer: for ",
  "const E = error{",
  "x",
  ";",
  "\n",
  "é",
];

supersetSuite("zig", RICH_PIECES, corpus("zig"), 10000);

describe("Zig refinements", () => {
  const zig = (code: string) => refined("zig", code);
  it("members, enum literals, error names: property-access", () => {
    expect(zig("a.b.c")).toEqual(["b:property-access", "c:property-access"]);
    expect(zig("x = .red;")).toEqual(["red:property-access"]);
    expect(zig("return error.Oops;")).toEqual(["Oops:property-access"]);
    expect(zig("x.?.y")).toEqual(["y:property-access"]);
    // `x.m(` is Prism's `function`; the object stays plain
    expect(zig("std.debug.print(x)")).toEqual(["debug:property-access"]);
  });
  it("initializers' keys", () => {
    expect(zig(".{ .x = 1, .y = a.b }")).toEqual(["x:property", "y:property", "b:property-access"]);
    expect(zig("Point{ .x = 1 }")).toEqual(["x:property"]);
    // a comparison isn't a key
    expect(zig(".{ .x == 1 }")).toEqual(["x:property-access"]);
  });
  it("containers' fields and values", () => {
    expect(zig("const S = struct {\n    x: i32,\n    y: f32 = 0,\n};")).toEqual([
      "x:property",
      "y:property",
    ]);
    expect(zig("const E = enum(u8) { red, green = 2, blue };")).toEqual([
      "red:property",
      "green:property",
      "blue:property",
    ]);
    expect(zig("const U = union(enum) { a: i32, b };")).toEqual(["a:property", "b:property"]);
    expect(zig("x: if (c) u8 else u16,")).toEqual(["x:property"]);
    expect(zig("const E = error{ A, B };")).toEqual(["E:class-name"]);
  });
  it("leaves alone: tuple fields, declarations, labels, variables, objects", () => {
    expect(zig("const T = struct { u32, bool };")).toEqual([]);
    expect(zig("const S = struct { const x = 1; pub fn f() void {} };")).toEqual([]);
    expect(zig("outer: for (xs) |x| {}")).toEqual(["x:parameter"]);
    expect(zig("const x = y;\nvar z = w;")).toEqual([]);
    expect(zig('// a.b\nconst s = "a.b";')).toEqual([]);
  });
});

describe("Zig parameter uses", () => {
  const p = (code: string) => params("zig", code);
  it("a function's parameters, in its body and nested containers", () => {
    expect(p("fn f(a: u8, comptime T: type) T { return a + g(T); }")).toBe(
      "fn f([a]: u8, comptime [T]: type) T { return [a] + g([T]); }",
    );
    expect(p("fn List(comptime T: type) type { return struct { items: []T, n: Box(T) }; }")).toBe(
      "fn List(comptime [T]: type) type { return struct { items: []T, n: Box([T]) }; }",
    );
    expect(p("fn f(self: *S) void { self.x = x; }\nconst y = self;")).toBe(
      "fn f([self]: *S) void { [self].x = x; }\nconst y = self;",
    );
  });
  it("a function type's parameters name nothing outside it", () => {
    expect(p("const F = fn (x: i32) void;\nconst y = x;")).toBe(
      "const F = fn ([x]: i32) void;\nconst y = x;",
    );
    expect(p("extern fn f(x: c_int) c_int;\nconst y = x;")).toBe(
      "extern fn f([x]: c_int) c_int;\nconst y = x;",
    );
  });
  it("captures: in their block or expression", () => {
    expect(p("if (o) |v| f(v) else g(v);")).toBe("if (o) |[v]| f([v]) else g(v);");
    expect(p("for (xs, 0..) |*x, i| { x.* = i; }\nh(x);")).toBe(
      "for (xs, 0..) |*[x], [i]| { [x].* = [i]; }\nh(x);",
    );
    expect(p("while (it.next()) |x| : (i += 1) { f(x); }\nf(x);")).toBe(
      "while (it.next()) |[x]| : (i += 1) { f([x]); }\nf(x);",
    );
    expect(p("const y = g() catch |err| return err;\nf(err);")).toBe(
      "const y = g() catch |[err]| return [err];\nf(err);",
    );
    expect(p("switch (u) { .a => |q| h(q), .b => h(q) }")).toBe(
      "switch (u) { .a => |[q]| h([q]), .b => h(q) }",
    );
  });
  it("leaves alone: bitwise or, members, fields", () => {
    expect(p("const y = (a) | b | c;")).toBe("const y = (a) | b | c;");
    expect(p("fn f(x: u8) S { return .{ .x = x }; }")).toBe(
      "fn f([x]: u8) S { return .{ .x = [x] }; }",
    );
  });
});

describe("Zig rich tokens: linear time", () => {
  richGrowth("zig", {
    "nested blocks": "fn f(a: u8) void { ",
    "unclosed brackets": "f(",
    containers: "struct { x: struct { ",
    captures: "if (o) |v| ",
    "capture blocks": "for (xs) |x| { ",
    initializers: ".{ .x = .{ ",
    members: "a.b.",
    "parameter uses": "fn f(a: u8, b: u8) void { a + b; ",
  });
});
