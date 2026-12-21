// Opal's own grammars for ARFF, Jexl and keepalived.conf (src/textmate/grammars-src/{arff,jexl,
// keepalived}.tmLanguage.json): scopes of representative text, the test texts (fixtures/<id>/,
// written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("arff grammar: scopes", () => {
  const { leaf } = grammarHelpers("arff");
  const S = ".arff";
  it("header and data", () => {
    const code =
      "% weather\n@RELATION weather\n@ATTRIBUTE outlook {sunny, rainy}\n@ATTRIBUTE 'wind speed' NUMERIC\n@attribute seen DATE \"yyyy-MM-dd\"\n@DATA\nsunny,85.5,'a, b',?\n";
    expect(leaf(code, "weather")).toBe("comment.line.percentage" + S);
    expect(leaf(code, "@RELATION", 0, false)).toBe("keyword.other.relation" + S);
    expect(leaf(code, "weather", 1)).toBe("entity.name.type.relation" + S);
    expect(leaf(code, "outlook")).toBe("variable.other.attribute" + S);
    expect(leaf(code, "sunny")).toBe("constant.other.nominal" + S);
    expect(leaf(code, "wind speed", 0, false)).toBe("string.quoted.single" + S);
    expect(leaf(code, "NUMERIC")).toBe("storage.type" + S);
    expect(leaf(code, "DATE")).toBe("storage.type" + S);
    expect(leaf(code, "yyyy-MM-dd", 0, false)).toBe("string.quoted.double" + S);
    expect(leaf(code, "@DATA", 0, false)).toBe("keyword.other.data" + S);
    expect(leaf(code, "85.5", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "a, b", 0, false)).toBe("string.quoted.single" + S);
    expect(leaf(code, "?", 0, false)).toBe("constant.language.missing" + S);
  });
  coversFixture("arff", "arff/weather.arff");
});

describe("jexl grammar: scopes", () => {
  const { leaf } = grammarHelpers("jexl");
  const S = ".jexl";
  it("expressions", () => {
    const code =
      "user.age >= 18 && user.country in ['NL']\nitems[.price > 2].name|upper(1) // 2\n{ key: fn(true), 'q k': null }\n";
    expect(leaf(code, "user")).toBe("variable.other" + S);
    expect(leaf(code, "age")).toBe("variable.other.property" + S);
    expect(leaf(code, "18")).toBe("constant.numeric" + S);
    expect(leaf(code, "in")).toBe("keyword.operator.in" + S);
    expect(leaf(code, "NL")).toBe("string.quoted.single" + S);
    expect(leaf(code, "price")).toBe("variable.other.property" + S);
    expect(leaf(code, "upper")).toBe("support.function.transform" + S);
    expect(leaf(code, "//", 0, false)).toBe("keyword.operator" + S);
    expect(leaf(code, "key")).toBe("variable.other.property.key" + S);
    expect(leaf(code, "fn")).toBe("entity.name.function" + S);
    expect(leaf(code, "true")).toBe("constant.language.boolean" + S);
    expect(leaf(code, "'q k'", 0, false)).toBe("string.quoted.key" + S);
    expect(leaf(code, "null")).toBe("constant.language.null" + S);
  });
  coversFixture("jexl", "jexl/expressions.jexl");
});

describe("keepalived grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("keepalived");
  const S = ".keepalived";
  it("blocks, keywords, values", () => {
    const code =
      "! comment\n$BASE=10.0.0\nvrrp_instance VI_1 {\n    state MASTER  # main\n    @main unicast_src_ip ${BASE}.1\n    virtual_ipaddress {\n        192.168.200.16/24 dev eth0\n        fe80::1/64\n    }\n    notify_master /etc/k/to_master.sh\n    smtp_alert true\n}\ninclude /etc/keepalived/*.conf\nnotification_email_from a@example.com\n";
    expect(leaf(code, "comment")).toBe("comment.line" + S);
    expect(leaf(code, "BASE")).toBe("variable.other.definition" + S);
    expect(leaf(code, "vrrp_instance")).toBe("keyword.other.directive" + S);
    expect(leaf(code, "VI_1")).toBe("entity.name.section" + S);
    expect(leaf(code, "{", 0, false)).toBe("punctuation.section.block.begin" + S);
    expect(leaf(code, "MASTER")).toBe("constant.language" + S);
    expect(leaf(code, "main")).toBe("comment.line" + S);
    expect(leaf(code, "@main", 0, false)).toBe("keyword.control.conditional" + S);
    expect(leaf(code, "BASE", 1)).toBe("variable.other" + S);
    expect(leaf(code, "192.168.200.16/24", 0, false)).toBe("constant.numeric.ip-address" + S);
    expect(leaf(code, "fe80::1/64", 0, false)).toBe("constant.numeric.ip-address" + S);
    expect(scopeOf(code, "dev eth0", 0, false)).toBe(
      `meta.block${S} meta.block${S} meta.statement${S}`,
    );
    expect(leaf(code, "/etc/k/to_master.sh", 0, false)).toBe("string.unquoted.path" + S);
    expect(leaf(code, "true")).toBe("constant.language.boolean" + S);
    expect(leaf(code, "include")).toBe("keyword.control.import" + S);
    expect(leaf(code, "a@example.com", 0, false)).toBe("string.unquoted.email" + S);
  });
  coversFixture("keepalived", "keepalived/keepalived.conf");
});

linearTime("arff", {
  "a long data row": "1.5,'a',?,",
  "unclosed nominal": "@attribute a {b, c ",
  "rows, lines": "sunny,85,'x',?\n",
});
linearTime("jexl", {
  "a long expression": "a.b|c(d) + 'e' ",
  "nested objects": "{ a: { b: [",
  "unclosed strings": "'a ",
});
linearTime("keepalived", {
  "nested blocks": "a { b { ",
  "statements, lines": "    unicast_src_ip 10.0.0.1/24 # x\n",
  "a long value list": "1.2.3.4 /a/b a@b.cd ",
});
