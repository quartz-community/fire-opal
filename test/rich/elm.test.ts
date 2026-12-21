// Rich tokens for Elm (src/rich/haskell.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/elm-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, layout, patterns, records. */
const RICH_PIECES = [
  ...PIECES,
  "update msg model = ",
  "update : Msg -> Model -> Model",
  "port send : String -> Cmd msg",
  "port module Main exposing (..)",
  "module Main exposing (..)",
  "import Html exposing (div, text)",
  "type alias Model = { count : Int, name : String }",
  "type Msg = Inc | Set { v : Int }",
  "{ model | count = model.count + 1 }",
  "{ a | x : Int }",
  "{ x, y }",
  "List.map .name xs",
  "model.count",
  ".count",
  "f -x 1",
  "a - x",
  "a-x",
  "\\x -> ",
  "\\( a, b ) -> ",
  "case msg of",
  "\n        Inc ->",
  " -> ",
  "let",
  "\n    ",
  "\n        ",
  "in",
  "if c then ",
  " else ",
  " |> ",
  "( a, b ) = ",
  " as m",
  "_",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  "f",
  "x",
  "\n",
];

supersetSuite("elm", RICH_PIECES, corpus("elm"), 10000);

describe("Elm refinements", () => {
  const elm = (code: string) => refined("elm", code);
  it("functions: annotations, definitions, their parameters", () => {
    expect(elm("update : Msg -> Model -> Model\nupdate msg model =\n    model")).toEqual([
      "update:function",
      "update:function",
      "msg:parameter",
      "model:parameter",
      "model:parameter",
    ]);
    // a value's annotation; a value; a function's value
    expect(elm("n : Int\nn = 1\nk : a -> a\nk = identity")).toEqual(["k:function", "k:function"]);
    expect(elm("port send : String -> Cmd msg")).toEqual(["send:function"]);
    // patterns: records, tuples, `as`
    expect(elm("f { x, y } ( a, b ) ((Just c) as m) = 0")).toEqual([
      "f:function",
      "x:parameter",
      "y:parameter",
      "a:parameter",
      "b:parameter",
      "c:parameter",
      "m:parameter",
    ]);
  });
  it("applications, records, fields", () => {
    expect(elm("view m = div [] [ text (String.fromInt m.count) ]")).toEqual([
      "view:function",
      "m:parameter",
      "div:function",
      "text:function",
      "String.fromInt:function",
      "m:parameter",
      "count:property-access",
    ]);
    expect(elm("f = List.map .name xs")).toEqual(["List.map:function", "name:property-access"]);
    expect(elm("type alias M = { count : Int, name : String }")).toEqual([
      "count:property",
      "name:property",
    ]);
    expect(elm("f r = { r | count = 1 }")).toEqual([
      "f:function",
      "r:parameter",
      "r:parameter",
      "count:property",
    ]);
    // a record's argument, on a line that goes on with the call
    expect(elm("main =\n    Browser.element\n        { init = init }")).toEqual([
      "Browser.element:function",
      "init:property",
    ]);
    // `-x` is an argument (`a - x`, `a-x` subtract)
    expect(elm("f x = g -x 1")).toEqual(["f:function", "x:parameter", "g:function", "x:parameter"]);
  });
  it("leaves alone: lone names, pipelines' functions, types, imports, patterns", () => {
    expect(elm("y = x |> g")).toEqual([]);
    expect(elm("type alias R a = { a | x : Int }")).toEqual(["x:property"]);
    expect(elm("module Main exposing (main)\nimport Html exposing (div, text)")).toEqual([]);
    expect(elm("y =\n    case v of\n        Just w ->\n            w")).toEqual([]);
    expect(elm("y =\n    let\n        ( a, b ) =\n            p\n    in\n    a")).toEqual([]);
    expect(elm("y = a - x\nz = a-x")).toEqual([]);
  });
});

describe("Elm parameter uses", () => {
  const p = (code: string) => params("elm", code);
  it("in the function, its `let` and its lambdas", () => {
    expect(
      p("f x y =\n    let\n        g z =\n            x + z\n    in\n    g y\n\n\nh = x"),
    ).toBe(
      "f [x] [y] =\n    let\n        g [z] =\n            [x] + [z]\n    in\n    g [y]\n\n\nh = x",
    );
    expect(p("f x = List.map (\\y -> x + y) x")).toBe("f [x] = List.map (\\[y] -> [x] + [y]) [x]");
  });
  it("a binding of the same name hides it", () => {
    expect(
      p("f x =\n    case x of\n        Just x ->\n            x\n\n        _ ->\n            x"),
    ).toBe(
      "f [x] =\n    case [x] of\n        Just x ->\n            x\n\n        _ ->\n            [x]",
    );
    expect(p("f x =\n    let\n        y = x\n\n        x = 1\n    in\n    y")).toBe(
      "f [x] =\n    let\n        y = x\n\n        x = 1\n    in\n    y",
    );
  });
});

describe("Elm rich tokens: linear time", () => {
  richGrowth("elm", {
    "nested lets": "f x = let g y = ",
    "unclosed brackets": "f (",
    "nested cases": "case x of\n A -> case y of\n  B -> ",
    functions: "f x y = x + y\n",
    records: "{ r | a = { b = ",
    types: "type alias T = { a : Int, b : (Int -> ",
    "parameter uses": "\\x -> \\y -> x y ",
    "hidden uses": "f x =\n let\n  y = x x x\n  x = 1\n in\n y\n",
    "`in`s without `let`": "in in ( ",
  });
});
