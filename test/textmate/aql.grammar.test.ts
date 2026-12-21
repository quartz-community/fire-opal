// Opal's own AQL grammar (src/textmate/grammars-src/aql.tmLanguage.json): scopes of representative
// queries, the test text (fixtures/aql/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./hand-grammar";

const S = ".aql";
const { leaf, scopeOf } = await grammarHelpers("aql");

describe("aql grammar: scopes", () => {
  it("operations, keywords (any case), pseudo-keywords, special variables", () => {
    const code =
      "for u in users\n  FILTER u.age >= 18 AND u.name LIKE 'J%' or NOT u.x\n  COLLECT c = u.city WITH COUNT INTO n KEEP u\n  RETURN { c, n, new: NEW, old: OLD }\nLET keep = 1\nRETURN x.search\n";
    expect(leaf(code, "for")).toBe("keyword.control" + S);
    expect(leaf(code, "in")).toBe("keyword.other" + S);
    expect(leaf(code, "FILTER")).toBe("keyword.control" + S);
    expect(leaf(code, "AND")).toBe("keyword.operator.logical" + S);
    expect(leaf(code, "LIKE")).toBe("keyword.operator.logical" + S);
    expect(leaf(code, "or")).toBe("keyword.operator.logical" + S);
    expect(leaf(code, "COUNT")).toBe("keyword.other" + S);
    expect(leaf(code, "KEEP")).toBe("keyword.other" + S);
    expect(leaf(code, "NEW")).toBe("variable.language" + S);
    expect(leaf(code, "OLD")).toBe("variable.language" + S);
    // keep is a pseudo-keyword (it is a name after a dot)
    expect(leaf(code, "search")).not.toBe("keyword.other" + S);
  });

  it("literals, names, bind parameters, functions", () => {
    const code =
      'RETURN [true, NULL, 0x1F, 0b101, 1.5e3, .5, "a\\"b", \'c\', `filter`, ´sort´, @value, @@coll, LENGTH(x), MY::fn(1), 1..3]\n';
    expect(leaf(code, "true")).toBe("constant.language.boolean" + S);
    expect(leaf(code, "NULL")).toBe("constant.language.null" + S);
    expect(leaf(code, "0x1F")).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "0b101")).toBe("constant.numeric.binary" + S);
    expect(leaf(code, "1.5e3", 0, false)).toBe("constant.numeric.decimal" + S);
    expect(leaf(code, ".5", 1, false)).toBe("constant.numeric.decimal" + S);
    expect(leaf(code, '\\"', 0, false)).toBe("constant.character.escape" + S);
    expect(scopeOf(code, "c")).toContain("string.quoted.single" + S);
    expect(leaf(code, "filter")).toBe("variable.other.quoted" + S);
    expect(leaf(code, "sort")).toBe("variable.other.quoted" + S);
    expect(leaf(code, "value")).toBe("variable.parameter.bind" + S);
    expect(leaf(code, "coll")).toBe("variable.parameter.bind" + S);
    expect(leaf(code, "LENGTH")).toBe("support.function" + S);
    expect(leaf(code, "MY::fn", 0, false)).toBe("support.function" + S);
    expect(leaf(code, "..", 0, false)).toBe("keyword.operator.range" + S);
  });

  it("objects: property names, OPTIONS, comments", () => {
    const code =
      'FOR v IN 1..2 OUTBOUND s GRAPH "g" OPTIONS { order: "bfs", "a b": 1, x: y ? 1 : 2 } // c\n/* block */ RETURN v\n';
    expect(leaf(code, "OPTIONS")).toBe("keyword.other" + S);
    expect(leaf(code, "order")).toBe("support.type.property-name" + S);
    expect(leaf(code, ":", 0, false)).toBe("punctuation.separator.key-value" + S);
    expect(leaf(code, "a b", 0, false)).toBe("support.type.property-name.quoted" + S);
    expect(leaf(code, "x")).toBe("support.type.property-name" + S);
    expect(leaf(code, "?", 0, false)).toBe("keyword.operator.ternary" + S);
    expect(leaf(code, ":", 3, false)).toBe("keyword.operator.ternary" + S);
    expect(leaf(code, " c", 0, false)).toBe("comment.line.double-slash" + S);
    expect(leaf(code, " block ", 0, false)).toBe("comment.block" + S);
    expect(leaf(code, "RETURN")).toBe("keyword.control" + S);
  });

  coversFixture("aql", "aql/queries.aql");
});

linearTime("aql", {
  "a long query line": "FILTER a.b == @c AND LENGTH(d) > 1.5 ",
  "nested objects": "{ a: { b: [",
  "unclosed strings": "RETURN 'a \\' ",
  "unclosed comments": "/* a /* b ",
  lines: "  LET x = { k: 'v', n: 0x1F } // c\n",
});
