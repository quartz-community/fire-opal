// Rich tokens for Haskell (src/rich/haskell.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/haskell-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, layout, patterns, records. */
const RICH_PIECES = [
  ...PIECES,
  "f x y = ",
  "f :: Int -> Int",
  "f, g :: a",
  "x `op` y = ",
  "a <+> b = ",
  "(<+>) a b = ",
  "Table l <> Table r = ",
  "f !x ~y = ",
  "xs@(x:_)",
  "(x :: Int)",
  "f (g -> x) = ",
  "if' p = ",
  " | x > 0 = ",
  " | Just y <- g x, ",
  " | otherwise = ",
  "\n  where ",
  "\n  where\n    ",
  "\n    ",
  "\n  ",
  "\n",
  "\t",
  "let ",
  " in ",
  "do ",
  "do\n  ",
  "x <- ",
  "case x of ",
  "\\case ",
  " -> ",
  "\\x -> ",
  "\\(a, b) -> ",
  "if c then ",
  " else ",
  "[x | x <- xs, ",
  "]",
  "data P = P { name :: String, age, h :: Int } deriving Show",
  "newtype N = N { unN :: Int }",
  "r { name = 1 }",
  "P { name = n }",
  "P {..}",
  "P{x}",
  "class Eq a => C a where ",
  "instance C T where ",
  "module M (f) where ",
  "import qualified Data.Map as M",
  "M.lookup x ",
  "M.foo x ",
  "foldl' f ",
  "f @Int x",
  "f do ",
  "x M.<*> y",
  "{ ",
  "}",
  "(",
  ")",
  ";",
  ",",
  "f",
  "x",
];

supersetSuite("haskell", RICH_PIECES, corpus("haskell"), 10000);

describe("Haskell refinements", () => {
  const hs = (code: string) => refined("haskell", code);
  it("functions: signatures, equations, their parameters", () => {
    expect(hs("f :: Int -> Int\nf x = x + 1")).toEqual([
      "f:function",
      "f:function",
      "x:parameter",
      "x:parameter",
    ]);
    // a signature of a value's type; several names
    expect(hs("n :: Int\nn = 1\ng, h :: a -> a")).toEqual(["g:function", "h:function"]);
    // with a function's signature, a binding is a function's
    expect(hs("k :: a -> a\nk = id")).toEqual(["k:function", "k:function"]);
    expect(hs("k = \\v -> v")).toEqual(["k:function", "v:parameter", "v:parameter"]);
    // patterns: constructors, as-patterns, strictness, tuples, lists, records
    expect(hs("go acc xs@(y:ys) !n (a, b) [c] P{q = r} = 0")).toEqual([
      "go:function",
      "acc:parameter",
      "xs:parameter",
      "y:parameter",
      "ys:parameter",
      "n:parameter",
      "a:parameter",
      "b:parameter",
      "c:parameter",
      "q:property",
      "r:parameter",
    ]);
    // operators' definitions: their operands
    expect(hs("x `op` y = x\nTable l <> Table r = l")).toEqual([
      "x:parameter",
      "y:parameter",
      "x:parameter",
      "l:parameter",
      "r:parameter",
      "l:parameter",
    ]);
    expect(hs("(<+>) a b = b")).toEqual(["a:parameter", "b:parameter", "b:parameter"]);
    // guards
    expect(hs("f x\n  | x > 0 = 1\n  | otherwise = x")).toEqual([
      "f:function",
      "x:parameter",
      "x:parameter",
      "x:parameter",
    ]);
  });
  it("applications: the first name of a row, also on the lines that go on with it", () => {
    expect(hs("main = print (f a b) >> mapM_ g xs")).toEqual(["f:function"]);
    expect(hs("y = go 1 [] where go a b = a")).toEqual([
      "go:function",
      "go:function",
      "a:parameter",
      "b:parameter",
      "a:parameter",
    ]);
    expect(hs("y = M.foo 1")).toEqual(["M.foo:function"]);
    expect(hs("y = foo\n  1")).toEqual(["foo:function"]);
    expect(hs("y = f @Int 1\nz = liftIO do\n  g 1")).toEqual([
      "f:function",
      "liftIO:function",
      "g:function",
    ]);
  });
  it("records: fields, updates, patterns", () => {
    expect(hs("data P = P { name :: String, age, h :: Int } deriving Show")).toEqual([
      "name:property",
      "age:property",
      "h:property",
    ]);
    expect(hs("q = r { name = 1 }")).toEqual(["name:property"]);
  });
  it("leaves alone: lone names, arguments, types, patterns, imports, holes", () => {
    expect(hs("y = x |> g")).toEqual([]);
    expect(hs("f :: Maybe (a -> b)\nf = undefined")).toEqual([]);
    expect(hs("f :: m a -> m b")).toEqual(["f:function"]);
    expect(hs("module M (f, g) where\nimport Data.List (sortBy, nub)")).toEqual([]);
    // a pattern's names bind: no parameters
    expect(hs("y = case v of\n  Just w -> w")).toEqual([]);
    expect(hs("(a, b) = p")).toEqual([]);
    // a call on the next line, at the block's column, is no argument
    expect(hs("main = do\n  foo\n  bar 1")).toEqual(["bar:function"]);
    // a declaration without `=` (Template Haskell's splice): nothing
    expect(hs("makeLenses ''Foo")).toEqual([]);
    // a qualified operator after a name: no application
    expect(hs("y = xs M.<*> ys")).toEqual([]);
    // `foldl'`: Prism's builtin and a `'`, its arguments no application
    expect(hs("y = foldl' f z xs")).toEqual([]);
    // a type application's type
    expect(hs("y = show @a")).toEqual([]);
    // a view pattern: the function's name, no parameters
    expect(hs("f (g -> x) = x")).toEqual(["f:function"]);
    // `_` is no parameter
    expect(hs("f _ y = y")).toEqual(["f:function", "y:parameter", "y:parameter"]);
  });
});

