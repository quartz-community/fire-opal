// Opal's own grammars for Naninovel scripts, KuMir, Keyman and IchigoJam BASIC
// (src/textmate/grammars-src/{naniscript,kumir,keyman,ichigojam}.tmLanguage.json): scopes of
// representative code, the test texts (fixtures/<id>/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("naniscript grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("nani");
  const S = ".naniscript";
  it("commands, parameters, generic text, expressions", () => {
    const code =
      '; a comment\n# Start\n@char Kohaku.Happy pos:0.25,-0.75 look:right wait:true\nKohaku: Hello[wait 1] it\'s {Random("a", name)} \\{x\\}.\n@goto .End if:"{score} > 2"\n>Key some value\n';
    expect(leaf(code, "a comment", 0, false)).toBe("comment.line.semicolon" + S);
    expect(leaf(code, "Start")).toBe("entity.name.label" + S);
    expect(leaf(code, "char")).toBe("entity.name.function.command" + S);
    expect(leaf(code, "Kohaku.Happy", 0, false)).toBe("string.unquoted.value" + S);
    expect(leaf(code, "pos")).toBe("variable.parameter" + S);
    expect(leaf(code, "-0.75", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "right")).toBe("string.unquoted.value" + S);
    expect(leaf(code, "true")).toBe("constant.language.boolean" + S);
    expect(leaf(code, "Kohaku", 1)).toBe("entity.name.tag.author" + S);
    expect(scopeOf(code, "Hello")).not.toContain("string");
    expect(leaf(code, "wait", 1)).toBe("entity.name.function.command" + S);
    expect(leaf(code, "Random")).toBe("support.function" + S);
    expect(leaf(code, "name")).toBe("variable.other" + S);
    expect(leaf(code, "\\{", 0, false)).toBe("constant.character.escape" + S);
    expect(leaf(code, "score")).toBe("variable.other" + S);
    expect(scopeOf(code, "score")).toContain("string.quoted.double" + S);
    expect(leaf(code, "Key")).toBe("entity.name.constant.define" + S);
  });
  coversFixture("naniscript", "naniscript/intro.nani");
});

describe("kumir grammar: scopes", () => {
  const { leaf } = grammarHelpers("kum");
  const S = ".kumir";
  it("algorithms, keywords, names with spaces", () => {
    const code =
      'алг цел сумма квадратов(арг цел n, рез вещтаб t[1:n])\nнач\n  знач := 0 | заметка\n  нц для i от 1 до n\n    если mod(i, 2) = 0 и не готово то вывод "да", нс все\n  кц при x >= $FF\nкон\n';
    expect(leaf(code, "алг")).toBe("storage.type.function" + S);
    expect(leaf(code, "цел")).toBe("storage.type" + S);
    expect(leaf(code, "сумма квадратов", 0, false)).toBe("entity.name.function" + S);
    expect(leaf(code, "арг")).toBe("storage.modifier" + S);
    expect(leaf(code, "n")).toBe("variable.parameter" + S);
    expect(leaf(code, "вещтаб")).toBe("storage.type" + S);
    expect(leaf(code, "нач")).toBe("keyword.other" + S);
    expect(leaf(code, "знач")).toBe("variable.language" + S);
    expect(leaf(code, ":=", 0, false)).toBe("keyword.operator.assignment" + S);
    expect(leaf(code, "заметка")).toBe("comment.line.vertical-line" + S);
    expect(leaf(code, "нц")).toBe("keyword.control" + S);
    expect(leaf(code, "i", 0)).toBe("variable.other" + S);
    expect(leaf(code, "mod")).toBe("entity.name.function" + S);
    expect(leaf(code, "и", 1, false)).toBe("keyword.operator.logical" + S);
    expect(leaf(code, '"да"', 0, false)).toBe("string.quoted.double" + S);
    expect(leaf(code, "кц при", 0, false)).toBe("keyword.control" + S);
    expect(leaf(code, "$FF", 0, false)).toBe("constant.numeric.hex" + S);
  });
  coversFixture("kumir", "kumir/squares.kum");
});

