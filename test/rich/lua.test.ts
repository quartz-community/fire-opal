// Rich tokens for Lua (src/rich/lua.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/lua-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: function headers, tables, fields, calls. */
const RICH_PIECES = [
  ...PIECES,
  "function f(",
  "local function g(",
  "function a.b:c(",
  "function(",
  "a, b",
  "...",
  "t.x",
  ".y",
  "t:m",
  ":n ",
  '"s"',
  "[[s]]",
  "{ k = ",
  "{",
  "}",
  "[",
  "]",
  "(",
  ")",
  ",",
  ";",
  "=",
  "==",
  "::label::",
  "local ",
  "local x = x",
  "local function x(",
  " <const> ",
  "for k, v in ",
  "for i = 1, ",
  " do ",
  " end",
  " end\n",
  "if ",
  " then ",
  " elseif ",
  " else ",
  "repeat ",
  " until ",
  "goto x",
  "self",
  "x",
  "x = ",
  "return x",
  "\n",
  "é",
];

supersetSuite("lua", RICH_PIECES, corpus("lua"), 10000);

describe("Lua refinements", () => {
  const lua = (code: string) => refined("lua", code);
  it("parameters: functions, local functions, anonymous functions, methods", () => {
    expect(lua("local function f(a, b, ...) end")).toEqual(["a:parameter", "b:parameter"]);
    expect(lua("function M.util.g(x) end")).toEqual(["util:property-access", "x:parameter"]);
    expect(lua("function obj:m(x, y) return self end")).toEqual([
      "x:parameter",
      "y:parameter",
      "self:parameter",
    ]);
    expect(lua("t.cb = function(e) end")).toEqual(["cb:property-access", "e:parameter"]);
  });
  it("field reads, method calls and calls with a string argument", () => {
    expect(lua("local v = cfg.window.width")).toEqual([
      "window:property-access",
      "width:property-access",
    ]);
    expect(lua('require "mod"\nobj:send [[x]]\nobj.log "y"')).toEqual([
      "require:function",
      "send:function",
      "log:function",
    ]);
  });
  it("table constructors: field names", () => {
    expect(lua("local t = { key = v, [k] = 1, 2; other = { inner = x } }")).toEqual([
      "key:property",
      "other:property",
      "inner:property",
    ]);
  });
  it("leaves alone: locals, loop variables, computed keys, comparisons, labels, strings", () => {
    expect(lua("local x = y\nfor k, v in pairs(t) do print(k) end")).toEqual([]);
    expect(lua("t[k] = v\nif { a == b } then end\n::top:: goto top")).toEqual([]);
    expect(lua('s = "a.b c:d"  -- t.x\n--[[ f "s" ]]')).toEqual([]);
    // a string on the next line is no argument
    expect(lua('x = y\n"s"')).toEqual([]);
  });
  it("names beyond ASCII; leaves alone names Prism split (its \\w is ASCII-only)", () => {
    expect(lua("t.éx = 1")).toEqual(["éx:property-access"]);
    expect(lua("t.éif = 1")).toEqual([]);
  });
});

