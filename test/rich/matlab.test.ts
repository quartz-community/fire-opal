// Rich tokens for MATLAB (src/rich/matlab.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/matlab-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: functions, blocks, fields, commands. */
const RICH_PIECES = [
  ...PIECES,
  "function ",
  "function [a, b] = f(x, y)",
  "function f(x)\n",
  "@(t) ",
  "@numel",
  "@",
  "end",
  "\nend\n",
  "if x\n",
  "for k = 1:n\n",
  "classdef Foo < handle\n",
  "properties\n",
  "properties (Access = private)\n",
  "methods\n",
  "arguments\n",
  "hold on\n",
  "disp hello",
  "s.field",
  ".",
  "...",
  " ... comment\n",
  '"x.y"',
  '"',
  "!ls\n",
  "x",
  "n",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ";",
  "=",
  "\n",
  " ",
  "é",
];

supersetSuite("matlab", RICH_PIECES, corpus("matlab"), 10000);

describe("MATLAB refinements", () => {
  const r = (code: string) => refined("matlab", code);
  it("fields, function handles, commands", () => {
    expect(r("y = s.field + obj.Value(2);")).toEqual(["field:property-access"]);
    expect(r("b = cellfun(@numel, c);")).toEqual(["numel:function"]);
    expect(r("hold on\ndisp hello; format long g")).toEqual([
      "hold:function",
      "disp:function",
      "format:function",
    ]);
  });
  it("parameters: functions (not their outputs) and anonymous functions", () => {
    expect(r("function [a, b] = f(x, ~, y)\na = x;\nend")).toEqual([
      "x:parameter",
      "y:parameter",
      "x:parameter",
    ]);
    expect(r("g = @(t, k) t.^k;")).toEqual([
      "t:parameter",
      "k:parameter",
      "t:parameter",
      "k:parameter",
    ]);
  });
  it("classes: `classdef`'s names, properties", () => {
    expect(
      r("classdef (Sealed) Foo < handle\n  properties\n    Name\n    Value = 1\n  end\nend"),
    ).toEqual(["Foo:class-name", "handle:class-name", "Name:property", "Value:property"]);
  });
  it('leaves alone: variables, outputs, `"…"` strings, continuations\' comments, shell lines', () => {
    expect(r("x = y + 1\nx\nglobal g h\npersistent n")).toEqual([]);
    expect(r('s = "a.b c";\nt = 1 + ... u.v w\n  2;\n!ls -la')).toEqual([]);
    expect(r("[p, q] = size(m);")).toEqual([]);
  });
});

describe("MATLAB parameter uses", () => {
  const p = (code: string) => params("matlab", code);
  it("in the function up to its `end`, and in anonymous functions there", () => {
    expect(p("function r = g(n)\n  r = arrayfun(@(k) k + n, 1:n);\n  r(end) = n;\nend\nn")).toBe(
      "function r = g([n])\n  r = arrayfun(@([k]) [k] + [n], 1:[n]);\n  r(end) = [n];\nend\nn",
    );
  });
  it("functions without `end` end at the next `function`", () => {
    expect(p("function f(x)\ndisp(x)\nfunction h(y)\ndisp(x + y)\n")).toBe(
      "function f([x])\ndisp([x])\nfunction h([y])\ndisp(x + [y])\n",
    );
  });
  it("nested functions see their parent's parameters where every function has its `end`", () => {
    expect(p("function f(x)\n  function h(y)\n    x + y\n  end\n  x\nend\nx")).toBe(
      "function f([x])\n  function h([y])\n    [x] + [y]\n  end\n  [x]\nend\nx",
    );
  });
  it("an anonymous function's code ends at its bracket's `,` or end, or its line's end", () => {
    expect(p("a = f(@(x) x, x);\nb = @(y) y\ny")).toBe("a = f(@([x]) [x], x);\nb = @([y]) [y]\ny");
  });
});

describe("MATLAB: linear time", () => {
  richGrowth("matlab", {
    "nested calls": "f(g(",
    "unclosed brackets": "f(",
    functions: "function y = f(a, b)\n  y = a + b;\nend\n",
    "functions without end": "function f(a)\na\n",
    blocks: "if x\nfor k = 1:n\n",
    lambdas: "@(x) @(y) x + y",
    fields: "a.b.c.d",
    continuations: "x ... y\n",
  });
});
