// Rich tokens for Elixir (src/rich/elixir.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/elixir-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: heads, clauses, matches, members. */
const RICH_PIECES = [
  ...PIECES,
  "def f(",
  "defp f(a, b \\\\ 1) do\n",
  "def f(x), do: ",
  " when ",
  "fn ",
  "fn x, acc -> ",
  " -> ",
  " = ",
  " <- ",
  "case x do\n",
  " do\n",
  "\nend\n",
  "end",
  "^",
  "::",
  "<<",
  ">>",
  "%{",
  "%__MODULE__{",
  "a.b",
  "IO.puts ",
  ".",
  "x",
  "acc",
  "_",
  "valid?",
  "#{x.y}",
  '"#{a}"',
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ";",
  "\n",
  " ",
  "é",
];

supersetSuite("elixir", RICH_PIECES, corpus("elixir"), 10000);

describe("Elixir refinements", () => {
  const r = (code: string) => refined("elixir", code);
  it("members and a module's functions without parentheses", () => {
    expect(r("total = cart.total + item.price\nIO.puts total\nMix.env")).toEqual([
      "total:property-access",
      "price:property-access",
      "puts:function",
      "env:function",
    ]);
    expect(r('"#{user.name}"')).toEqual(["name:property-access"]);
  });
  it("parameters: heads' patterns (not pins, defaults' values, binaries' types), fn clauses", () => {
    expect(r("def add(%{items: items} = cart, qty \\\\ 1), do: :ok")).toEqual([
      "items:parameter",
      "cart:parameter",
      "qty:parameter",
    ]);
    expect(r("defp parse(<<a::size(8), rest::binary>>, ^x), do: :ok")).toEqual([
      "a:parameter",
      "rest:parameter",
    ]);
    expect(r("Enum.reduce(l, 0, fn x, acc -> x + acc end)")).toEqual([
      "x:parameter",
      "acc:parameter",
      "x:parameter",
      "acc:parameter",
    ]);
  });
  it("leaves alone: variables, local calls without parentheses, `__MODULE__`, structs' names", () => {
    expect(r("x = foo bar\n%__MODULE__{a: 1}\nvalid? = true")).toEqual([]);
  });
});

describe("Elixir parameter uses", () => {
  const p = (code: string) => params("elixir", code);
  it("in the def's body, its guard, and the fns there", () => {
    expect(p("def f(x) when x > 0 do\n  Enum.map(l, fn y -> x + y end)\nend\nx")).toBe(
      "def f([x]) when [x] > 0 do\n  Enum.map(l, fn [y] -> [x] + [y] end)\nend\nx",
    );
    expect(p("def f(x), do: x * 2\nx")).toBe("def f([x]), do: [x] * 2\nx");
  });
  it("a match binds again from its statement's end; a clause's head at once", () => {
    expect(p("def f(s) do\n  s = %{s | a: 1}\n  s\nend")).toBe(
      "def f([s]) do\n  s = %{[s] | a: 1}\n  s\nend",
    );
    expect(p("def f(x, y) do\n  case y do\n    {:ok, x} -> x\n  end\n  x\nend")).toBe(
      "def f([x], [y]) do\n  case [y] do\n    {:ok, x} -> x\n  end\n  x\nend",
    );
  });
  it("each fn clause has its own parameters", () => {
    expect(p("fn\n  0, a -> a\n  n, b -> n + b + a\nend")).toBe(
      "fn\n  0, [a] -> [a]\n  [n], [b] -> [n] + [b] + a\nend",
    );
  });
});

describe("Elixir: linear time", () => {
  richGrowth("elixir", {
    "nested calls": "f(g(",
    "unclosed brackets": "f(",
    defs: "def f(a, b \\\\ 1) do\n  a + b\nend\n",
    fns: "fn x -> ",
    clauses: "x -> ",
    matches: "x = ",
    members: "a.b.c ",
  });
});