describe("Lua parameter uses", () => {
  const p = (code: string) => params("lua", code);
  it("in the function's code and in the functions there; `self` in a method", () => {
    expect(p("function f(a, b)\n  a = a + b\n  return function() return a end\nend\na")).toBe(
      "function f([a], [b])\n  [a] = [a] + [b]\n  return function() return [a] end\nend\na",
    );
    expect(p("function M:m(x)\n  self.x = x\n  return self:g(x.y)\nend\nself")).toBe(
      "function M:m([x])\n  [self].x = [x]\n  return [self]:g([x].y)\nend\nself",
    );
    expect(p("local t = { f = function(v) return { v = v, [v] = 1 } end, v }")).toBe(
      "local t = { f = function([v]) return { v = [v], [[v]] = 1 } end, v }",
    );
  });
  it("a `local` hides a parameter after its statement; its right side is still the parameter", () => {
    expect(p("function f(x, y)\n  local x = x or 1\n  return x, y\nend")).toBe(
      "function f([x], [y])\n  local x = [x] or 1\n  return x, [y]\nend",
    );
    expect(p("function f(x)\n  local x\n  print(x)\nend")).toBe(
      "function f([x])\n  local x\n  print(x)\nend",
    );
    expect(p("function f(x)\n  local y = x; local x = 2 print(x)\nend")).toBe(
      "function f([x])\n  local y = [x]; local x = 2 print(x)\nend",
    );
    // (a statement after it on its line: a name after the expression's end)
    expect(p("function f(x)\n  local x = 1 y = x\nend")).toBe(
      "function f([x])\n  local x = 1 y = x\nend",
    );
    expect(p("function f(a, b)\n  local a, b = g(a,\n b)\n  return a\nend")).toBe(
      "function f([a], [b])\n  local a, b = g([a],\n [b])\n  return a\nend",
    );
    expect(p("function f(x)\n  local x <const> = x\n  return x\nend")).toBe(
      "function f([x])\n  local x <const> = [x]\n  return x\nend",
    );
    // a plain assignment assigns the parameter
    expect(p("function f(x)\n  x = 1\n  return x\nend")).toBe(
      "function f([x])\n  [x] = 1\n  return [x]\nend",
    );
  });
  it("blocks: a local ends with its block, branches and loops", () => {
    expect(p("function f(x)\n  do local x = 1 end\n  return x\nend")).toBe(
      "function f([x])\n  do local x = 1 end\n  return [x]\nend",
    );
    expect(
      p("function f(x)\n  if x then local x = 1 elseif x then return x else return x end\nend"),
    ).toBe(
      "function f([x])\n  if [x] then local x = 1 elseif [x] then return [x] else return [x] end\nend",
    );
    expect(
      p(
        "function f(t, k)\n  for k, v in pairs(t) do print(k) end\n  for t = 1, #t do end\n  return k\nend",
      ),
    ).toBe(
      "function f([t], [k])\n  for k, v in pairs([t]) do print(k) end\n  for t = 1, #[t] do end\n  return [k]\nend",
    );
    // a `repeat`'s locals are visible in its `until`
    expect(p("function f(x)\n  repeat local x = g() until x\nend")).toBe(
      "function f([x])\n  repeat local x = g() until x\nend",
    );
    expect(p("function f(x)\n  while x do local x = 1 end\n  return x\nend")).toBe(
      "function f([x])\n  while [x] do local x = 1 end\n  return [x]\nend",
    );
  });
  it("leaves alone: local functions, nested parameters, fields, labels, after the function", () => {
    expect(p("function f(g, h)\n  local function g() return g end\n  return g, h\nend\nh")).toBe(
      "function f([g], [h])\n  local function g() return g end\n  return g, [h]\nend\nh",
    );
    expect(p("function f(x)\n  return function(x) return x end, x\nend")).toBe(
      "function f([x])\n  return function([x]) return [x] end, [x]\nend",
    );
    expect(p("function f(x)\n  goto x\n  ::x::\n  return t.x, t:x()\nend")).toBe(
      "function f([x])\n  goto x\n  ::x::\n  return t.x, t:x()\nend",
    );
    expect(p("function f(x) end\nreturn x")).toBe("function f([x]) end\nreturn x");
    // a function's header is on one line
    expect(p("-- a function\nf(x)\nreturn x")).toBe("-- a function\nf(x)\nreturn x");
  });
});

describe("Lua rich tokens: linear time", () => {
  richGrowth("lua", {
    "nested tables": "{ k = { ",
    "unclosed brackets": "f(",
    parameters: "function f(a, b) end\n",
    fields: "a.b.c:d ",
    headers: "function a.b:c",
    "parameter uses": "function f(a, b) local a = a + b\n",
    blocks: "do if x then repeat local x = x ",
    "unclosed functions": "function(x) x ",
  });
});
