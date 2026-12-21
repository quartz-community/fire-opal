// Rich tokens for F# (src/rich/fsharp.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/fsharp-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: headers, members, types, records, lines. */
const RICH_PIECES = [
  ...PIECES,
  "let f x ",
  "let rec f ",
  "let inline f<'T> ",
  "let (|A|B|) x ",
  "let f(x) ",
  "let x, y = ",
  "let! x = ",
  "and g y = ",
  "member this.M(x) = ",
  "member _.P = ",
  "static member Create x = ",
  "abstract member N : int -> int",
  "member val X = 0 with get, set",
  "override this.ToString() = ",
  "new(x) = ",
  "fun x -> ",
  "fun (x: int) -> ",
  "function ",
  "match x with ",
  " with ",
  " | ",
  "| Some y -> ",
  " -> ",
  " when ",
  " in ",
  "for i in xs do ",
  "type T(x: int) =",
  "type U = | A of a: int | B",
  "type R = { X: int; Y: string list }",
  "{ X = 1; Y = 2 }",
  "{ r with X = 1 }",
  "{| X = 1 |}",
  "[| 1; 2 |]",
  "seq { ",
  "async { ",
  "module M = ",
  "open System.IO",
  "p.X",
  "List.map f xs",
  'printfn "%d" x',
  "f -1",
  ":? T",
  " :> T",
  "(x: int)",
  ": int list",
  "Map<string, int>",
  "'T",
  "x'",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ";",
  ",",
  ":",
  "=",
  "x",
  "X",
  "\n",
  "\n    ",
  "\n        ",
];

supersetSuite("fsharp", RICH_PIECES, corpus("fsharp"), 10000);

describe("F# refinements", () => {
  const fs = (code: string) => refined("fsharp", code);
  it("functions and their parameters: let, let rec, fun, members, primary constructors", () => {
    expect(fs("let rec f x (y: int) (a, b) = 0")).toEqual([
      "f:function",
      "x:parameter",
      "y:parameter",
      "a:parameter",
      "b:parameter",
    ]);
    expect(fs("let g = fun x -> 0")).toEqual(["g:function", "x:parameter"]);
    expect(fs("type C(n: int) =\n    member this.M(x) = 0\n    member _.P = 1")).toEqual([
      "n:parameter",
      "this:parameter",
      "x:parameter",
      "P:property",
    ]);
    expect(
      fs("type C() =\n    static member Make x = 0\n    member val Count = 0 with get, set"),
    ).toEqual(["Make:function", "x:parameter", "Count:property"]);
  });
  it("modules, types, union cases, records", () => {
    expect(fs("module A.B\nopen System.IO")).toEqual([
      "A:class-name",
      "B:class-name",
      "System:class-name",
      "IO:class-name",
    ]);
    expect(fs("type Shape =\n    | Circle of radius: float\n    | Square of float list")).toEqual([
      "Circle:class-name",
      "radius:property",
      "Square:class-name",
      "list:class-name",
    ]);
    expect(fs("type R = { X: int; Y: string list }")).toEqual([
      "X:property",
      "Y:property",
      "list:class-name",
    ]);
    expect(fs("let r = { X = 1; Y = p.Y }\nlet s = { r with X = 2 }")).toEqual([
      "X:property",
      "Y:property",
      "Y:property-access",
      "X:property",
    ]);
    expect(fs("let f (x: int) : int list = [x]")).toEqual([
      "f:function",
      "x:parameter",
      "int:class-name",
      "list:class-name",
      "x:parameter",
    ]);
  });
  it("applications: the first name of a row on a line", () => {
    expect(fs('printfn "%d" (f x y)\nList.iter g xs\nabs -1')).toEqual([
      "printfn:function",
      "f:function",
      "iter:function",
      "abs:function",
    ]);
  });
  it("leaves alone: lone names, arguments, patterns, qualified values, computation expressions", () => {
    expect(fs("let x = y\nx |> g")).toEqual([]);
    expect(fs("let v = Math.PI\nlet w = a - b")).toEqual([]);
    expect(fs("match v with\n| Some y -> y\n| None -> 0")).toEqual([]);
    expect(fs("let c = seq { yield 1 }")).toEqual([]);
    expect(fs('let s = "f x" // g y')).toEqual([]);
  });
});

describe("F# parameter uses", () => {
  const p = (code: string) => params("fsharp", code);
  it("in the function's lines (offside), closures and members", () => {
    expect(p("let f x =\n    let g y = x + y\n    g x\nlet h = x")).toBe(
      "let f [x] =\n    let g [y] = [x] + [y]\n    g [x]\nlet h = x",
    );
    expect(p("type C(n) =\n    member this.M(v) = v + n + this.X\nlet k = n, v, this")).toBe(
      "type C([n]) =\n    member [this].M([v]) = [v] + [n] + [this].X\nlet k = n, v, this",
    );
    expect(p("let f x = List.map (fun y -> x + y) [x]\nlet z = y")).toBe(
      "let f [x] = List.map (fun [y] -> [x] + [y]) [[x]]\nlet z = y",
    );
  });
  it("a name a pattern or a `let` binds makes it plain from there", () => {
    expect(p("let f x a =\n    match a with\n    | Some x -> x\n    | None -> a")).toBe(
      "let f [x] [a] =\n    match [a] with\n    | Some x -> x\n    | None -> [a]",
    );
    expect(p("let f x =\n    let x = 1\n    x")).toBe("let f [x] =\n    let x = 1\n    x");
    expect(p("let f x = x in x")).toBe("let f [x] = [x] in x");
  });
});

describe("F# rich tokens: linear time", () => {
  richGrowth("fsharp", {
    "nested lets": "let f x =\n    ",
    "unclosed brackets": "f (",
    headers: "let f x y = x + y\n",
    members: "type T(x) =\n    member this.M(y) = x + y\n",
    records: "{ X = { Y = ",
    types: "let f (x: Map<int, ",
    "parameter uses": "fun x -> fun y -> x y ",
    "lines in brackets": "(fun x ->\n  ",
  });
});
