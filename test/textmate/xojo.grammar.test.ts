// Opal's own Xojo grammar (src/textmate/grammars-src/xojo.tmLanguage.json): scopes of
// representative code, the test text (fixtures/xojo/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./hand-grammar";

const S = ".xojo";
const { leaf, scopeOf } = await grammarHelpers("xojo");

describe("xojo grammar: scopes", () => {
  it("declarations and types", () => {
    const code =
      "Protected Class Inventory Inherits Collection\n  Function Count(items() As String, ByRef d As Dictionary) As Integer\n  End Function\n  Event Changed()\nEnd Class\nVar x As New Picture\n";
    expect(leaf(code, "Protected")).toBe("storage.modifier" + S);
    expect(leaf(code, "Class")).toBe("storage.type.class" + S);
    expect(leaf(code, "Inventory")).toBe("entity.name.type" + S);
    expect(leaf(code, "Inherits")).toBe("storage.modifier" + S);
    expect(leaf(code, "Collection")).toBe("entity.other.inherited-class" + S);
    expect(leaf(code, "Count")).toBe("entity.name.function" + S);
    expect(leaf(code, "String")).toBe("storage.type.primitive" + S);
    expect(leaf(code, "ByRef")).toBe("storage.type" + S);
    expect(leaf(code, "Dictionary")).toBe("entity.name.type" + S);
    expect(leaf(code, "Integer")).toBe("storage.type.primitive" + S);
    expect(leaf(code, "End")).toBe("keyword.control" + S);
    expect(leaf(code, "Function", 1)).toBe("storage.type" + S);
    expect(leaf(code, "Changed")).toBe("entity.name.function" + S);
    expect(leaf(code, "New")).toBe("keyword.operator.new" + S);
    expect(leaf(code, "Picture")).toBe("entity.name.type" + S);
  });

  it("control flow, operators, literals, comments", () => {
    const code =
      'If a > 1 And Not b Then\n  c = "say ""hi""" + &hFF + &b101 + &o17 + 1.5e3\nElseIf x IsA Foo Then ' +
      "// slashes\nEnd If\nVar k As Color = &cFF00FF00 ' tick\nREM old\nd = 7 \\ 2 Mod 3 ^ 2\n#If TargetWindows Then\n#Pragma BreakOnExceptions False\n#EndIf\n";
    expect(leaf(code, "If")).toBe("keyword.control" + S);
    expect(leaf(code, "And")).toBe("keyword.operator.word" + S);
    expect(leaf(code, '""', 0, false)).toBe("constant.character.escape" + S);
    expect(scopeOf(code, "hi")).toBe("string.quoted.double" + S);
    expect(leaf(code, "&hFF", 0, false)).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "&b101", 0, false)).toBe("constant.numeric.binary" + S);
    expect(leaf(code, "&o17", 0, false)).toBe("constant.numeric.octal" + S);
    expect(leaf(code, "1.5e3", 0, false)).toBe("constant.numeric.decimal" + S);
    expect(leaf(code, "IsA")).toBe("keyword.operator.word" + S);
    expect(leaf(code, " slashes", 0, false)).toBe("comment.line" + S);
    expect(leaf(code, "&cFF00FF00", 0, false)).toBe("constant.other.color" + S);
    expect(leaf(code, " tick", 0, false)).toBe("comment.line" + S);
    expect(leaf(code, " old", 0, false)).toBe("comment.line.rem" + S);
    expect(leaf(code, "\\", 0, false)).toBe("keyword.operator.arithmetic" + S);
    expect(leaf(code, "#If", 0, false)).toBe("keyword.control.directive" + S);
    expect(leaf(code, "#Pragma", 0, false)).toBe("keyword.control.directive" + S);
    expect(leaf(code, "False")).toBe("constant.language.boolean" + S);
  });

  coversFixture("xojo", "xojo/Inventory.xojo_code");
});

linearTime("xojo", {
  "a long line": 'x = Foo(a, "b") + &hFF Mod 3 And ',
  "unclosed strings": 'x = "a ""',
  lines: "  Var x As Integer = 1 // c\n",
  "declarations, lines": "Sub A(b As String)\nEnd Sub\n",
});