describe("Haskell parameter uses", () => {
  const p = (code: string) => params("haskell", code);
  it("in the equation, its guards and its `where`", () => {
    expect(p("f x y\n  | x > 0 = g y\n  where g z = x + z\nh = x")).toBe(
      "f [x] [y]\n  | [x] > 0 = g [y]\n  where g [z] = [x] + [z]\nh = x",
    );
    expect(p("f x = map (\\y -> x + y) x")).toBe("f [x] = map (\\[y] -> [x] + [y]) [x]");
  });
  it("a binding of the same name hides it: a case's, a lambda's, a `let`'s, `<-`", () => {
    expect(p("f x = case x of\n  Just x -> x\n  _ -> x")).toBe(
      "f [x] = case [x] of\n  Just x -> x\n  _ -> [x]",
    );
    expect(p("f x = (\\x -> x) x")).toBe("f [x] = (\\[x] -> [x]) [x]");
    expect(p("f x = let x = 1 in x")).toBe("f [x] = let x = 1 in x");
    expect(p("f x = do\n  print x\n  x <- g x\n  print x")).toBe(
      "f [x] = do\n  print [x]\n  x <- g [x]\n  print x",
    );
  });
  it("a `where`'s, a `let`'s and a generator's names hide it before them too", () => {
    expect(p("f x = g x\n  where x = 1")).toBe("f [x] = g x\n  where x = 1");
    expect(p("f x = let y = x\n          x = 2 in y")).toBe(
      "f [x] = let y = x\n          x = 2 in y",
    );
    expect(p("f x = [x | x <- [1, 2]]")).toBe("f [x] = [x | x <- [1, 2]]");
    // a nested function's own parameter keeps its colour
    expect(p("f x = g where\n  g x = x\n  x = 1")).toBe("f [x] = g where\n  g [x] = [x]\n  x = 1");
  });
  it("ends with its equation, a lambda with its expression", () => {
    expect(p("f x = x\ng = x")).toBe("f [x] = [x]\ng = x");
    expect(p("f = (\\x -> x, x)")).toBe("f = (\\[x] -> [x], x)");
    expect(p("f = \\x -> if x then x else x")).toBe("f = \\[x] -> if [x] then [x] else [x]");
    // a layout block's line further left ends it
    expect(p("f = do\n  let g y = y\n  y")).toBe("f = do\n  let g [y] = [y]\n  y");
  });
});

describe("Haskell rich tokens: linear time", () => {
  richGrowth("haskell", {
    "nested lets": "f x = let g y = ",
    "unclosed brackets": "f (",
    "nested cases": "case x of A -> case y of B -> ",
    functions: "f x y = x + y\n",
    "layout blocks": "f = do\n  let g = case x of\n        A -> ",
    "lines further left": "f = do\n    x\n  where\n",
    records: "r { a = P { b = ",
    types: "data T = T { a :: Int, b :: (Int -> ",
    "parameter uses": "\\x -> \\y -> x y ",
    "hidden uses": "f x = x x x where x = 1\n",
    comprehensions: "[x | x <- [x | x <- ",
    "`in`s without `let`": "in in ( ",
    guards: "f x | Just y <- g x, x > y = ",
  });
});
