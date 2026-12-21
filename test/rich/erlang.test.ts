// Rich tokens for Erlang (src/rich/erlang.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/erlang-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: records, fields, references. */
const RICH_PIECES = [
  ...PIECES,
  "-record(r, {",
  "#r{",
  "#r.f",
  "R#r{a = 1}",
  "#{",
  "a = ",
  "a :: t()",
  "f/2",
  "fun f/1",
  "fun m:f/1",
  "-export([",
  "ok",
  "'q a'",
  "#",
  ".",
  "/",
  "1",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  "\n",
  " ",
];

supersetSuite("erlang", RICH_PIECES, corpus("erlang"), 10000);

describe("Erlang refinements", () => {
  const r = (code: string) => refined("erlang", code);
  it("records: names, fields, field reads, definitions", () => {
    expect(r("-record(cart, {items = [] :: list(), total}).")).toEqual([
      "cart:class-name",
      "items:property",
      "total:property",
    ]);
    expect(r("C#cart{items = [I | Is]}, C#cart.total")).toEqual([
      "cart:class-name",
      "items:property",
      "cart:class-name",
      "total:property-access",
    ]);
  });
  it("functions' references: export lists, `fun f/1`, `fun m:f/1`", () => {
    expect(r("-export([add/2]).\nF = fun price/1, G = fun lists:map/2.")).toEqual([
      "add:function",
      "price:function",
      "map:function",
    ]);
  });
  it("leaves alone: other atoms, modules, maps' keys, tuples", () => {
    expect(r("{ok, X} = lists:keyfind(a, 1, L), M = #{a => 1}, M#{a := 2}, {b, c}.")).toEqual([]);
  });
});

describe("Erlang: linear time", () => {
  richGrowth("erlang", {
    records: "#r{a = #r{b = ",
    "nested tuples": "{a, ",
    references: "f/1, ",
    definitions: "-record(r, {a, ",
  });
});
