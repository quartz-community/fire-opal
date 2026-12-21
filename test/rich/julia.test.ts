// Rich tokens for Julia (src/rich/julia.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/julia-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: definitions, calls, types, blocks. */
const RICH_PIECES = [
  ...PIECES,
  "function f(",
  "function Base.show(",
  "function (",
  "macro m(",
  "f(x) = ",
  "f(x)::T where {T} = ",
  "(f::F)(x) = ",
  "x -> ",
  "(a, b) -> ",
  "x::T -> ",
  " do x, y\n",
  "f(",
  "f.(",
  "push!(",
  "obj.f",
  ".x",
  "@show ",
  "@",
  "Base.@kwdef ",
  "::",
  "::Int",
  "Vector{",
  "{T <: Real}",
  " where ",
  " where T",
  "<:",
  ":sym",
  ":",
  "1:n",
  "a[end]",
  "a[begin]",
  "[x for x in xs]",
  " for x in ",
  "let x = x\n",
  "catch e\n",
  "local x",
  "struct P\n",
  "mutable struct ",
  "abstract type A <: B end",
  "primitive type ",
  " end",
  " end\n",
  "begin\n",
  "if ",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ";",
  "=",
  "=>",
  "==",
  "x",
  "x = x",
  "import Base: show",
  "using ",
  " isa ",
  " ∈ ",
  "2x",
  "\n",
  "é",
];

supersetSuite("julia", RICH_PIECES, corpus("julia"), 10000);

describe("Julia refinements", () => {
  const jl = (code: string) => refined("julia", code);
  it("calls: plain, broadcast, `!` names, dotted, macros", () => {
    expect(jl("println(sum(f.(xs)))")).toEqual(["sum:function", "f:function"]);
    expect(jl("push!(v, 1); obj.run(x); @show y; Base.@kwdef")).toEqual([
      "push:function",
      "run:function",
      "show:function",
      "kwdef:function",
    ]);
    expect(jl("isa(x, Int)")).toEqual(["isa:function"]);
  });
  it("field reads; modules before a `.` stay plain", () => {
    expect(jl("p.x + Base.pi_value")).toEqual(["x:property-access", "pi_value:property-access"]);
  });
  it("definitions: names, parameters, types", () => {
    expect(jl("function area(r::Float64, n=2; scale=1)\nend")).toEqual([
      "area:function",
      "r:parameter",
      "Float64:class-name",
      "n:parameter",
      "scale:parameter",
    ]);
    expect(jl("sq(x) = x^2")).toEqual(["sq:function", "x:parameter", "x:parameter"]);
    expect(jl("function Base.show(io::IO, p)\nend")).toEqual([
      "show:function",
      "io:parameter",
      "IO:class-name",
      "p:parameter",
    ]);
    expect(jl("first(v::Vector{T}) where {T <: Real} = v[1]")).toEqual([
      "first:function",
      "v:parameter",
      "Vector:class-name",
      "T:class-name",
      "T:class-name",
      "Real:class-name",
      "v:parameter",
    ]);
  });
  it("anonymous functions and `do` blocks", () => {
    expect(jl("map(x -> 2 * x, xs)")).toEqual(["map:function", "x:parameter", "x:parameter"]);
    expect(jl("(a, b) -> a")).toEqual(["a:parameter", "b:parameter", "a:parameter"]);
    expect(jl("open(f) do io\n  read(io)\nend")).toEqual([
      "open:function",
      "io:parameter",
      "read:function",
      "io:parameter",
    ]);
  });
  it("types: annotations, parameters, definitions, fields", () => {
    expect(jl("struct Point{T} <: Shape\n  x::T\n  y\nend")).toEqual([
      "Point:class-name",
      "T:class-name",
      "Shape:class-name",
      "x:property",
      "T:class-name",
      "y:property",
    ]);
    expect(jl("abstract type Animal <: Any end\nv = Dict{String, Int}()")).toEqual([
      "Animal:class-name",
      "Any:class-name",
      "Dict:class-name",
      "String:class-name",
      "Int:class-name",
    ]);
    expect(jl("x::Base.IO")).toEqual(["IO:class-name"]);
  });
  it("keyword arguments, not pairs or named tuples", () => {
    expect(jl("plot(x; color = :red, width=2)")).toEqual([
      "plot:function",
      "color:parameter",
      "width:parameter",
    ]);
    expect(jl("Dict(a => 1)\nt = (a = 1, b = 2)")).toEqual(["Dict:function"]);
  });
  it("leaves alone: variables, symbols, ranges' ends, imports, `isa`, comparisons, strings", () => {
    expect(jl("x = y\ns = :sym\nr = a[2:end]\nc = a ? b : c")).toEqual([]);
    expect(jl("using LinearAlgebra: norm, dot\nimport Base.show")).toEqual([]);
    expect(jl('x isa Int\nif T <: Number end\n"f(x)" # g(y)')).toEqual(["Number:class-name"]);
    // a call's `(` after a space is no call
    expect(jl("f (x)")).toEqual([]);
  });
});

