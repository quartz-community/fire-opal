// Opal's own template grammars for Parser3 and Xeora over HTML (src/textmate/grammars-src/{parser,
// xeora}.tmLanguage.json): scopes of representative templates, the test texts (fixtures/<id>/,
// written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("parser grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("parser");
  const S = ".parser";
  it("definitions, calls, variables, expressions", () => {
    const code =
      "@CLASS\nnews\n# a comment\n@list[limit;code][rows]\n$rows[^table::sql{SELECT 1}]\n^if($count > 0 && def $code){<b>$item.title</b>}{none ^$}\n$result(^math:round($n / 3.5e1))\n^rem{ hidden {x} }\n@GET_total[]\n";
    expect(leaf(code, "CLASS")).toBe("keyword.other.directive" + S);
    expect(leaf(code, "a comment", 0, false)).toBe("comment.line.number-sign" + S);
    expect(leaf(code, "list")).toBe("entity.name.function" + S);
    expect(leaf(code, "limit")).toBe("variable.parameter" + S);
    expect(leaf(code, "rows")).toBe("variable.other.local" + S);
    expect(leaf(code, "rows", 1)).toBe("variable.other" + S);
    expect(leaf(code, "table")).toBe("support.class" + S);
    expect(leaf(code, "sql")).toBe("entity.name.function" + S);
    expect(leaf(code, "if")).toBe("keyword.control" + S);
    expect(scopeOf(code, "count")).toContain("meta.expression" + S);
    expect(leaf(code, "0")).toBe("constant.numeric" + S);
    expect(leaf(code, "def")).toBe("keyword.operator.word" + S);
    expect(leaf(code, "b")).toBe("entity.name.tag.html");
    expect(leaf(code, "title")).toBe("variable.other.member" + S);
    expect(leaf(code, "^$", 0, false)).toBe("constant.character.escape" + S);
    expect(leaf(code, "result")).toBe("variable.language" + S);
    expect(leaf(code, "round")).toBe("entity.name.function" + S);
    expect(leaf(code, "hidden {x}", 0, false)).toBe("comment.block.rem" + S);
    expect(leaf(code, "GET_", 0, false)).toBe("storage.modifier.accessor" + S);
    expect(leaf(code, "total", 0, false)).toBe("entity.name.function" + S);
  });

  it("code in attribute values, chained calls, CSS left alone", () => {
    const code =
      '<a class="news ^if($a){x}" href="/n/$item.id/">^date::now[].sql-string[]</a>\n<style>\n#main { color: red; }\n</style>\n';
    expect(leaf(code, "if")).toBe("keyword.control" + S);
    expect(scopeOf(code, "if")).toContain("string.quoted.double.html");
    expect(leaf(code, "id")).toBe("variable.other.member" + S);
    expect(leaf(code, "sql-string", 0, false)).toBe("entity.name.function" + S);
    expect(scopeOf(code, "main")).not.toContain("comment");
  });
  coversFixture("parser", "parser/news.p");
});

describe("xeora grammar: scopes", () => {
  const { leaf } = grammarHelpers("xeoracube");
  const S = ".xeora";
  it("variables, functions, directives", () => {
    const code =
      '<h1>$=Title$</h1>\n$C:Menu:{!NOCACHE\n<a href="$F:Site?Links.Build,=Page|~Id$">$C:Item$</a>\n}:Menu:{\n}:Menu$\n$C#1[Menu]:Badge$\n$XF:{Site?Stats.Visits,@-Request.Path}:XF$\n$DomainContents$\n';
    expect(leaf(code, "=", 0, false)).toBe("keyword.operator.scope" + S);
    expect(leaf(code, "Title")).toBe("variable.other" + S);
    expect(leaf(code, "C")).toBe("keyword.other.directive" + S);
    expect(leaf(code, "Menu")).toBe("entity.name.function" + S);
    expect(leaf(code, "NOCACHE")).toBe("storage.modifier.option" + S);
    expect(leaf(code, "Site")).toBe("entity.name.namespace.library" + S);
    expect(leaf(code, "Links")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "Build")).toBe("entity.name.function" + S);
    expect(leaf(code, "Page")).toBe("variable.parameter" + S);
    expect(leaf(code, "Menu", 2)).toBe("entity.name.function" + S);
    expect(leaf(code, "1")).toBe("constant.numeric.level" + S);
    expect(leaf(code, "Menu", 3)).toBe("entity.name.tag.parent" + S);
    expect(leaf(code, "XF")).toBe("keyword.other.directive" + S);
    expect(leaf(code, "DomainContents")).toBe("support.constant" + S);
    expect(leaf(code, "a")).toBe("entity.name.tag.html");
  });
  coversFixture("xeora", "xeora/page.xchtml");
});

linearTime("parser", {
  "calls, lines": '^if($a > 1){<b class="^x[]">$b.c</b>}{^d::e[f;g]} # c\n',
  "unclosed arguments": "^a[",
  "unclosed expressions": "$a(1 + ",
});
linearTime("xeora", {
  "directives, lines": '<a href="$F:L?C.F,=P|~Q$">$C#1[P]:Item$ $=T$</a>\n',
  dollars: "$a $",
});
