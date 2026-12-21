// Opal's own Ada grammar (src/textmate/grammars-src/ada.tmLanguage.json, compiled by
// scripts/textmate/gen-local.ts) on the engine: the scopes of representative constructs, and linear
// time on long and repetitive input.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import ada from "../../src/textmate/grammars/ada";

const reg = new Registry([ada]);
const run = (code: string) => {
  const out = new Emitter("source.ada");
  tokenize(reg, "source.ada", code, out);
  return out.tokens;
};
/** The scopes (root left out) of the `nth` occurrence of `text` in `code`, which must be one token. */
function scopeOf(code: string, text: string, nth = 0): string {
  // (a word only where it is a whole word)
  const word = (i: number) => i >= 0 && i < code.length && /\w/.test(code[i]!);
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    do at = code.indexOf(text, at + 1);
    while (
      at >= 0 &&
      ((/^\w/.test(text) && word(at - 1)) || (/\w$/.test(text) && word(at + text.length)))
    );
    if (at < 0) throw new Error(`no ${text}`);
  }
  let pos = 0;
  for (const t of run(code)) {
    if (pos <= at && at < pos + t.content.length) {
      expect(t.content.trim(), `token at ${JSON.stringify(text)}`).toBe(text);
      return t.scopes.split(" ").slice(1).join(" ");
    }
    pos += t.content.length;
  }
  throw new Error("not covered");
}
const last = (s: string) => s.split(" ").pop();

