// Opal's own grammars for MEL, PARI/GP, Pure and Concurnas (src/textmate/grammars-src/{mel,
// parigp,pure,concurnas}.tmLanguage.json): scopes of representative code, the test texts
// (fixtures/<id>/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("mel grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("mel");
  const S = ".mel";
  it("procedures, commands, flags, substitutions", () => {
    const code =
      'global proc string[] renameAll(string $prefix, int $n) { }\nstring $sel[] = `ls -selection`;\ncurrentUnit -time ntsc; // units\nvector $v = <<1, 2.5, 0x1F>>;\nif ($n >= 2 && true) print("n=" + $n + "\\n");\n';
    expect(leaf(code, "global")).toBe("storage.modifier" + S);
    expect(leaf(code, "proc")).toBe("storage.type.function" + S);
    expect(leaf(code, "string")).toBe("storage.type" + S);
    expect(leaf(code, "renameAll")).toBe("entity.name.function" + S);
    expect(leaf(code, "prefix")).toBe("variable.parameter" + S);
    expect(leaf(code, "sel")).toBe("variable.other" + S);
    expect(leaf(code, "ls")).toBe("entity.name.function.command" + S);
    expect(scopeOf(code, "ls")).toContain("meta.embedded.command" + S);
    expect(leaf(code, "selection")).toBe("variable.parameter.flag" + S);
    expect(leaf(code, "currentUnit")).toBe("entity.name.function.command" + S);
    expect(leaf(code, "units")).toBe("comment.line.double-slash" + S);
    expect(leaf(code, "<<", 0, false)).toBe("punctuation.definition.vector" + S);
    expect(leaf(code, "2.5", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "0x1F")).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "if")).toBe("keyword.control" + S);
    expect(leaf(code, "true")).toBe("constant.language.boolean" + S);
    expect(leaf(code, "print")).toBe("entity.name.function" + S);
    expect(leaf(code, "\\n", 0, false)).toBe("constant.character.escape" + S);
  });
  coversFixture("mel", "mel/rename.mel");
});

describe("parigp grammar: scopes", () => {
  const { leaf } = grammarHelpers("parigp");
  const S = ".parigp";
  it("definitions, closures, built-ins, history", () => {
    const code =
      '\\\\ comment\n\\p 50\nf(x, k = 2) = my(s = 0); forprime(p = 2, x, s += p^k); s;\nsq = t -> t^2;\nv = vector(5, i, sq(i)) * Pi;\nE.disc + %3 + 1.5e-3 + n % 2;\n/* block */ print("a\\n");\n';
    expect(leaf(code, "comment")).toBe("comment.line.double-slash" + S);
    expect(leaf(code, "\\p", 0, false)).toBe("keyword.other.metacommand" + S);
    expect(leaf(code, "f")).toBe("entity.name.function" + S);
    expect(leaf(code, "x")).toBe("variable.parameter" + S);
    expect(leaf(code, "k")).toBe("variable.parameter" + S);
    expect(leaf(code, "my")).toBe("storage.modifier" + S);
    expect(leaf(code, "forprime")).toBe("keyword.control" + S);
    expect(leaf(code, "t")).toBe("variable.parameter" + S);
    expect(leaf(code, "->", 0, false)).toBe("keyword.operator.closure" + S);
    expect(leaf(code, "vector")).toBe("support.function" + S);
    expect(leaf(code, "sq", 1)).toBe("entity.name.function" + S);
    expect(leaf(code, "Pi")).toBe("constant.language" + S);
    expect(leaf(code, "disc")).toBe("variable.other.member" + S);
    expect(leaf(code, "%3", 0, false)).toBe("variable.language.history" + S);
    expect(leaf(code, "1.5e-3", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "%", 1, false)).toBe("keyword.operator.arithmetic" + S);
    expect(leaf(code, "block")).toBe("comment.block" + S);
  });
  coversFixture("parigp", "parigp/primes.gp");
});

