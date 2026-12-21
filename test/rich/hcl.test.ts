// Rich tokens for HCL (src/rich/hcl.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/hcl-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: accesses, calls, for expressions, objects. */
const RICH_PIECES = [
  ...PIECES,
  "var.x",
  ".y",
  "[0]",
  "[*]",
  "f(",
  "(",
  ")",
  "a::b::c(",
  "[for x in ",
  "{for k, v in ",
  " : ",
  " ? ",
  " => ",
  " if ",
  "{ a: ",
  "type = ",
  "string",
  "list(",
  '"${x}"',
  '"${x.y}"',
  "x",
  "x = ",
  "a-b",
  "x-1",
  ",",
  "\n",
  "é",
];

supersetSuite("hcl", RICH_PIECES, corpus("hcl"), 10000);

describe("HCL refinements", () => {
  const hcl = (code: string) => refined("hcl", code);
  it("attribute accesses", () => {
    expect(hcl("x = var.region")).toEqual(["region:property-access"]);
    expect(hcl("x = module.vpc.out[0].id\ny = a[*].b")).toEqual([
      "vpc:property-access",
      "out:property-access",
      "id:property-access",
      "b:property-access",
    ]);
    expect(hcl('x = "${each.value.name}"')).toEqual([
      "value:property-access",
      "name:property-access",
    ]);
  });
  it("calls, provider functions", () => {
    expect(hcl("x = merge(a, b)")).toEqual(["merge:function"]);
    expect(hcl("x = provider::aws::arn(y)")).toEqual([
      "provider:function",
      "aws:function",
      "arn:function",
    ]);
  });
  it("objects' keys with `:`; type keywords in `type = …`", () => {
    expect(hcl("x = { a: 1, b: 2 }")).toEqual(["a:property", "b:property"]);
    expect(hcl("x = {\n  a: 1\n  b: c\n}")).toEqual(["a:property", "b:property"]);
    expect(hcl("type = map(string)")).toEqual(["map:function", "string:class-name"]);
  });
  it("leaves alone: variables, unquoted labels, keywords, ternaries, strings, comments", () => {
    expect(hcl("x = a\ny = b ? c : d")).toEqual([]);
    expect(hcl("block label {\n}")).toEqual([]);
    expect(hcl("x = {\n  a ? b\n  : c\n}")).toEqual([]);
    expect(hcl("x = string\ny = {\n  a = 1 ? b : c\n}")).toEqual([]);
    expect(hcl('# a.b f(x)\nx = "a.b f(x)"')).toEqual([]);
    // (a name with `-` and a number: `x-1` is one name)
    expect(hcl("x = count.index-1")).toEqual([]);
  });
});

describe("HCL for expressions' variables", () => {
  const p = (code: string) => params("hcl", code);
  it("in the body, its `=>` value and `if` condition, its interpolations", () => {
    expect(p("x = [for s in var.l : s.id]")).toBe("x = [for [s] in var.l : [s].id]");
    expect(p("x = {for k, v in m : k => v if v.on}")).toBe(
      "x = {for [k], [v] in m : k => [v] if [v].on}",
    );
    expect(p('x = [for s in l : "${s}-a"]')).toBe('x = [for [s] in l : "${[s]}-a"]');
  });
  it("not in the collection, nor after the expression", () => {
    expect(p("x = [for s in s : s]\ny = s")).toBe("x = [for [s] in s : [s]]\ny = s");
    expect(p("x = [for s in a ? s : b : s]")).toBe("x = [for [s] in a ? s : b : [s]]");
    expect(p("x = [for s in l : [for t in s : t]]")).toBe(
      "x = [for [s] in l : [for [t] in [s] : [t]]]",
    );
  });
});

describe("HCL rich tokens: linear time", () => {
  richGrowth("hcl", {
    "nested objects": "{ a = { ",
    "unclosed brackets": "x = [",
    "for expressions": "[for x in y : ",
    accesses: "a.b.c.",
    calls: "f(g(",
    types: "type = list(",
    strings: '"${x.y}" ',
  });
});