describe("ada grammar: scopes", () => {
  it("comments and strings", () => {
    const code = 'X := "a ""b"" -- c"; -- note\n';
    expect(scopeOf(code, "-- note".slice(3))).toBe("comment.line.double-dash.ada");
    expect(scopeOf(code, "--", 1)).toBe(
      "comment.line.double-dash.ada punctuation.definition.comment.ada",
    );
    expect(last(scopeOf(code, '""'))).toBe("constant.character.escape.ada");
    expect(scopeOf(code, "-- c")).toBe("string.quoted.double.ada");
  });

  it("character literals and attribute ticks", () => {
    const code = "C := 'x'; T := '''; N := Items'Length + Character'Pos ('a');\nQ := T'('b');";
    expect(scopeOf(code, "x")).toBe("string.quoted.single.ada");
    expect(scopeOf(code, "'", 2)).toBe(
      "string.quoted.single.ada punctuation.definition.string.begin.ada",
    );
    expect(scopeOf(code, "Length")).toBe("entity.other.attribute-name.ada");
    expect(scopeOf(code, "Pos")).toBe("entity.other.attribute-name.ada");
    expect(scopeOf(code, "a")).toBe("string.quoted.single.ada");
    expect(scopeOf(code, "b")).toBe("string.quoted.single.ada");
  });

  it("numbers", () => {
    const code = "A := 1_000; B := 3.14E-2; C := 16#FF#; D := 2#1.1#E4; R := 1 .. 10;";
    expect(scopeOf(code, "1_000")).toBe("constant.numeric.integer.decimal.ada");
    expect(scopeOf(code, "3.14E-2")).toBe("constant.numeric.float.decimal.ada");
    expect(scopeOf(code, "16")).toBe("constant.numeric.based.ada");
    expect(scopeOf(code, "FF")).toBe("constant.numeric.based.ada");
    expect(scopeOf(code, "E4")).toBe("constant.numeric.based.ada");
    expect(scopeOf(code, "10")).toBe("constant.numeric.integer.decimal.ada");
    expect(scopeOf(code, "..")).toBe("keyword.operator.range.ada");
  });

  it("keywords, case-insensitive", () => {
    const code = "IF X THEN null; ElsIf Y and then not Z then Begin_Loop; end if;";
    expect(scopeOf(code, "IF")).toBe("keyword.control.ada");
    expect(scopeOf(code, "ElsIf")).toBe("keyword.control.ada");
    expect(scopeOf(code, "null")).toBe("constant.language.null.ada");
    expect(scopeOf(code, "and")).toBe("keyword.operator.logical.ada");
    expect(scopeOf(code, "Begin_Loop")).not.toContain("keyword");
  });

  it("context clauses and packages", () => {
    const code = "with Ada.Text_IO; use Ada.Text_IO;\npackage body Shapes is\nend Shapes;\n";
    expect(scopeOf(code, "with")).toBe("keyword.control.import.ada");
    expect(scopeOf(code, "Text_IO")).toBe("entity.name.namespace.ada");
    expect(scopeOf(code, "use")).toBe("keyword.control.import.ada");
    expect(scopeOf(code, "body")).toBe("storage.type.package.ada");
    expect(scopeOf(code, "Shapes")).toBe("entity.name.namespace.ada");
    expect(scopeOf(code, "Shapes", 1)).toBe("entity.name.function.ada");
  });

  it("subprograms: names, parameters and their modes, return types", () => {
    const code =
      "overriding procedure Draw (S : in out Circle; C : not null access Surface'Class) is\n" +
      'function "+" (L, R : Vector) return Vector;\n' +
      "function Area\n  (S : Circle)\n  return Float with Inline;\n";
    expect(scopeOf(code, "overriding")).toBe("meta.function.ada storage.modifier.ada");
    expect(scopeOf(code, "procedure")).toBe("meta.function.ada storage.type.function.ada");
    expect(scopeOf(code, "Draw")).toBe("meta.function.ada entity.name.function.ada");
    expect(last(scopeOf(code, "S"))).toBe("variable.parameter.ada");
    expect(last(scopeOf(code, "out"))).toBe("storage.modifier.ada");
    expect(last(scopeOf(code, "Circle"))).toBe("entity.name.type.ada");
    expect(last(scopeOf(code, "access"))).toBe("storage.modifier.ada");
    expect(last(scopeOf(code, "Surface"))).toBe("entity.name.type.ada");
    expect(last(scopeOf(code, "Class"))).toBe("entity.other.attribute-name.ada");
    expect(last(scopeOf(code, '"+"'))).toBe("entity.name.function.ada");
    expect(last(scopeOf(code, "R"))).toBe("variable.parameter.ada");
    expect(last(scopeOf(code, "Vector", 1))).toBe("entity.name.type.ada");
    expect(last(scopeOf(code, "Area"))).toBe("entity.name.function.ada");
    expect(last(scopeOf(code, "S", 1))).toBe("variable.parameter.ada");
    expect(last(scopeOf(code, "Float"))).toBe("entity.name.type.ada");
    expect(scopeOf(code, "Inline")).toBe("entity.other.attribute-name.aspect.ada");
  });

  it("types, subtypes, objects", () => {
    const code =
      "type Node_Access is access all Node;\nsubtype Index is Positive range 1 .. 9;\n" +
      "type Shape is abstract tagged record\n   X, Y : Float := 0.0;\nend record;\n" +
      "Max : constant Natural := 10;\n";
    expect(scopeOf(code, "Node_Access")).toBe("entity.name.type.ada");
    expect(scopeOf(code, "Node")).toBe("entity.name.type.ada");
    expect(scopeOf(code, "Index")).toBe("entity.name.type.ada");
    expect(scopeOf(code, "Positive")).toBe("entity.name.type.ada");
    expect(scopeOf(code, "tagged")).toBe("storage.modifier.ada");
    expect(scopeOf(code, "X")).toBe("variable.other.declaration.ada");
    expect(scopeOf(code, "Float")).toBe("entity.name.type.ada");
    expect(scopeOf(code, "Max")).toBe("variable.other.declaration.ada");
    expect(scopeOf(code, "constant")).toBe("storage.modifier.ada");
    expect(scopeOf(code, "Natural")).toBe("entity.name.type.ada");
  });

  it("calls, named associations, labels, pragmas, generics", () => {
    const code =
      "Put_Line (Item => Integer'Image (N));\nReset;\nOuter : loop\n   exit Outer when Done;\n" +
      "end loop Outer;\n<<Retry>> goto Retry;\npragma Assert (N > 0);\n" +
      "procedure Free is new Ada.Unchecked_Deallocation (Node, Node_Access);\nraise Program_Error;\n";
    expect(scopeOf(code, "Put_Line")).toBe("entity.name.function.call.ada");
    expect(scopeOf(code, "Item")).toBe("variable.parameter.ada");
    expect(scopeOf(code, "Reset")).toBe("entity.name.function.call.ada");
    expect(scopeOf(code, "Outer")).toBe("entity.name.label.ada");
    expect(scopeOf(code, "Outer", 1)).toBe("entity.name.label.ada");
    expect(scopeOf(code, "Outer", 2)).toBe("entity.name.label.ada");
    expect(scopeOf(code, "Retry")).toBe("entity.name.label.ada");
    expect(scopeOf(code, "Assert")).toBe("support.function.pragma.ada");
    expect(scopeOf(code, "Free")).toBe("entity.name.function.ada");
    expect(scopeOf(code, "Unchecked_Deallocation")).toBe("entity.name.function.ada");
    expect(scopeOf(code, "Program_Error")).toBe("entity.name.type.exception.ada");
  });

  it("the test text: every character covered, no rule left open at the end", () => {
    const file = path.join(import.meta.dirname, "fixtures/ada/features.adb");
    const code = fs.readFileSync(file, "utf8");
    const tokens = run(code);
    expect(tokens.map((t) => t.content).join("")).toBe(code);
    expect(tokens.at(-2)!.scopes).toBe("source.ada punctuation.terminator.ada");
  });
});

const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("ada grammar: linear time", () => {
  const CASES: Record<string, string> = {
    "a long list of names": "Alpha, ",
    "a long declaration list": "A, B, C : ",
    "nested parentheses": "F (A => (B, ",
    "dotted names": "Ada.Text_IO.",
    "attribute ticks": "X'First'",
    "character literals and ticks": "'a''b'",
    "unclosed strings, lines": 'X := "abc\n',
    "statements, lines": "   Count := Count + 1; -- step\n",
    "keyword soup": "end if loop record is new ",
  };
  for (const [name, unit] of Object.entries(CASES))
    it(name, () => {
      const small = unit.repeat(Math.ceil(20_000 / unit.length));
      const large = unit.repeat(Math.ceil(80_000 / unit.length));
      run(small);
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 5; i++) {
        a = Math.min(
          a,
          cpu(() => run(small)),
        );
        b = Math.min(
          b,
          cpu(() => run(large)),
        );
      }
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    });
});