describe("Julia parameter uses", () => {
  const p = (code: string) => params("julia", code);
  it("in the function's code and in the closures there; defaults see the parameters", () => {
    expect(p("function f(x, y = x)\n  g = () -> x + y\n  x = 2\n  x\nend\nx")).toBe(
      "function f([x], [y] = [x])\n  g = () -> [x] + [y]\n  [x] = 2\n  [x]\nend\nx",
    );
    expect(p("f(x) = x + 1\nx")).toBe("f([x]) = [x] + 1\nx");
    expect(p("f(x) = x, x\nx")).toBe("f([x]) = [x], [x]\nx");
  });
  it("an arrow's code ends at its bracket's `,`, its end or a line break", () => {
    expect(p("map(x -> x + 1, x)\ny = x -> x\nx")).toBe(
      "map([x] -> [x] + 1, x)\ny = [x] -> [x]\nx",
    );
    expect(p("g = x -> begin\n  x\nend\nx")).toBe("g = [x] -> begin\n  [x]\nend\nx");
  });
  it("blocks: `end` closes them, not in an index", () => {
    expect(p("function f(a)\n  a[end] + a[begin]\n  if a\n    a\n  end\n  a\nend\na")).toBe(
      "function f([a])\n  [a][end] + [a][begin]\n  if [a]\n    [a]\n  end\n  [a]\nend\na",
    );
  });
  it("new variables hide a parameter: loops, `let`, comprehensions, `catch`, `local`", () => {
    expect(p("function f(x)\n  for x in 1:x\n    x\n  end\n  x\nend")).toBe(
      "function f([x])\n  for x in 1:[x]\n    x\n  end\n  [x]\nend",
    );
    expect(p("function f(x)\n  let x = x + 1\n    x\n  end\n  x\nend")).toBe(
      "function f([x])\n  let x = [x] + 1\n    x\n  end\n  [x]\nend",
    );
    expect(p("f(x) = [x for x in 1:3]")).toBe("f([x]) = [x for x in 1:3]");
    expect(p("function f(e)\n  try\n  catch e\n    e\n  end\n  e\nend")).toBe(
      "function f([e])\n  try\n  catch e\n    e\n  end\n  [e]\nend",
    );
    expect(p("function f(x)\n  begin\n    local x = 1\n    x\n  end\nend")).toBe(
      "function f([x])\n  begin\n    local x = 1\n    x\n  end\nend",
    );
  });
  it("leaves alone: fields, symbols, keyword arguments' names that are no use", () => {
    expect(p("function f(x, n)\n  g(n = x.n, :x)\nend")).toBe(
      "function f([x], [n])\n  g([n] = [x].n, :x)\nend",
    );
  });
});

describe("Julia: linear time", () => {
  richGrowth("julia", {
    "nested calls": "f(a = g(",
    "unclosed brackets": "f(",
    functions: "function f(a, b = a)\n a + b\nend\n",
    "short definitions": "f(x) = g(x) = ",
    arrows: "x -> y -> ",
    blocks: "begin if x for y in z let a = b ",
    "index ends": "a[end][begin]",
    types: "Vector{Dict{",
    fields: "a.b.c ",
  });
});
