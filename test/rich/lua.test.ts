// Rich tokens for Lua (src/rich/lua.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/lua-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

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
  "\n",
  "é",
];

supersetSuite("lua", RICH_PIECES, corpus("lua"), 10000);

describe("Lua refinements", () => {
  const lua = (code: string) => refined("lua", code);
  it("parameters: functions, local functions, anonymous functions, methods", () => {
    expect(lua("local function f(a, b, ...) end")).toEqual(["a:parameter", "b:parameter"]);
    expect(lua("function M.util.g(x) end")).toEqual(["util:property-access", "x:parameter"]);
    expect(lua("function obj:m(x, y) return self end")).toEqual(["x:parameter", "y:parameter"]);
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

describe("Lua rich tokens: linear time", () => {
  richGrowth("lua", {
    "nested tables": "{ k = { ",
    "unclosed brackets": "f(",
    parameters: "function f(a, b) end\n",
    fields: "a.b.c:d ",
    headers: "function a.b:c",
  });
});
