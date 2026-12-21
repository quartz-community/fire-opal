// Opal's own grammars for PC-Axis, Roboconf, UO Razor, Birb, Rip and FALSE
// (src/textmate/grammars-src/{pcaxis,roboconf,uorazor,birb,rip,false}.tmLanguage.json): scopes of
// representative code, the test texts (fixtures/<id>/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("pcaxis grammar: scopes", () => {
  const { leaf } = grammarHelpers("px");
  const S = ".pcaxis";
  it("keywords, languages, sub-keys, values", () => {
    const code =
      'VALUES[sv]("region")="Norr","Syd";\nTIMEVAL("year")=TLIST(A1,"2024"-"2025");\nDECIMALS=0;OFFICIAL-STATISTICS=YES;\nDATA=\n12345 9876.5 ".."\n';
    expect(leaf(code, "VALUES")).toBe("keyword.other.key" + S);
    expect(leaf(code, "sv")).toBe("constant.other.language-code" + S);
    expect(leaf(code, "region")).toBe("variable.parameter.sub-key" + S);
    expect(leaf(code, "=", 0, false)).toBe("keyword.operator.assignment" + S);
    expect(leaf(code, "Norr")).toBe("string.quoted.double" + S);
    expect(leaf(code, "TLIST")).toBe("support.function.tlist" + S);
    expect(leaf(code, "A1")).toBe("constant.other.time-scale" + S);
    expect(leaf(code, "-", 0, false)).toBe("keyword.operator.range" + S);
    expect(leaf(code, "0")).toBe("constant.numeric" + S);
    expect(leaf(code, "OFFICIAL-STATISTICS", 0, false)).toBe("keyword.other.key" + S);
    expect(leaf(code, "YES")).toBe("constant.language.boolean" + S);
    expect(leaf(code, "9876.5", 0, false)).toBe("constant.numeric" + S);
  });
  coversFixture("pcaxis", "pcaxis/population.px");
});

describe("roboconf grammar: scopes", () => {
  const { leaf } = grammarHelpers("roboconf");
  const S = ".roboconf";
  it("components, facets, instances, properties", () => {
    const code =
      "# graph\nimport common.graph;\nfacet deployable {\n  installer: puppet;\n}\nTomcat {\n  exports: ip, port = 8080;\n  imports: MySQL.ip (optional), lb.*;\n}\ninstance of Tomcat {\n  name: t-1;\n}\n";
    expect(leaf(code, "graph")).toBe("comment.line.number-sign" + S);
    expect(leaf(code, "import")).toBe("keyword.control.import" + S);
    expect(leaf(code, "facet")).toBe("storage.type.facet" + S);
    expect(leaf(code, "deployable")).toBe("entity.name.type.facet" + S);
    expect(leaf(code, "installer")).toBe("support.type.property-name" + S);
    expect(leaf(code, "Tomcat")).toBe("entity.name.type.component" + S);
    expect(leaf(code, "8080")).toBe("string.unquoted.value" + S);
    expect(leaf(code, "(optional)", 0, false)).toBe("storage.modifier.optional" + S);
    expect(leaf(code, "*", 0, false)).toBe("keyword.operator.wildcard" + S);
    expect(leaf(code, "instance of", 0, false)).toBe("storage.type.instance" + S);
    expect(leaf(code, "Tomcat", 1)).toBe("entity.name.type.component" + S);
  });
  coversFixture("roboconf", "roboconf/app.graph");
});

describe("uorazor grammar: scopes", () => {
  const { leaf } = grammarHelpers("uorazor");
  const S = ".uorazor";
  it("commands, expressions, layers", () => {
    const code =
      '# train\nwhile skill \'anatomy\' < 100 and not dead\n  useskill "anatomy" // go\n  dclicktype \'bandage\' backpack\n  if name starts with "Bob"\n    overhead "ok" 0x44\n  endif\nendwhile\n';
    expect(leaf(code, "train")).toBe("comment.line.number-sign" + S);
    expect(leaf(code, "while")).toBe("keyword.control" + S);
    expect(leaf(code, "skill")).toBe("support.function" + S);
    expect(leaf(code, "anatomy")).toBe("string.quoted.single" + S);
    expect(leaf(code, "and")).toBe("keyword.operator.word" + S);
    expect(leaf(code, "useskill")).toBe("support.function.command" + S);
    expect(leaf(code, "go")).toBe("comment.line.double-slash" + S);
    expect(leaf(code, "backpack")).toBe("support.constant.layer" + S);
    expect(leaf(code, "starts with", 0, false)).toBe("keyword.operator.word" + S);
    expect(leaf(code, "0x44")).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "endwhile")).toBe("keyword.control" + S);
  });
  coversFixture("uorazor", "uorazor/train.razor");
});

