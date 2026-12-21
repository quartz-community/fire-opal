// Opal's own Rhai grammar (src/textmate/grammars-src/rhai.tmLanguage.json, compiled by
// scripts/textmate/gen-local.ts) on the engine: the scopes of representative constructs, and
// linear time on long and unclosed input.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import rhai from "../../src/textmate/grammars/rhai";
import { linear } from "./linear";

const ROOT = "source.rhai";
const reg = new Registry([rhai]);
const run = (code: string) => {
  const out = new Emitter(ROOT);
  tokenize(reg, ROOT, code, out);
  return out.tokens;
};
/** The scopes (root left out) of the token at the start of the `nth` occurrence of `text`. */
function scopeOf(code: string, text: string, nth = 0): string {
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    at = code.indexOf(text, at + 1);
    if (at < 0) throw new Error(`no ${text}`);
  }
  let pos = 0;
  for (const t of run(code)) {
    if (pos <= at && at < pos + t.content.length) return t.scopes.split(" ").slice(1).join(" ");
    pos += t.content.length;
  }
  throw new Error("not covered");
}
const last = (code: string, text: string, nth = 0) => scopeOf(code, text, nth).split(" ").pop();

describe("rhai grammar: scopes", () => {
  it("comments, nested block comments, doc comments", () => {
    const code = "//! module\n/// item\n// plain\n/* a /* b */ still */ x\n";
    expect(last(code, "module")).toBe("comment.line.documentation.rhai");
    expect(last(code, "item")).toBe("comment.line.documentation.rhai");
    expect(last(code, "plain")).toBe("comment.line.double-slash.rhai");
    expect(last(code, "still")).toBe("comment.block.rhai");
    expect(last(code, "x")).toBe("variable.other.rhai");
  });

  it("literals", () => {
    const code =
      "let a = [0x1F, 0o17, 0b1010, 1_000, 3.14, 1.5e-3, 1..10, 1..=5, true, 'c', '\\n'];\nlet s = \"a\\t\\u2764\\x41 \\q\";\n";
    expect(last(code, "0x1F")).toBe("constant.numeric.hex.rhai");
    expect(last(code, "0o17")).toBe("constant.numeric.octal.rhai");
    expect(last(code, "0b1010")).toBe("constant.numeric.binary.rhai");
    expect(last(code, "1_000")).toBe("constant.numeric.integer.rhai");
    expect(last(code, "3.14")).toBe("constant.numeric.float.rhai");
    expect(last(code, "1.5e-3")).toBe("constant.numeric.float.rhai");
    expect(last(code, "1..10")).toBe("constant.numeric.integer.rhai");
    expect(last(code, "..10")).toBe("keyword.operator.range.rhai");
    expect(last(code, "..=")).toBe("keyword.operator.range.rhai");
    expect(last(code, "true")).toBe("constant.language.boolean.rhai");
    expect(last(code, "'c'")).toBe("punctuation.definition.string.begin.rhai");
    expect(scopeOf(code, "c'")).toBe("string.quoted.single.char.rhai");
    expect(last(code, "\\n'")).toBe("constant.character.escape.rhai");
    expect(last(code, "\\t")).toBe("constant.character.escape.rhai");
    expect(last(code, "\\u2764")).toBe("constant.character.escape.rhai");
    expect(last(code, "\\x41")).toBe("constant.character.escape.rhai");
    expect(last(code, "\\q")).toBe("invalid.illegal.escape.rhai");
  });

  it("strings: line continuation, unclosed at the line's end, back-tick templates", () => {
    const code =
      'let a = "x \\\n  y";\nlet b = "open\nlet c = `t ${n + 1} ``q`` \nnext ${if x { "i" } else { "e" }}`;\nz';
    expect(last(code, "\\\n")).toBe("constant.character.escape.line-continuation.rhai");
    expect(last(code, "y")).toBe("string.quoted.double.rhai");
    expect(last(code, "let c")).toBe("storage.type.rhai");
    expect(last(code, "`t")).toBe("punctuation.definition.string.begin.rhai");
    expect(scopeOf(code, "t $")).toBe("meta.string.template.rhai string.interpolated.rhai");
    expect(last(code, "${")).toBe("punctuation.section.embedded.begin.rhai");
    expect(scopeOf(code, "n +")).toBe(
      "meta.string.template.rhai meta.interpolation.rhai variable.other.rhai",
    );
    expect(last(code, "``q")).toBe("constant.character.escape.rhai");
    expect(scopeOf(code, "next")).toBe("meta.string.template.rhai string.interpolated.rhai");
    expect(last(code, "if")).toBe("keyword.control.rhai");
    expect(last(code, '"i"')).toBe("punctuation.definition.string.begin.rhai");
    expect(last(code, "}`")).toBe("punctuation.section.embedded.end.rhai");
    expect(last(code, "`;")).toBe("punctuation.definition.string.end.rhai");
    expect(last(code, "z")).toBe("variable.other.rhai");
  });

  it("functions, calls, closures, keywords", () => {
    const code = [
      "private fn add(x, y) { x + y }",
      "fn get() { this.value }",
      "const MAX = 10;",
      "let f = |a, b| a * b;",
      "let g = || 42;",
      "let h = x | y;",
      "print(type_of(f.call(1, 2)));",
      'import "m" as m;',
      "let r = m::compute(MAX) ?? arr?[0];",
      "switch x { 1 | 2 => 0, _ => 1 }",
      "do { x -= 1; } until x <= 0;",
      'if 3 !in r { throw "e"; }',
      "try { } catch (err) { }",
      'let m = #{ a: 1, "b c": 2 };',
      "x <<= 2; let v = 2 ** 3;",
      "var reserved;",
    ].join("\n");
    expect(last(code, "private")).toBe("storage.modifier.rhai");
    expect(last(code, "fn")).toBe("storage.type.function.rhai");
    expect(last(code, "add")).toBe("entity.name.function.rhai");
    expect(last(code, "x,")).toBe("variable.parameter.rhai");
    expect(last(code, "this")).toBe("variable.language.this.rhai");
    expect(last(code, "value")).toBe("variable.other.property.rhai");
    expect(last(code, "const")).toBe("storage.type.rhai");
    expect(last(code, "MAX")).toBe("variable.other.constant.rhai");
    expect(last(code, "f =")).toBe("variable.other.declaration.rhai");
    expect(last(code, "|a")).toBe("punctuation.definition.parameters.begin.rhai");
    expect(last(code, "a,")).toBe("variable.parameter.rhai");
    expect(last(code, "| a")).toBe("punctuation.definition.parameters.end.rhai");
    expect(last(code, "||")).toBe("punctuation.definition.parameters.rhai");
    expect(last(code, "| y")).toBe("keyword.operator.bitwise.rhai");
    expect(last(code, "print")).toBe("support.function.builtin.rhai");
    expect(last(code, "type_of")).toBe("support.function.builtin.rhai");
    expect(last(code, "call")).toBe("entity.name.function.member.rhai");
    expect(last(code, "import")).toBe("keyword.control.import.rhai");
    expect(last(code, "as")).toBe("keyword.control.import.rhai");
    expect(last(code, "m::")).toBe("entity.name.namespace.rhai");
    expect(last(code, "::")).toBe("punctuation.separator.namespace.rhai");
    expect(last(code, "compute")).toBe("entity.name.function.rhai");
    expect(last(code, "??")).toBe("keyword.operator.null-coalescing.rhai");
    expect(last(code, "?[")).toBe("keyword.operator.null-coalescing.rhai");
    expect(last(code, "switch")).toBe("keyword.control.rhai");
    expect(last(code, "=>")).toBe("keyword.operator.arrow.rhai");
    expect(last(code, "_ =>")).toBe("variable.language.wildcard.rhai");
    expect(last(code, "do")).toBe("keyword.control.rhai");
    expect(last(code, "-=")).toBe("keyword.operator.assignment.compound.rhai");
    expect(last(code, "until")).toBe("keyword.control.rhai");
    expect(last(code, "!in")).toBe("keyword.operator.in.rhai");
    expect(last(code, "throw")).toBe("keyword.control.rhai");
    expect(last(code, "catch")).toBe("keyword.control.rhai");
    expect(last(code, "#{")).toBe("punctuation.section.map.begin.rhai");
    expect(last(code, "a:")).toBe("variable.other.property.rhai");
    expect(last(code, '"b c"')).toBe("string.quoted.double.rhai");
    expect(last(code, "<<=")).toBe("keyword.operator.assignment.compound.rhai");
    expect(last(code, "**")).toBe("keyword.operator.arithmetic.rhai");
    expect(last(code, "var")).toBe("keyword.other.reserved.rhai");
  });

  it("covers the fixture", () => {
    const code = fs.readFileSync(
      path.join(import.meta.dirname, "fixtures/rhai/features.rhai"),
      "utf8",
    );
    const tokens = run(code);
    expect(tokens.map((t) => t.content).join("")).toBe(code);
    expect(tokens.at(-1)!.scopes).toBe(ROOT);
  });
});

describe("rhai grammar: linear time", () => {
  linear(run, {
    "a long expression": "f(a, b.c(d)?[0] ?? #{k: [1, 2.5, 'x']}, |p, q| p ** q) + ",
    "unclosed brackets": "f([#{(a, ",
    "closures without a closing bar": "g(|a, b, c, d ",
    "unclosed templates": "`a ${b + `c ${d ",
    "nested comments": "/* a /* b ",
    "statements, lines": 'let x = 1; // c\nif x > 0 { print("y"); }\n',
  });
});
