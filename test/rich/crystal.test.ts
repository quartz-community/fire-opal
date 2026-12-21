// Rich tokens for Crystal (src/rich/ruby.ts: Ruby's refiner, with Crystal's tokens): the
// refinements, the cases they must leave alone, that they only add to Obsidian's tokens, and
// linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/crystal-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: types, procs, blocks, macros. */
const RICH_PIECES = [
  ...PIECES,
  'def f(a : Int32, b : String = "x", *r, **o) : Bool',
  "property x : Int32",
  "->(n : Int32) { n }",
  "-> x { x }",
  "->obj.m(Int32)",
  "Proc(Int32 -> Int32)",
  "xs.map { |v| v }",
  "xs.map &.name",
  "[] of String",
  '@[JSON::Field(key: "k")]',
  "{{ name.id }}",
  "{% for x in xs %}",
  "case x in",
  "end",
  "do |a, b|",
  "(",
  ")",
  "{",
  "}",
  "|",
  ":",
  ".",
  "\n",
];

supersetSuite("crystal", RICH_PIECES, corpus("crystal"), 10000);

describe("Crystal refinements", () => {
  const cr = (code: string) => refined("crystal", code);
  it("type annotations, parameters, calls without parentheses", () => {
    expect(cr("def dist(other : Point, n : Int32 = 1) : Float64\nend")).toEqual([
      "other:parameter",
      "Point:class-name",
      "n:parameter",
      "Int32:class-name",
      "Float64:class-name",
    ]);
    expect(cr("property x : Int32\nputs x")).toEqual([
      "property:function",
      "Int32:class-name",
      "puts:function",
    ]);
  });
  it("procs (one `->` operator in Crystal's grammar), not proc types or method pointers", () => {
    expect(cr("sq = ->(n : Int32) { n * n }")).toEqual([
      "n:parameter",
      "Int32:class-name",
      "n:parameter",
      "n:parameter",
    ]);
    expect(cr("f = ->Math.sin(Float64)\ng : Int32 -> Int32")).toEqual([
      "Math:class-name",
      "sin:function",
      "Float64:class-name",
      "Int32:class-name",
      "Int32:class-name",
    ]);
  });
  it("blocks, `&.`, macros' `in`", () => {
    expect(cr("xs.map { |v| v + 1 }\nys = xs.map &.name")).toEqual([
      "map:property-access",
      "v:parameter",
      "v:parameter",
      "map:property-access",
      "name:property-access",
    ]);
    expect(cr("{% for name in %w(a b) %}\n{% end %}")).toEqual([]);
  });
});

describe("Crystal parameter uses", () => {
  const p = (code: string) => params("crystal", code);
  it("in methods, blocks and procs, not after them", () => {
    expect(p("def f(a : Int32)\n  a + 1\nend\na")).toBe("def f([a] : Int32)\n  [a] + 1\nend\na");
    expect(p('xs.each do |x|\n  puts "#{x}"\nend')).toBe('xs.each do |[x]|\n  puts "#{[x]}"\nend');
  });
});

describe("Crystal rich tokens: linear time", () => {
  richGrowth("crystal", {
    "nested parentheses": "f((a, ",
    procs: "->(a : Int32) { ",
    blocks: "xs.map { |v| ",
    "type annotations": "def f(a : Proc(",
  });
});
