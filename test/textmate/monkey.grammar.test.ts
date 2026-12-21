// Opal's own Monkey grammar (src/textmate/grammars-src/monkey.tmLanguage.json): scopes of
// representative code, the test text (fixtures/monkey/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./hand-grammar";

const S = ".monkey";
const { leaf, scopeOf } = await grammarHelpers("monkey");

describe("monkey grammar: scopes", () => {
  it("declarations, types, type characters", () => {
    const code =
      "Class Player Extends Actor Implements Drawable\n\tField x#, name$\n\tMethod Draw:Void(s:String)\n\tEnd\nEnd\nFunction Main:Int()\n\tLocal p := New Player\nEnd\n";
    expect(leaf(code, "Class")).toBe("storage.type.class" + S);
    expect(leaf(code, "Player")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "Extends")).toBe("storage.modifier" + S);
    expect(leaf(code, "Actor")).toBe("entity.other.inherited-class" + S);
    expect(leaf(code, "Drawable")).toBe("entity.other.inherited-class" + S);
    expect(leaf(code, "Field")).toBe("storage.type" + S);
    expect(leaf(code, "#", 0, false)).toBe("storage.type.sigil" + S);
    expect(leaf(code, "$", 0, false)).toBe("storage.type.sigil" + S);
    expect(leaf(code, "Draw")).toBe("entity.name.function" + S);
    expect(leaf(code, "Void")).toBe("storage.type" + S);
    expect(leaf(code, "String")).toBe("storage.type" + S);
    expect(leaf(code, "Main")).toBe("entity.name.function" + S);
    expect(leaf(code, ":=", 0, false)).toBe("keyword.operator.assignment.inferred" + S);
    expect(leaf(code, "New")).toBe("keyword.operator.new" + S);
  });

  it("control flow, operators, literals", () => {
    const code =
      'For Local i:Int = 0 Until 10 Step 2\n\tIf i Mod 2 = 0 And Not done Then Continue\n\tx += $FF Shl 1\nNext\nPrint "a~qb~n"\nPrint s[1..3]\n';
    expect(leaf(code, "For")).toBe("keyword.control" + S);
    expect(leaf(code, "Until")).toBe("keyword.control" + S);
    expect(leaf(code, "Mod")).toBe("keyword.operator.word" + S);
    expect(leaf(code, "Not")).toBe("keyword.operator.word" + S);
    expect(leaf(code, "Then")).toBe("keyword.control" + S);
    expect(leaf(code, "$FF", 0, false)).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "~q", 0, false)).toBe("constant.character.escape" + S);
    expect(leaf(code, "Print")).toBe("");
    expect(leaf(code, "..", 0, false)).toBe("keyword.operator.slice" + S);
  });

  it("comments and the preprocessor", () => {
    const code =
      '\' a comment\n#Rem\nhidden #If x\n#If nested\n#End\nstill hidden\n#End\n#If TARGET="html5"\n#GLFW_WIDTH=640\n#End\nStrict\n';
    expect(leaf(code, " a comment", 0, false)).toBe("comment.line.apostrophe" + S);
    expect(leaf(code, "#Rem", 0, false)).toBe("punctuation.definition.comment" + S);
    // the nested #If ... #End stays in the comment
    expect(scopeOf(code, "#End", 1, false)).toBe(
      "comment.block.preprocessor" + S + " punctuation.definition.comment" + S,
    );
    expect(leaf(code, "#If", 2, false)).toBe("keyword.control.directive" + S);
    expect(leaf(code, "TARGET")).toBe("support.constant.preprocessor" + S);
    expect(leaf(code, "GLFW_WIDTH")).toBe("variable.other.constant.config" + S);
    expect(leaf(code, "Strict")).toBe("storage.modifier" + S);
  });

  coversFixture("monkey", "monkey/game.monkey");
});

linearTime("monkey", {
  "a long line": "x += Foo(a, b) * $FF Mod 3 ",
  "unclosed strings": 'Print "a ~q',
  "an unclosed #Rem": "#Rem\nx\n",
  lines: "\tField x:Int = 1 ' c\n",
});