describe("pure grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("pure");
  const S = ".pure";
  it("equations, keywords, type tags, inline C", () => {
    const code =
      'using system;\nfact n::int = if n>0 then n*fact (n-1) else 1;\nlet xs = map (\\x -> x*x) (1..10) when y = 4711L end;\ninfixl 2000 ^^ ;\nx = __show__ (0xff div 2) "a\\n";\n%< -*- C++ -*-\nint sq(int x) { return x*x; }\n%>\nshow fact\n';
    expect(leaf(code, "using")).toBe("storage.type" + S);
    expect(leaf(code, "fact")).toBe("entity.name.function" + S);
    expect(leaf(code, "int")).toBe("entity.name.type" + S);
    expect(leaf(code, "if")).toBe("keyword.control" + S);
    expect(leaf(code, "let")).toBe("storage.type" + S);
    expect(leaf(code, "map")).toBe("support.function" + S);
    expect(leaf(code, "\\", 0, false)).toBe("keyword.operator" + S);
    expect(leaf(code, "4711L")).toBe("constant.numeric" + S);
    expect(leaf(code, "infixl")).toBe("storage.modifier.fixity" + S);
    expect(leaf(code, "__show__")).toBe("support.function.builtin" + S);
    expect(leaf(code, "0xff")).toBe("constant.numeric.hex" + S);
    expect(leaf(code, "div")).toBe("keyword.operator.word" + S);
    expect(scopeOf(code, "sq")).toContain("source.cpp");
    expect(leaf(code, "show")).toBe("keyword.other.command" + S);
  });
  coversFixture("pure", "pure/queens.pure");
});

describe("concurnas grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("conc");
  const S = ".concurnas";
  it("functions, classes, strings, language extensions", () => {
    const code =
      'class Point(x int, y int)\ndef dist(other Point, k int = 2) double { return 0.5 }\n@Deprecated\nval s = "hello {name}"\np = r"\\d+"\nres = SimpleLisp||(+ 1 2)||\nmask = 0x0F band 0b0000_1011 // bits\nif (a and not b) { c.inc(123_456L) }\n';
    expect(leaf(code, "class")).toBe("storage.type" + S);
    expect(leaf(code, "Point")).toBe("entity.name.type" + S);
    expect(leaf(code, "dist")).toBe("entity.name.function" + S);
    expect(leaf(code, "other")).toBe("variable.parameter" + S);
    expect(leaf(code, "Point", 1)).toBe("entity.name.type" + S);
    expect(leaf(code, "k")).toBe("variable.parameter" + S);
    expect(leaf(code, "return")).toBe("keyword.control" + S);
    expect(leaf(code, "Deprecated")).toBe("storage.type.annotation" + S);
    expect(leaf(code, "val")).toBe("storage.type" + S);
    expect(leaf(code, "hello")).toBe("string.quoted.double" + S);
    expect(scopeOf(code, "name")).toContain("meta.interpolation" + S);
    expect(leaf(code, "\\d", 0, false)).toBe("constant.character.escape" + S);
    expect(scopeOf(code, "\\d", 0, false)).toContain("string.regexp" + S);
    expect(leaf(code, "SimpleLisp")).toBe("entity.name.type.langext" + S);
    expect(leaf(code, "(+ 1 2)", 0, false)).toBe("string.unquoted.langext" + S);
    expect(leaf(code, "band")).toBe("keyword.operator.word" + S);
    expect(leaf(code, "0b0000_1011")).toBe("constant.numeric.binary" + S);
    expect(leaf(code, "inc")).toBe("entity.name.function.call" + S);
    expect(leaf(code, "123_456L")).toBe("constant.numeric" + S);
  });
  coversFixture("concurnas", "concurnas/actors.conc");
});

linearTime("mel", {
  "commands, lines": 'setAttr -type "string" $node.notes `ls -sl`; // x\n',
  "unclosed substitutions": "`ls -sl ",
  "procedure headers": "global proc int f(int $a, ",
});
linearTime("parigp", {
  "statements, lines": 'f(x) = my(s); forprime(p = 2, x, s += p); print("s"); \\\\ c\n',
  "unclosed comments": "/* a ",
  closures: "(a, b) -> ",
});
linearTime("pure", {
  "equations, lines": 'f x::int = if x>0 then g (x-1) else "a\\n"; // c\n',
  "unclosed inline code": "%< -*- C -*- int x; ",
  operators: "+-*/<>=",
});
linearTime("concurnas", {
  "statements, lines": 'def f(a int, b String) { x = "v{a}" + r"\\d" }\n',
  "unclosed interpolation": '"{a ',
  "language extensions": "Lisp||(a) ",
});
