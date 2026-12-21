// Opal's own Dhall grammar (src/textmate/grammars-src/dhall.tmLanguage.json): scopes of
// representative expressions, the test text (fixtures/dhall/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./hand-grammar";

const S = ".dhall";
const { leaf, scopeOf } = await grammarHelpers("dhall");

describe("dhall grammar: scopes", () => {
  it("let, lambdas, records, unions, builtins", () => {
    const code =
      'let f = λ(x : Natural) → Natural/show x\nlet g = \\(y : Text) -> y\nlet r = { name = "a", `max-n` : Optional Natural }\nlet U = < A | B : Bool >\nin  ∀(a : Type) → merge { A = 1 } u // r with name = None Natural\n';
    expect(leaf(code, "let")).toBe("keyword.other" + S);
    expect(leaf(code, "λ", 0, false)).toBe("keyword.operator.lambda" + S);
    expect(leaf(code, "x")).toBe("variable.parameter" + S);
    expect(leaf(code, "Natural")).toBe("support.type.builtin" + S);
    expect(leaf(code, "→", 0, false)).toBe("keyword.operator.arrow" + S);
    expect(leaf(code, "Natural/show", 0, false)).toBe("support.function.builtin" + S);
    expect(leaf(code, "\\", 0, false)).toBe("keyword.operator.lambda" + S);
    expect(leaf(code, "y")).toBe("variable.parameter" + S);
    expect(leaf(code, "->", 0, false)).toBe("keyword.operator.arrow" + S);
    expect(leaf(code, "name")).toBe("variable.other.member" + S);
    expect(leaf(code, "max-n", 0, false)).toBe("variable.other.quoted" + S);
    expect(leaf(code, "U")).toBe("entity.name.type" + S);
    expect(leaf(code, "|", 0, false)).toBe("punctuation.separator.alternative" + S);
    expect(leaf(code, "∀", 0, false)).toBe("keyword.other.forall" + S);
    expect(leaf(code, "a", 1)).toBe("variable.parameter" + S);
    expect(leaf(code, "merge")).toBe("keyword.other" + S);
    expect(leaf(code, "//", 0, false)).toBe("keyword.operator.prefer" + S);
    expect(leaf(code, "with")).toBe("keyword.other" + S);
    expect(leaf(code, "None")).toBe("support.function.builtin" + S);
  });

  it("text: escapes, interpolation, multi-line", () => {
    const code =
      "let t = \"a \\\"b\\\" ${x} \\u00e9\"\nlet m =\n  ''\n  say ''${no} '''\n  ${Natural/show 1}\n  ''\nin t\n";
    expect(leaf(code, '\\"', 0, false)).toBe("constant.character.escape" + S);
    expect(leaf(code, "${", 0, false)).toBe("punctuation.section.interpolation.begin" + S);
    expect(scopeOf(code, "x")).toContain("meta.embedded.interpolation" + S);
    expect(leaf(code, "\\u00e9", 0, false)).toBe("constant.character.escape" + S);
    expect(leaf(code, "''${", 0, false)).toBe("constant.character.escape" + S);
    expect(leaf(code, "no}", 0, false)).toBe("string.quoted.single.block" + S);
    expect(leaf(code, "'''", 0, false)).toBe("constant.character.escape" + S);
    expect(leaf(code, "Natural/show", 0, false)).toBe("support.function.builtin" + S);
    expect(leaf(code, "in")).toBe("keyword.other" + S);
  });

  it("imports, literals, comments", () => {
    const code =
      "-- line\n{- block {- nested -} still -}\nlet a = https://example.com/a.dhall sha256:" +
      "0".repeat(64) +
      "\nlet b = ./b.dhall ? ../c.dhall ? ~/d.dhall ? env:HOME as Text\nlet n = [ +1, -2, 0x1F, 1.5e3, -Infinity, 2024-01-31, 12:00:00, True ]\nin n\n";
    expect(leaf(code, " line", 0, false)).toBe("comment.line.double-dash" + S);
    expect(leaf(code, " still ", 0, false)).toBe("comment.block" + S);
    expect(leaf(code, "https://example.com/a.dhall", 0, false)).toBe(
      "markup.underline.link.import" + S,
    );
    expect(leaf(code, "sha256")).toBe("support.function.hash" + S);
    expect(leaf(code, "./b.dhall", 0, false)).toBe("string.unquoted.path.import" + S);
    expect(leaf(code, "../c.dhall", 0, false)).toBe("string.unquoted.path.import" + S);
    expect(leaf(code, "~/d.dhall", 0, false)).toBe("string.unquoted.path.import" + S);
    expect(leaf(code, "env")).toBe("support.function.env" + S);
    expect(leaf(code, "HOME")).toBe("variable.other.env" + S);
    expect(leaf(code, "as")).toBe("keyword.other" + S);
    expect(leaf(code, "+1", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "0x1F")).toBe("constant.numeric" + S);
    expect(leaf(code, "-Infinity", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "2024-01-31", 0, false)).toBe("constant.other.date" + S);
    expect(leaf(code, "12:00:00", 0, false)).toBe("constant.other.time" + S);
    expect(leaf(code, "True")).toBe("constant.language.boolean" + S);
  });

  coversFixture("dhall", "dhall/config.dhall");
});

linearTime("dhall", {
  "a long expression": 'f (g x) // { a = 1, b = "c" } ⫽ ',
  "nested records": "{ a = { b = [ ",
  "nested comments": "{- a {- b ",
  "unclosed interpolation": '"a ${ x ++ "',
  lines: "let x = λ(a : Natural) → a + 1 -- c\n",
});
