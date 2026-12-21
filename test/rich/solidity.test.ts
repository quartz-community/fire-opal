// Rich tokens for Solidity (src/rich/solidity.ts, src/rich/clike.ts): the refinements, the cases
// they must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/solidity-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, types, modifiers, struct literals. */
const RICH_PIECES = [
  ...PIECES,
  "contract C is A(1), B {",
  "struct S { uint a; IERC20 b; }",
  "enum E { a, b }",
  "IERC20 public immutable token;",
  "mapping(address owner => mapping(uint => Info)) private m;",
  "using L for T global;",
  "function f(",
  "uint256 a, ",
  "IERC20 t",
  "T[] calldata xs",
  "L.T memory y",
  ") public view onlyOwner(a) returns (uint r) {",
  ") external override(A, B) ",
  "event E(address indexed from, uint v);",
  "error Bad(uint x);",
  "modifier m() { _; }",
  "constructor(uint a) B(a) {",
  "S({a: 1, b: t})",
  'x.call{value: v}("")',
  "try f() returns (uint v) {",
  "catch Error(string memory reason) {",
  "catch (bytes memory r) {",
  "(T memory a, uint b) = ",
  "type(I).interfaceId",
  "msg.sender",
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
  "=>",
  ".",
  "} ",
];

supersetSuite("solidity", RICH_PIECES, corpus("solidity"), 10000);

describe("Solidity refinements", () => {
  const sol = (code: string) => refined("solidity", code);
  it("types Prism leaves plain: parameters, state variables, supertypes, mappings", () => {
    expect(sol("contract C is A(1), B { IERC20 public immutable token; Info[] items; }")).toEqual([
      "B:class-name",
      "IERC20:class-name",
      "token:property",
      "Info:class-name",
      "items:property",
    ]);
    expect(
      sol("contract C { mapping(address owner => mapping(uint => Info)) private m; }"),
    ).toEqual(["Info:class-name", "m:property"]);
    expect(sol("contract C { using L for T global; }")).toEqual(["T:class-name"]);
  });
  it("parameters: named, unnamed, returns, events, errors, catch", () => {
    expect(
      sol("function f(uint a, IERC20 t, T[] calldata xs) returns (Info memory r, R) {}"),
    ).toEqual([
      "a:parameter",
      "IERC20:class-name",
      "t:parameter",
      "T:class-name",
      "xs:parameter",
      "Info:class-name",
      "r:parameter",
      "R:class-name",
    ]);
    expect(sol("event E(address indexed owner, uint v); error Bad(uint x);")).toEqual([
      "owner:parameter",
      "v:parameter",
      "x:parameter",
    ]);
    expect(
      sol("try f() returns (uint v) {} catch Error(string memory e) {} catch (bytes memory d) {}"),
    ).toEqual(["v:parameter", "e:parameter", "d:parameter"]);
  });
  it("modifiers' invocations, struct literals, call options, members", () => {
    expect(sol("function f() public onlyOwner nonReentrant {}")).toEqual([
      "onlyOwner:function",
      "nonReentrant:function",
    ]);
    expect(sol('S memory s = S({a: 1, b: t}); x.call{value: v}(""); msg.sender;')).toEqual([
      "S:class-name",
      "a:property",
      "b:property",
      "call:property-access",
      "value:property",
      "sender:property-access",
    ]);
    expect(sol("enum E { a, b }")).toEqual(["a:property", "b:property"]);
  });
  it("leaves alone: locals, tuples of values, keywords Prism leaves plain", () => {
    expect(sol("uint x = 1; (a, b) = f(); try g() {} unchecked { i++; }")).toEqual([]);
    expect(sol("function f() public virtual override {}")).toEqual([]);
  });
});

describe("Solidity parameter uses", () => {
  const p = (code: string) => params("solidity", code);
  it("in the body, modifiers' arguments and named returns", () => {
    expect(p("function f(uint a) public onlyOwner(a) returns (uint r) { r = a + 1; } a;")).toBe(
      "function f(uint [a]) public onlyOwner([a]) returns (uint [r]) { [r] = [a] + 1; } a;",
    );
    expect(p("constructor(address o) Ownable(o) { owner = o; }")).toBe(
      "constructor(address [o]) Ownable([o]) { owner = [o]; }",
    );
    // (a local of the name hides it)
    expect(p("function f(uint a) { uint a = 1; g(a); S memory a; }")).toBe(
      "function f(uint [a]) { uint a = 1; g(a); S memory a; }",
    );
    // (an event's parameters bind nothing)
    expect(p("event E(uint a); function g() { a; }")).toBe(
      "event E(uint [a]); function g() { a; }",
    );
  });
});

describe("Solidity rich tokens: linear time", () => {
  richGrowth("solidity", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "function f(uint a, ",
    "contract bodies": "contract C { uint x; function f(uint a) { a.b(); } ",
    mappings: "mapping(address => ",
    arrays: "T[][",
    "struct literals": "S({a: ",
    "parameter uses": "function f(uint a) { a + a; ",
  });
});