describe("birb grammar: scopes", () => {
  const { leaf } = grammarHelpers("birb");
  const S = ".birb";
  it("classes, declarations, metadata", () => {
    const code =
      'grab "math";\nclass Parrot follows Birb {\n  <Supersede>\n  static String sing(int times) { var s = r"a\\n"; return s; }\n}\nBirb b = new Birb(); // x\nb.age ~/= 2;\n';
    expect(leaf(code, "grab")).toBe("keyword.control.import" + S);
    expect(leaf(code, "Parrot")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "follows")).toBe("storage.modifier.extends" + S);
    expect(leaf(code, "Birb")).toBe("entity.other.inherited-class" + S);
    expect(leaf(code, "Supersede")).toBe("storage.type.annotation" + S);
    expect(leaf(code, "static")).toBe("storage.modifier" + S);
    expect(leaf(code, "String")).toBe("entity.name.type" + S);
    expect(leaf(code, "sing")).toBe("entity.name.function" + S);
    expect(leaf(code, "times")).toBe("variable.other" + S);
    expect(leaf(code, "a\\n", 0, false)).toBe("string.quoted.double.raw" + S);
    expect(leaf(code, "return")).toBe("keyword.control" + S);
    expect(leaf(code, "Birb", 2)).toBe("entity.name.type" + S);
    expect(leaf(code, "~/=", 0, false)).toBe("keyword.operator.assignment" + S);
  });
  coversFixture("birb", "birb/nest.birb");
});

describe("rip grammar: scopes", () => {
  const { leaf } = grammarHelpers("rip");
  const S = ".rip";
  it("classes, lambdas, literals", () => {
    const code =
      "# c\nShape = class {\n  area = -> (r) { 3.14 * r }\n}\nx = if (`a) { :big } else { /fo[o]/ }\nd = 2015-08-30T17:43:21\nSystem.puts('a')\n";
    expect(leaf(code, "c")).toBe("comment.line.number-sign" + S);
    expect(leaf(code, "Shape")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "class")).toBe("storage.type.class" + S);
    expect(leaf(code, "area")).toBe("entity.name.function" + S);
    expect(leaf(code, "->", 0, false)).toBe("keyword.operator.arrow" + S);
    expect(leaf(code, "3.14", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "*", 0, false)).toBe("keyword.operator" + S);
    expect(leaf(code, "a", 0)).toBe("constant.character" + S);
    expect(leaf(code, "big")).toBe("constant.other.symbol" + S);
    expect(leaf(code, "fo[o]", 0, false)).toBe("string.regexp" + S);
    expect(leaf(code, "2015-08-30T17:43:21", 0, false)).toBe("constant.other.date" + S);
    expect(leaf(code, "System")).toBe("variable.language" + S);
    expect(leaf(code, "puts")).toBe("entity.name.function.call" + S);
  });
  coversFixture("rip", "rip/shapes.rip");
});

describe("false grammar: scopes", () => {
  const { leaf } = grammarHelpers("false");
  const S = ".false";
  it("operators by role, literals", () => {
    const code = '{ factorial } [$1=$[\\%1\\]?~[$1-f;!*]?]f: "6! = "6f;!. \'A 65` ^ ,ß\n';
    expect(leaf(code, "factorial")).toBe("comment.block" + S);
    expect(leaf(code, "$", 0, false)).toBe("keyword.operator.stack" + S);
    expect(leaf(code, "1", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "?", 0, false)).toBe("keyword.control" + S);
    expect(leaf(code, "f", 1, false)).toBe("variable.other" + S);
    expect(leaf(code, ";", 0, false)).toBe("keyword.operator.assignment" + S);
    expect(leaf(code, "6! =", 0, false)).toBe("string.quoted.double" + S);
    expect(leaf(code, "A", 0, false)).toBe("constant.character" + S);
    expect(leaf(code, "65`", 0, false)).toBe("constant.numeric.assembler" + S);
    expect(leaf(code, "^", 0, false)).toBe("support.function.io" + S);
  });
  coversFixture("false", "false/primes.f");
});

linearTime("pcaxis", {
  "keywords, lines": 'VALUES[sv]("region","x")="Norr","Syd";\n',
  data: '12345 9876.5 ".." ',
});
linearTime("roboconf", {
  "components, lines":
    "Tomcat {\n  exports: ip, port = 8080;\n  imports: MySQL.ip (optional), lb.*;\n}\n",
});
linearTime("uorazor", {
  "statements, lines": "if name starts with \"Bob\" and skill 'x' < 100 // c\n",
});
linearTime("birb", {
  "statements, lines": 'static String f(int a) { var s = "x" + a; } // c\n',
  "unclosed strings": '"a ',
});
linearTime("rip", {
  "statements, lines": "x = -> (r) { 3.14 * r } # c\n",
  names: "a.b(c, :d) ",
});
linearTime("false", {
  programs: "[$1=$[\\%1\\]?~[$1-f;!*]?]f: ",
  "unclosed comments": "{ a ",
});
