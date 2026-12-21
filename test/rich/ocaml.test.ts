// Rich tokens for OCaml (src/rich/ml.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/ocaml-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: headers, patterns, types, records. */
const RICH_PIECES = [
  ...PIECES,
  "let f x ",
  "let rec f ",
  "let ( + ) a b ",
  "let* x = ",
  "let%ext x = ",
  "let open M in ",
  "let module M = ",
  "let x, y = ",
  "let _ = ",
  "and g y = ",
  " = ",
  " in ",
  " in\n",
  "fun x -> ",
  "fun (x : int) : int -> ",
  "function ",
  "match x with ",
  "try ",
  " with ",
  " | ",
  " -> ",
  " when ",
  "if x then ",
  " else ",
  "for i = 0 to n do ",
  " done",
  "begin ",
  "struct ",
  "sig ",
  "object (self) ",
  " end",
  "~x",
  "~x:",
  "?x",
  "?(x = 1)",
  "(x : int)",
  "(x :> t)",
  " : ",
  ": int -> int",
  "type t = ",
  "type 'a t = { a : int; mutable b : 'a list }",
  " of int * string",
  "val f : ",
  'external f : int -> int = "f"',
  "exception E of int",
  "method m x = ",
  "method! m ",
  "class c x = ",
  "new c ",
  "inherit c ",
  "val mutable v = ",
  "{ x = 1; y }",
  "{ r with M.x = 1 }",
  "r.x",
  "M.f x",
  "o#m ",
  "!r ",
  "[@@deriving show]",
  "[@inline]",
  "[%ext x]",
  "(type a)",
  "( let* )",
  "x'",
  "f x y",
  ";",
  ";;",
  ",",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  "x",
  "X",
  "\n",
];

supersetSuite("ocaml", RICH_PIECES, corpus("ocaml"), 10000);

describe("OCaml refinements", () => {
  const ml = (code: string) => refined("ocaml", code);
  it("functions and their parameters: let, let rec, and, fun, labels, optional arguments", () => {
    expect(ml("let rec f x (y : int) ~l ?(o = 1) () = 0")).toEqual([
      "f:function",
      "x:parameter",
      "y:parameter",
      "int:class-name",
      "o:parameter",
    ]);
    expect(ml("let f = fun a (b, c) -> 0 and g = function _ -> 1")).toEqual([
      "f:function",
      "a:parameter",
      "b:parameter",
      "c:parameter",
      "g:function",
    ]);
    expect(ml("let h ~x:y ?z:(w = 1) _ = 0")).toEqual(["h:function", "y:parameter", "w:parameter"]);
    // an operator's definition: its parameters
    expect(ml("let ( |> ) x f = 0")).toEqual(["x:parameter", "f:parameter"]);
  });
  it("modules, constructors and types", () => {
    expect(ml("type 'a t = Leaf | Node of 'a t * int list")).toEqual([
      "t:class-name",
      "Leaf:class-name",
      "Node:class-name",
      "t:class-name",
      "int:class-name",
      "list:class-name",
    ]);
    expect(ml("val f : ?x:int -> M.t -> unit")).toEqual([
      "f:function",
      "int:class-name",
      "M:class-name",
      "t:class-name",
      "unit:class-name",
    ]);
    expect(ml('val n : int\nexternal g : int = "g"')).toEqual(["int:class-name", "int:class-name"]);
    expect(ml("let k (type a) (x : a) : a = (x :> a)")).toEqual([
      "k:function",
      "a:class-name",
      "x:parameter",
      "a:class-name",
      "a:class-name",
      "x:parameter",
      "a:class-name",
    ]);
    expect(ml("module M : S = struct end")).toEqual(["M:class-name", "S:class-name"]);
  });
  it("records: fields, field reads", () => {
    expect(ml("type r = { a : int; mutable b : string }")).toEqual([
      "r:class-name",
      "a:property",
      "int:class-name",
      "b:property",
      "string:class-name",
    ]);
    expect(ml("let v = { a = 1; M.b = r.c.d }")).toEqual([
      "a:property",
      "M:class-name",
      "b:property",
      "c:property-access",
      "d:property-access",
    ]);
    expect(ml("let w = { r with a = 1 }")).toEqual(["a:property"]);
  });
  it("applications: the first name of a row on a line; methods; classes", () => {
    expect(ml("let () = print_endline (f a b); List.iter g l")).toEqual([
      "print_endline:function",
      "f:function",
      "List:class-name",
      "iter:function",
    ]);
    expect(ml("let () = o#m 1; ignore (new c 2)")).toEqual([
      "m:function",
      "ignore:function",
      "c:class-name",
    ]);
    expect(ml("class c x = object method m y = y end")).toEqual([
      "c:class-name",
      "x:parameter",
      "m:function",
      "y:parameter",
      "y:parameter",
    ]);
  });
  it("leaves alone: lone names, arguments, labelled arguments, patterns, attributes", () => {
    expect(ml("let x = y in x |> g")).toEqual([]);
    // `g` is an argument; `h` after a label's `:` too; `!r` is an argument
    expect(ml("let () = f g x ~l:h y !r z")).toEqual(["f:function"]);
    expect(ml("let () = match v with x -> x | y when y -> y")).toEqual([]);
    expect(ml("type t = int [@@deriving show, eq]\nlet[@inline] f = g")).toEqual([
      "t:class-name",
      "int:class-name",
    ]);
    // a call on the next line is no argument
    expect(ml("let () = f\nlet y = z")).toEqual([]);
    // a punned field is a field and a variable at once
    expect(ml("let { a; b } = r")).toEqual([]);
    expect(ml('let s = "f x" (* g y *)')).toEqual([]);
  });
});

