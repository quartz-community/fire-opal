// Rich tokens for Nix (src/rich/nix.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/nix-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: sets, lets, lambdas, selects, calls. */
const RICH_PIECES = [
  ...PIECES,
  "{ a = ",
  "{ a, b ? ",
  "}: ",
  "}@args: ",
  "args@{ ",
  "x: ",
  "rec { ",
  "let ",
  " in ",
  "inherit ",
  "inherit (x) ",
  "with x; ",
  "assert x; ",
  "if ",
  " then ",
  " else ",
  "a.b.c",
  ".d",
  "x ? a.b",
  "f x ",
  "foo-bar",
  "x-1",
  "in-tree",
  "x'",
  "...",
  '"${x}"',
  "''${x}''",
  "${x}",
  "x",
  "x = ",
  "x;",
  "\n",
  "é",
];

supersetSuite("nix", RICH_PIECES, corpus("nix"), 10000);

describe("Nix refinements", () => {
  const nix = (code: string) => refined("nix", code);
  it("attribute sets: keys, attribute paths, `rec` sets", () => {
    expect(nix('{ a = 1; b.c = "x"; }')).toEqual(["a:property", "b:property", "c:property"]);
    expect(nix("rec { a = 1; b = a; }")).toEqual(["a:property", "b:property"]);
    expect(nix('{ "a".b = 1; ${k}.c = 2; }')).toEqual(["b:property", "c:property"]);
    expect(nix("{ foo-bar = 1; }")).toEqual(["foo:property", "bar:property"]);
  });
  it("selects: attributes after `.`", () => {
    expect(nix("pkgs.lib.mkIf")).toEqual(["lib:property-access", "mkIf:property-access"]);
    expect(nix("builtins.concatMap x.${y}.z")).toEqual([
      "concatMap:property-access",
      "z:property-access",
    ]);
    expect(nix("pkgs.foo-bar")).toEqual(["foo:property-access", "bar:property-access"]);
  });
  it("calls: a name applied to an argument", () => {
    expect(nix("mkDerivation { }")).toEqual(["mkDerivation:function"]);
    expect(nix('f x "s" ./p.nix')).toEqual(["f:function"]);
    expect(nix("a = callPackage ./x.nix { };")).toEqual(["callPackage:function"]);
    expect(nix("y = !f (g 1);")).toEqual(["f:function", "g:function"]);
  });
  it("leaves alone: lists, `let` names, `inherit`, `x ? a`, `rec`, `with`, hyphened names", () => {
    expect(nix("[ a b c ]")).toEqual([]);
    expect(nix("let a = b; in a c")).toEqual(["a:function"]);
    expect(nix("{ inherit a b; inherit (c) d; }")).toEqual([]);
    expect(nix("x ? a")).toEqual([]);
    expect(nix("with pkgs; [ hello ]")).toEqual([]);
    // `foo-bar x`: `foo-bar` is one name (Prism splits it at `-`)
    expect(nix("foo-bar x")).toEqual([]);
    expect(nix("in-tree x")).toEqual([]);
    // comments and strings
    expect(nix('# f x\n/* a.b */ "f x"')).toEqual([]);
  });
});

describe("Nix parameter uses", () => {
  const p = (code: string) => params("nix", code);
  it("lambdas: `x:`, formals, `@` patterns, defaults", () => {
    expect(p("x: y: x + y")).toBe("[x]: [y]: [x] + [y]");
    expect(p("{ a, b ? a, ... }@args: a + b + args.c")).toBe(
      "{ [a], [b] ? [a], ... }@[args]: [a] + [b] + [args].c",
    );
    expect(p("args@{ a }: args")).toBe("[args]@{ [a] }: [args]");
    expect(p("{ a ? [ 1 ], b ? { }, c ? (1) }: a")).toBe(
      "{ [a] ? [ 1 ], [b] ? { }, [c] ? (1) }: [a]",
    );
  });
  it("a lambda's body ends at its `;`, `,`, bracket, `then`, `else`, `in`", () => {
    expect(p("{ f = x: x; g = x; }")).toBe("{ f = [x]: [x]; g = x; }");
    expect(p("{ a ? x: x, b ? x }: x")).toBe("{ [a] ? [x]: [x], [b] ? x }: x");
    expect(p("[ (x: x) x ]")).toBe("[ ([x]: [x]) x ]");
    expect(p("if c then x: x else x")).toBe("if c then [x]: [x] else x");
    expect(p("let f = x: x; in x")).toBe("let f = [x]: [x]; in x");
  });
  it("`let` and `rec` hide a parameter in all of them; a set and `with` don't", () => {
    expect(p("x: let y = x; x = 1; in x")).toBe("[x]: let y = x; x = 1; in x");
    expect(p("x: let inherit (a) x; in x")).toBe("[x]: let inherit (a) x; in x");
    expect(p("x: rec { y = x; x = 1; } // x")).toBe("[x]: rec { y = x; x = 1; } // [x]");
    expect(p("x: { y = x; x = 1; }")).toBe("[x]: { y = [x]; x = 1; }");
    // (a `with`'s names never hide a lambda's or a `let`'s)
    expect(p("pkgs: with pkgs; [ pkgs.hello ]")).toBe("[pkgs]: with [pkgs]; [ [pkgs].hello ]");
    expect(p("x: (let x = 1; in x) + x")).toBe("[x]: (let x = 1; in x) + [x]");
  });
  it("in strings' interpolations", () => {
    expect(p('name: "${name}-${toString name.v}"')).toBe(
      '[name]: "${[name]}-${toString [name].v}"',
    );
    expect(p("x: ''\n  ${x}\n''")).toBe("[x]: ''\n  ${[x]}\n''");
  });
  it("leaves alone: keys, selects, inherited names, hyphened names, after the lambda", () => {
    expect(p("x: { x = x.x; inherit x; }")).toBe("[x]: { x = [x].x; inherit x; }");
    expect(p("x: x-1 + x")).toBe("[x]: x-1 + [x]");
    expect(p("(x: x) x")).toBe("([x]: [x]) x");
  });
});

describe("Nix rich tokens: linear time", () => {
  richGrowth("nix", {
    "nested sets": "{ a = { ",
    "unclosed brackets": "f (",
    lambdas: "x: ",
    formals: "{ a ? { b ? ",
    lets: "let a = x: let b = ",
    "parameter uses": "{ a, b }: { c = a b; } // ",
    branches: "if x then y: if y then ",
    selects: "a.b.c.",
    strings: '"${x}" ',
  });
});
