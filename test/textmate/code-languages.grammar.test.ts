// Opal's own grammars for AVR assembly and ChaiScript (src/textmate/grammars-src/{asmatmel,
// chaiscript}.tmLanguage.json): scopes of representative code, the test texts (fixtures/<id>/,
// written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("asmatmel grammar: scopes", () => {
  const { leaf } = grammarHelpers("asmatmel");
  const S = ".asmatmel";
  it("instructions, directives, operands", () => {
    const code =
      '.include "m328pdef.inc"\n.def temp = r16\nreset: ldi temp, HIGH(RAMEND) ; init\n  sbi DDRB, PB5 // out\n  ld r0, X+\n  ldi r24, $FF\n  ldi r17, (1<<DDB5) | 0b101\n#define LED PB5\n';
    expect(leaf(code, "include")).toBe("keyword.control.directive" + S);
    expect(leaf(code, "m328pdef.inc", 0, false)).toBe("string.quoted.double" + S);
    expect(leaf(code, "temp")).toBe("entity.name.constant" + S);
    expect(leaf(code, "r16")).toBe("variable.language.register" + S);
    expect(leaf(code, "reset")).toBe("entity.name.function.label" + S);
    expect(leaf(code, "ldi")).toBe("keyword.other.instruction" + S);
    expect(leaf(code, "HIGH")).toBe("support.function" + S);
    expect(leaf(code, "RAMEND")).toBe("variable.other.constant" + S);
    expect(leaf(code, "init")).toBe("comment.line.semicolon" + S);
    expect(leaf(code, "DDRB")).toBe("support.constant.io-register" + S);
    expect(leaf(code, "out")).toBe("comment.line.double-slash" + S);
    expect(leaf(code, "X")).toBe("variable.language.register" + S);
    expect(leaf(code, "$FF", 0, false)).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "<<", 0, false)).toBe("keyword.operator" + S);
    expect(leaf(code, "0b101")).toBe("constant.numeric.binary" + S);
    expect(leaf(code, "define")).toBe("keyword.control.directive" + S);
  });
  coversFixture("asmatmel", "asmatmel/blink.asm");
});

describe("chaiscript grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("chaiscript");
  const S = ".chaiscript";
  it("declarations, strings, calls", () => {
    const code =
      'class Rect {\n  attr width\n  def Rect(w) { this.width = w }\n}\ndef Rect::area(double k) : k > 0 { return "w=${this.width}" }\nvar r = Rect(2.5f)\nglobal n := 0\nprint(r.area(1))\nvar f = fun(x) { x * 2 } // twice\nif (n == NaN) { }\n';
    expect(leaf(code, "class")).toBe("storage.type.class" + S);
    expect(leaf(code, "Rect")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "attr")).toBe("storage.type.attr" + S);
    expect(leaf(code, "width")).toBe("variable.other.member" + S);
    expect(leaf(code, "Rect", 1)).toBe("entity.name.function" + S);
    expect(leaf(code, "w")).toBe("variable.parameter" + S);
    expect(leaf(code, "this")).toBe("variable.language.this" + S);
    expect(leaf(code, "area")).toBe("entity.name.function" + S);
    expect(leaf(code, "double")).toBe("entity.name.type" + S);
    expect(leaf(code, "k")).toBe("variable.parameter" + S);
    expect(leaf(code, "return")).toBe("keyword.control" + S);
    expect(scopeOf(code, "this", 1)).toContain("meta.interpolation" + S);
    expect(leaf(code, "2.5f")).toBe("constant.numeric" + S);
    expect(leaf(code, ":=", 0, false)).toBe("keyword.operator" + S);
    expect(leaf(code, "print")).toBe("support.function" + S);
    expect(leaf(code, "fun")).toBe("storage.type.function.lambda" + S);
    expect(leaf(code, "x")).toBe("variable.parameter" + S);
    expect(leaf(code, "twice")).toBe("comment.line.double-slash" + S);
    expect(leaf(code, "NaN")).toBe("constant.language" + S);
  });
  coversFixture("chaiscript", "chaiscript/shapes.chai");
});

linearTime("asmatmel", {
  "instructions, lines": "loop: ldi r16, (1<<PB5) ; x\n",
  "a long operand list": "r1, $FF, 0b1, ",
  "unclosed comments": "/* a ",
});
linearTime("chaiscript", {
  "statements, lines": 'var a = b.c(d, "e${f}") // g\n',
  "unclosed interpolation": '"${a ',
  "nested calls": "f(g(",
});
