// Opal's own AutoHotkey v2 grammar (src/textmate/grammars-src/ahk2.tmLanguage.json, compiled by
// scripts/textmate/gen-local.ts): the scopes it gives v2's syntax, and linear time on long and
// unclosed input.
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import grammar from "../../src/textmate/grammars/ahk2";

const reg = new Registry([grammar]);
const ROOT = "source.ahk2";

/** The scopes (root left out) at the start of the `n`th occurrence of `needle` in `code`. */
function scopeOf(code: string, needle: string, n = 0): string {
  let at = -1;
  for (let i = 0; i <= n; i++) at = code.indexOf(needle, at + 1);
  if (at < 0) throw new Error(`no ${needle}`);
  const out = new Emitter(ROOT);
  tokenize(reg, ROOT, code, out);
  let p = 0;
  for (const t of out.tokens) {
    if (at >= p && at < p + t.content.length) return t.scopes.split(" ").slice(1).join(" ");
    p += t.content.length;
  }
  throw new Error("not reached");
}
const last = (code: string, needle: string, n = 0) => scopeOf(code, needle, n).split(" ").pop();

describe("ahk2 grammar", () => {
  it("comments and directives", () => {
    const code = [
      "﻿#Requires AutoHotkey v2.0",
      "#SingleInstance Force",
      "#Include <JSON>  ; library",
      "x := 1 ; trailing",
      "y := a;b",
      "/*",
      'MsgBox "hidden"',
      "*/",
      "#HotIf WinActive('ahk_class Notepad')",
      ";@Ahk2Exe-SetVersion 1.0",
    ].join("\n");
    expect(last(code, "#Requires")).toBe("keyword.control.directive.ahk2");
    expect(last(code, "AutoHotkey v2.0")).toBe("string.unquoted.include.ahk2");
    expect(last(code, "#SingleInstance")).toBe("keyword.control.directive.ahk2");
    expect(last(code, "<JSON>")).toBe("string.unquoted.include.ahk2");
    expect(last(code, "library")).toBe("comment.line.semicolon.ahk2");
    expect(last(code, "trailing")).toBe("comment.line.semicolon.ahk2");
    // a ; with no space before it isn't a comment
    expect(last(code, "b\n")).toBe("variable.other.readwrite.ahk2");
    expect(last(code, "hidden")).toBe("comment.block.ahk2");
    expect(last(code, "WinActive")).toBe("support.function.builtin.ahk2");
    expect(last(code, "@Ahk2Exe")).toBe("keyword.control.directive.compiler.ahk2");
  });

  it("strings, escapes, numbers, constants, built-in variables", () => {
    const code = "s := \"a`tb `\" c\" . 'it''s' n := 0xFF + 1.5e3 b := true v := A_ScriptDir";
    expect(last(code, "`t")).toBe("constant.character.escape.ahk2");
    expect(last(code, '`"')).toBe("constant.character.escape.ahk2");
    expect(last(code, " c")).toBe("string.quoted.double.ahk2");
    expect(last(code, "it")).toBe("string.quoted.single.ahk2");
    expect(last(code, ". '")).toBe("keyword.operator.concatenation.ahk2");
    expect(last(code, "0xFF")).toBe("constant.numeric.hex.ahk2");
    expect(last(code, "1.5e3")).toBe("constant.numeric.decimal.ahk2");
    expect(last(code, "true")).toBe("constant.language.boolean.ahk2");
    expect(last(code, "A_ScriptDir")).toBe("variable.language.builtin.ahk2");
    expect(last(code, ":=")).toBe("keyword.operator.assignment.ahk2");
  });

  it("continuation sections", () => {
    const code = [
      'q := "',
      "(",
      'SELECT "quoted" FROM t',
      ')"',
      "x := 1",
      "y :=",
      "( Join",
      '"a" b',
      ")",
    ].join("\n");
    expect(last(code, "SELECT")).toBe("string.quoted.double.ahk2");
    expect(last(code, "quoted")).toBe("string.quoted.double.ahk2");
    expect(last(code, '"\nx')).toBe("punctuation.definition.string.end.ahk2");
    expect(last(code, "x :=")).toBe("variable.other.readwrite.ahk2");
    expect(last(code, "Join")).toBe("storage.modifier.continuation.ahk2");
    expect(last(code, '"a"')).toBe("punctuation.definition.string.begin.ahk2");
    expect(last(code, "b\n)")).toBe("variable.other.readwrite.ahk2");
  });

  it("hotkeys, hotstrings and labels", () => {
    const code = [
      '^!a::MsgBox "hi"',
      "~LButton & RButton::",
      "Numpad0 up::Send '{Enter}'",
      "::btw::by the way  ; note",
      ':X:now::MsgBox FormatTime(, "HH:mm")',
      "::sig::",
      "(",
      "Regards, Me",
      ")",
      "Retry:",
      "goto Retry",
    ].join("\n");
    expect(last(code, "^!a")).toBe("entity.name.function.hotkey.ahk2");
    expect(last(code, "::MsgBox")).toBe("punctuation.separator.hotkey.ahk2");
    expect(last(code, "~LButton")).toBe("entity.name.function.hotkey.ahk2");
    expect(last(code, "Numpad0 up")).toBe("entity.name.function.hotkey.ahk2");
    expect(last(code, "btw")).toBe("entity.name.function.hotstring.ahk2");
    expect(last(code, "by the way")).toBe("string.unquoted.hotstring.ahk2");
    expect(last(code, "note")).toBe("comment.line.semicolon.ahk2");
    expect(last(code, "X")).toBe("storage.modifier.hotstring.ahk2");
    expect(last(code, "FormatTime")).toBe("support.function.builtin.ahk2");
    expect(last(code, "Regards")).toBe("string.unquoted.hotstring.ahk2");
    expect(last(code, "Retry")).toBe("entity.name.label.ahk2");
    expect(last(code, "Retry", 1)).toBe("entity.name.label.ahk2");
  });

  it("functions, classes, properties", () => {
    const code = [
      'Greet(who, greeting := "Hi", &out?, rest*) {',
      "Square(x) => x * x",
      "class Dog extends Animal.Base {",
      "    static Count := 0",
      "    __New(name)",
      "    {",
      "        this.name := name",
      "        super.__New()",
      "    }",
      "    Name {",
      "        get => this._name",
      "        set => this._name := value",
      "    }",
      "    Item[index] => this.items[index]",
      "}",
      "result := Greet('you', , &o)",
      "MyFunc 1, 2",
      "obj := {width: 10, height: Max(1, 2)}",
    ].join("\n");
    expect(last(code, "Greet")).toBe("entity.name.function.ahk2");
    expect(last(code, "who")).toBe("variable.parameter.ahk2");
    expect(last(code, "greeting")).toBe("variable.parameter.ahk2");
    expect(last(code, '"Hi"')).toBe("punctuation.definition.string.begin.ahk2");
    expect(last(code, "&out")).toBe("storage.modifier.reference.ahk2");
    expect(last(code, "out")).toBe("variable.parameter.ahk2");
    expect(last(code, "rest")).toBe("variable.parameter.ahk2");
    expect(last(code, "*)")).toBe("keyword.operator.variadic.ahk2");
    expect(last(code, "Square")).toBe("entity.name.function.ahk2");
    expect(last(code, "=>")).toBe("storage.type.function.arrow.ahk2");
    expect(last(code, "class")).toBe("storage.type.class.ahk2");
    expect(last(code, "Dog")).toBe("entity.name.type.class.ahk2");
    expect(last(code, "extends")).toBe("storage.modifier.extends.ahk2");
    expect(last(code, "Animal.Base")).toBe("entity.other.inherited-class.ahk2");
    expect(last(code, "static")).toBe("storage.modifier.ahk2");
    expect(last(code, "__New")).toBe("entity.name.function.ahk2");
    expect(last(code, "name)")).toBe("variable.parameter.ahk2");
    expect(last(code, "this")).toBe("variable.language.this.ahk2");
    expect(last(code, "name :=")).toBe("variable.other.property.ahk2");
    expect(last(code, "super")).toBe("variable.language.this.ahk2");
    expect(last(code, "__New()")).toBe("entity.name.function.method.ahk2");
    expect(last(code, "Name {")).toBe("entity.name.function.property.ahk2");
    expect(last(code, "get")).toBe("storage.type.property.ahk2");
    expect(last(code, "set")).toBe("storage.type.property.ahk2");
    expect(last(code, "Item")).toBe("entity.name.function.property.ahk2");
    expect(last(code, "index]")).toBe("variable.parameter.ahk2");
    expect(last(code, "Greet(")).toBe("entity.name.function.ahk2");
    expect(last(code, "Greet(", 1)).toBe("entity.name.function.call.ahk2");
    expect(last(code, "&o")).toBe("storage.modifier.reference.ahk2");
    expect(last(code, "MyFunc")).toBe("entity.name.function.call.ahk2");
    expect(last(code, "width")).toBe("variable.other.property.key.ahk2");
    expect(last(code, "Max")).toBe("support.function.builtin.ahk2");
  });

  it("control flow and operators", () => {
    const code = [
      "Loop Files A_Desktop '\\*.txt', 'R'",
      "if (x = 2 && !IsSet(y)) or z is Integer",
      "    continue",
      "else if(a)",
      "for k, v in Map('a', 1)",
      "try Foo()",
      "catch ValueError as err",
      "switch n {",
      "    case 1, 2:",
      "    default:",
      "}",
      "x := y ? 1 : 2",
      "x ??= %name%",
    ].join("\n");
    expect(last(code, "Loop")).toBe("keyword.control.loop.ahk2");
    expect(last(code, "Files")).toBe("keyword.control.loop.ahk2");
    expect(last(code, "if (")).toBe("keyword.control.ahk2");
    expect(last(code, "&&")).toBe("keyword.operator.logical.ahk2");
    expect(last(code, "or")).toBe("keyword.operator.logical.ahk2");
    expect(last(code, "is")).toBe("keyword.operator.logical.ahk2");
    expect(last(code, "Integer")).toBe("support.class.builtin.ahk2");
    expect(last(code, "continue")).toBe("keyword.control.ahk2");
    expect(last(code, "if(")).toBe("keyword.control.ahk2");
    expect(last(code, "in ")).toBe("keyword.operator.logical.ahk2");
    expect(last(code, "Map")).toBe("support.class.builtin.ahk2");
    expect(last(code, "try")).toBe("keyword.control.ahk2");
    expect(last(code, "Foo")).toBe("entity.name.function.call.ahk2");
    expect(last(code, "as")).toBe("keyword.control.catch-as.ahk2");
    expect(last(code, "case")).toBe("keyword.control.ahk2");
    expect(last(code, ":\n    default")).toBe("punctuation.separator.case.ahk2");
    expect(last(code, "default")).toBe("keyword.control.ahk2");
    expect(last(code, "? 1")).toBe("keyword.operator.ternary.ahk2");
    expect(last(code, "??=")).toBe("keyword.operator.assignment.ahk2");
    expect(last(code, "%name")).toBe("punctuation.definition.variable.begin.ahk2");
    expect(scopeOf(code, "name%")).toBe("meta.dereference.ahk2 variable.other.readwrite.ahk2");
  });
});

describe("ahk2 grammar: linear time", () => {
  const cpu = (f: () => void) => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const CASES: Array<[string, string]> = [
    ["a long expression line", 'x := Foo(a, "b", [c, {d: e}]) . g.h(i) ? j : k '],
    ["unclosed brackets", "Foo(a, [b, (c "],
    ["definitions on one line", "F(a := G(b), c*) { "],
    ["many lines", 'F(a, b) {\n  MsgBox "x" ; y\n}\n^a::Send "z"\n::q::w\n'],
    ["unclosed strings and derefs", 'x := "a % b '],
  ];
  for (const [what, unit] of CASES)
    it(what, () => {
      const run = (code: string) => tokenize(reg, ROOT, code, new Emitter(ROOT));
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
