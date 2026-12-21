// Rich tokens for PureScript (src/rich/haskell.ts, Haskell's refiner with PureScript's records and
// rows): the refinements, the cases they must leave alone, that they only add to Obsidian's
// tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/purescript-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, layout, records, rows. */
const RICH_PIECES = [
  ...PIECES,
  "f x y = ",
  "f :: forall a. Show a => a -> String",
  "f ∷ ∀ a. a → a",
  "foreign import log :: String -> Effect Unit",
  "foreign import data T :: Type",
  "type R = { name :: String, age :: Int }",
  "type Row = ( name :: String | r )",
  "data P (a :: Type) = P a",
  "instance showT :: Show T where",
  "else instance ",
  "{ name: 1, age: 2 }",
  "r { name = 1 }",
  "r { a { b = 1 } }",
  "_.name",
  "r.name",
  "\\{ b } -> ",
  "{ a: z }",
  "\n  where ",
  "\n  ",
  "do\n  ",
  "ado\n  ",
  "x <- ",
  "let ",
  " in ",
  "case x of ",
  " -> ",
  " | ",
  " = ",
  "(",
  ")",
  "{",
  "}",
  ",",
  "f",
  "x",
  "\n",
];

supersetSuite("purescript", RICH_PIECES, corpus("purescript"), 10000);

describe("PureScript refinements", () => {
  const ps = (code: string) => refined("purescript", code);
  it("functions, records and rows", () => {
    expect(ps("f :: forall a. Show a => a -> String\nf x = show x")).toEqual([
      "f:function",
      "f:function",
      "x:parameter",
      "x:parameter",
    ]);
    expect(ps("f ∷ ∀ a. a → a")).toEqual(["f:function"]);
    expect(ps("foreign import log :: String -> Effect Unit")).toEqual(["log:function"]);
    expect(ps("type R = { name :: String, age :: Int }")).toEqual([
      "name:property",
      "age:property",
    ]);
    expect(ps("type E r = ( name :: String | r )")).toEqual(["name:property"]);
    expect(ps('r = { name: "a", age: 1 }')).toEqual(["name:property", "age:property"]);
    expect(ps("q = r { a { b = 1 } }")).toEqual(["a:property", "b:property"]);
    expect(ps("g p = p.name <> _.name p")).toEqual([
      "g:function",
      "p:parameter",
      "p:parameter",
      "name:property-access",
      "name:property-access",
      "p:parameter",
    ]);
    expect(ps("k { a: z } = \\{ b } -> z + b")).toEqual([
      "k:function",
      "a:property",
      "z:parameter",
      "b:parameter",
      "z:parameter",
      "b:parameter",
    ]);
    // `f { a: 1 }` applies `f`; `r { a = 1 }` updates `r`
    expect(ps("y = f { a: 1 }\nz = r { a = 1 }")).toEqual([
      "f:function",
      "a:property",
      "a:property",
    ]);
  });
  it("leaves alone: kinds' annotations, type variables, instance names", () => {
    expect(ps("data P (a :: Type) = P a")).toEqual([]);
    expect(ps("f :: forall (a :: Type). a -> a")).toEqual(["f:function"]);
    expect(ps('instance showT :: Show T where\n  show _ = "T"')).toEqual([]);
    expect(ps("else instance c :: (C m r, D r) => E m where")).toEqual([]);
  });
});

describe("PureScript parameter uses", () => {
  const p = (code: string) => params("purescript", code);
  it("as in Haskell", () => {
    expect(p("f x = do\n  y <- g x\n  pure { a: x, b: y }\nh = x")).toBe(
      "f [x] = do\n  y <- g [x]\n  pure { a: [x], b: y }\nh = x",
    );
  });
});

describe("PureScript rich tokens: linear time", () => {
  richGrowth("purescript", {
    "nested lets": "f x = let g y = ",
    "unclosed brackets": "f (",
    records: "{ a: { b: ",
    rows: "type T = ( a :: Int, b :: ( c :: ",
    "parameter uses": "\\x -> \\y -> x y ",
  });
});