describe("keyman grammar: scopes", () => {
  const { leaf } = grammarHelpers("keyman");
  const S = ".keyman";
  it("stores, rules, virtual keys", () => {
    const code =
      "c a comment\nstore(&NAME) 'Sample'\nbegin Unicode > use(main)\ngroup(main) using keys\nany(vowels) + [SHIFT K_A] > index(accented, 1) c trailing\n$keymanweb: + 'a' > U+00C4 d241\nNAME \"Old header\"\n";
    expect(leaf(code, "a comment", 0, false)).toBe("comment.line" + S);
    expect(leaf(code, "store")).toBe("support.function" + S);
    expect(leaf(code, "NAME")).toBe("variable.other.store" + S);
    expect(leaf(code, "Sample")).toBe("string.quoted.single" + S);
    expect(leaf(code, "begin")).toBe("keyword.control" + S);
    expect(leaf(code, "main", 1)).toBe("entity.name.section.group" + S);
    expect(leaf(code, "using keys", 0, false)).toBe("keyword.control" + S);
    expect(leaf(code, "vowels")).toBe("variable.other.store" + S);
    expect(leaf(code, "SHIFT")).toBe("storage.modifier.key" + S);
    expect(leaf(code, "K_A")).toBe("support.constant.key" + S);
    expect(leaf(code, "trailing", 0, false)).toBe("comment.line" + S);
    expect(leaf(code, "keymanweb")).toBe("entity.other.attribute-name.target" + S);
    expect(leaf(code, "U+00C4", 0, false)).toBe("constant.character.unicode" + S);
    expect(leaf(code, "d241")).toBe("constant.numeric" + S);
    expect(leaf(code, "NAME", 1)).toBe("keyword.other.header" + S);
  });
  coversFixture("keyman", "keyman/sample.kmn");
});

describe("ichigojam grammar: scopes", () => {
  const { leaf } = grammarHelpers("ichigojam");
  const S = ".ichigojam";
  it("line numbers, statements, labels", () => {
    const code =
      '10 \' comment\n20 CLS:PRINT "HI";STR$(A)\n30 IF BTN() AND A<>#1F THEN GOTO @LOOP ELSE END\n40 @LOOP REM rest\n50 A=`101+RND(3)\n';
    expect(leaf(code, "10")).toBe("constant.numeric.line-number" + S);
    expect(leaf(code, "comment")).toBe("comment.line.quote" + S);
    expect(leaf(code, "CLS")).toBe("keyword.other.command" + S);
    expect(leaf(code, "HI")).toBe("string.quoted.double" + S);
    expect(leaf(code, "STR$", 0, false)).toBe("support.function" + S);
    expect(leaf(code, "IF")).toBe("keyword.control" + S);
    expect(leaf(code, "AND")).toBe("keyword.operator.logical" + S);
    expect(leaf(code, "#1F", 0, false)).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "LOOP")).toBe("entity.name.label" + S);
    expect(leaf(code, "rest")).toBe("comment.line.rem" + S);
    expect(leaf(code, "`101", 0, false)).toBe("constant.numeric.binary" + S);
  });
  coversFixture("ichigojam", "ichigojam/blink.bas");
});

linearTime("naniscript", {
  "commands, lines": '@char Kohaku.Happy pos:0.25,-0.75 text:"a {b}"\n',
  "generic text": "Kohaku: Hello[wait 1] {a + b} \\{ ",
  "unclosed expressions": '{a + Random(1, "b") ',
});
linearTime("kumir", {
  "statements, lines": 'нц для i от 1 до n | c\n  знач := знач + f(i) * "s"\nкц\n',
  "names with spaces": "длинное имя ",
  "algorithm headers": "алг цел f(арг цел a, ",
});
linearTime("keyman", {
  "rules, lines": "any(v) + [SHIFT K_A] > index(a, 1) c x\n",
  modifiers: "[SHIFT CTRL ",
  stores: "store(&NAME) 'x' ",
});
linearTime("ichigojam", {
  "statements, lines": '10 IF A<>#1F THEN PRINT "X":GOTO @L\n',
  statements: "LED 1:WAIT 30:",
});
