// Opal's own Web IDL grammar (src/textmate/grammars-src/web-idl.tmLanguage.json): scopes of
// representative definitions, Prism's name webidl, the test text (fixtures/web-idl/, written for
// Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./hand-grammar";

const S = ".webidl";
const { leaf, scopeOf } = await grammarHelpers("webidl");

describe("web-idl grammar: scopes", () => {
  it("definitions, inheritance, includes, extended attributes", () => {
    const code =
      '[Exposed=(Window,Worker), LegacyFactoryFunction=Img(DOMString src)]\ninterface Picture : Element {\n};\ninterface mixin Mixed { };\nPicture includes Mixed;\ndictionary Opts : Base { required long n; };\nenum Mode { "a", "b" };\nnamespace Utils { };\n';
    expect(leaf(code, "Exposed")).toBe("entity.other.attribute-name" + S);
    expect(scopeOf(code, "Exposed")).toContain("meta.extended-attributes" + S);
    expect(leaf(code, "Worker")).toBe("variable.other.attribute-value" + S);
    expect(leaf(code, "Img")).toBe("entity.name.function" + S);
    expect(leaf(code, "src")).toBe("variable.parameter" + S);
    expect(leaf(code, "interface")).toBe("storage.type" + S);
    expect(leaf(code, "Picture")).toBe("entity.name.type" + S);
    expect(leaf(code, "Element")).toBe("entity.other.inherited-class" + S);
    expect(leaf(code, "mixin")).toBe("storage.type" + S);
    expect(leaf(code, "Mixed")).toBe("entity.name.type" + S);
    expect(leaf(code, "includes")).toBe("keyword.other" + S);
    expect(leaf(code, "Picture", 1)).toBe("entity.name.type" + S);
    expect(leaf(code, "Opts")).toBe("entity.name.type" + S);
    expect(leaf(code, "Base")).toBe("entity.other.inherited-class" + S);
    expect(leaf(code, "required")).toBe("storage.modifier" + S);
    expect(leaf(code, "Mode")).toBe("entity.name.type" + S);
    expect(leaf(code, "a")).toBe("string.quoted.double" + S);
    expect(leaf(code, "Utils")).toBe("entity.name.namespace" + S);
  });

  it("members: types, operations, arguments, constants", () => {
    const code =
      "interface A {\n  readonly attribute (Node or DOMString)? content;\n  const unsigned short MAX = 0x10;\n  static Promise<sequence<Node>> load(optional Opts o = {}, long... rest);\n  Node? item(unsigned long index);\n};\ntypedef [Clamp] unsigned long long Size;\n";
    expect(leaf(code, "readonly")).toBe("storage.modifier" + S);
    expect(leaf(code, "Node")).toBe("entity.name.type" + S);
    expect(leaf(code, "or")).toBe("keyword.operator.or" + S);
    expect(leaf(code, "DOMString")).toBe("support.type" + S);
    expect(leaf(code, "?", 0, false)).toBe("keyword.operator.optional" + S);
    expect(leaf(code, "unsigned")).toBe("storage.type.primitive" + S);
    expect(leaf(code, "MAX")).toBe("variable.other.constant" + S);
    expect(leaf(code, "0x10")).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "Promise")).toBe("storage.type.generic" + S);
    expect(leaf(code, "Node", 1)).toBe("entity.name.type" + S);
    expect(leaf(code, "load")).toBe("entity.name.function" + S);
    expect(leaf(code, "Opts")).toBe("entity.name.type" + S);
    expect(leaf(code, "o")).toBe("variable.parameter" + S);
    expect(leaf(code, "...", 0, false)).toBe("keyword.operator.variadic" + S);
    expect(leaf(code, "rest")).toBe("variable.parameter" + S);
    expect(leaf(code, "item")).toBe("entity.name.function" + S);
    expect(leaf(code, "index")).toBe("variable.parameter" + S);
    expect(leaf(code, "typedef")).toBe("storage.type" + S);
    expect(leaf(code, "Clamp")).toBe("entity.other.attribute-name" + S);
  });

  it("literals and comments", () => {
    const code =
      "// line\n/* block */\nconst double A = -1.5e-3;\nconst float B = -Infinity;\nconst long C = 017;\nconst boolean D = true;\n";
    expect(leaf(code, " line", 0, false)).toBe("comment.line.double-slash" + S);
    expect(leaf(code, " block ", 0, false)).toBe("comment.block" + S);
    expect(leaf(code, "-1.5e-3", 0, false)).toBe("constant.numeric.decimal" + S);
    expect(leaf(code, "-Infinity", 0, false)).toBe("constant.language.numeric" + S);
    expect(leaf(code, "017")).toBe("constant.numeric.integer" + S);
    expect(leaf(code, "true")).toBe("constant.language.boolean" + S);
  });

  coversFixture("web-idl", "web-idl/dom.webidl");
});

linearTime("web-idl", {
  "a long member line": "attribute (A or B)? c; Promise<D> e(long f, G... h); ",
  "nested generics": "sequence<record<DOMString, ",
  "nested attributes": "[A=(B, C), D(E f), ",
  "unclosed strings": 'enum E { "a ',
  lines: "  readonly attribute DOMString name; // c\n",
});