describe("OCaml parameter uses", () => {
  const p = (code: string) => params("ocaml", code);
  it("in the function's code and the functions there", () => {
    expect(p("let f x y =\n  let g z = x + z in\n  g y\nlet h = x")).toBe(
      "let f [x] [y] =\n  let g [z] = [x] + [z] in\n  g [y]\nlet h = x",
    );
    expect(p("let f x = List.map (fun y -> x + y) x")).toBe(
      "let f [x] = List.map (fun [y] -> [x] + [y]) [x]",
    );
  });
  it("a `let … in` hides a parameter after its `in`; the value still sees it", () => {
    expect(p("let f x =\n  let x = x + 1 in\n  x")).toBe("let f [x] =\n  let x = [x] + 1 in\n  x");
    expect(p("let f x = let rec x y = y in x")).toBe("let f [x] = let rec x [y] = [y] in x");
    expect(p("let f a b = let a, c = g a in a + b")).toBe(
      "let f [a] [b] = let a, c = g [a] in a + [b]",
    );
  });
  it("match cases, `function`, `for`, `fun` hide it in their own code", () => {
    expect(p("let f x =\n  match x with\n  | Some x -> x\n  | None -> x")).toBe(
      "let f [x] =\n  match [x] with\n  | Some x -> x\n  | None -> [x]",
    );
    expect(p("let f x = function x -> x")).toBe("let f [x] = function x -> x");
    expect(p("let f x = for x = 0 to 3 do g x done; x")).toBe(
      "let f [x] = for x = 0 to 3 do g x done; [x]",
    );
    expect(p("let f x = (fun x -> x) x")).toBe("let f [x] = (fun [x] -> [x]) [x]");
    expect(p("let f x = if x then let x = 1 in x else x")).toBe(
      "let f [x] = if [x] then let x = 1 in x else [x]",
    );
  });
  it("ends with its function: the next item, `and`, a bracket, `end`", () => {
    expect(p("let f x = x and g y = x + y")).toBe("let f [x] = [x] and g [y] = x + [y]");
    expect(p("module M = struct let f x = x end\nlet y = x")).toBe(
      "module M = struct let f [x] = [x] end\nlet y = x",
    );
    expect(p("let f = (fun x -> x), x")).toBe("let f = (fun [x] -> [x]), x");
    expect(p("let f x = x\n;;\nx")).toBe("let f [x] = [x]\n;;\nx");
  });
});

describe("OCaml rich tokens: linear time", () => {
  richGrowth("ocaml", {
    "nested lets": "let f x = let g y = ",
    "unclosed brackets": "f (",
    "nested matches": "match x with A -> match y with B -> ",
    functions: "let f x y = x + y\n",
    records: "{ a = { b = ",
    types: "type t = { a : int; b : (int -> ",
    "parameter uses": "fun x -> fun y -> x y ",
    blocks: "begin struct do (",
    "searches past constructs": "if x then fun y -> | in and else ",
    "keywords' ends out of place": "do end ( begin done ",
    "lets in a value": "let x = let y = 1 in ",
  });
});
