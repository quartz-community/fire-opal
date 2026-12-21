// The textmate mode for C, C++, Rust and Swift: scoped tokens give the code back whatever the
// input, a few scopes as Shiki's grammars give them, and linear time (long inputs, deep nesting).
// Colour parity with Shiki is measured by scripts/textmate/parity.ts.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { scopeTokenizerFor } from "../../src/index";
import { corpus } from "../parity/corpus";
import { randomText, rng } from "../parity/fuzz";
import { PIECES as C } from "../parity/c-pieces";
import { PIECES as CPP } from "../parity/cpp-pieces";
import { PIECES as RUST } from "../parity/rust-pieces";
import { PIECES as SWIFT } from "../parity/swift-pieces";

const LANGUAGES: Array<[string, readonly string[]]> = [
  ["c", C],
  ["cpp", CPP],
  ["rust", RUST],
  ["swift", SWIFT],
];

describe("scoped tokens give the code back", () => {
  for (const [lang, pieces] of LANGUAGES) {
    const tokenize = scopeTokenizerFor(lang)!;
    it(`${lang}: random code`, () => {
      const random = rng(11);
      for (let k = 0; k < 2000; k++) {
        const code = randomText(random, pieces, 40);
        expect(
          tokenize(code)
            .map((t) => t.content)
            .join(""),
        ).toBe(code);
      }
    });
    it(`${lang}: real files, and their prefixes`, () => {
      for (const file of corpus(lang).slice(0, 40)) {
        const code = fs.readFileSync(file, "utf8");
        for (const cut of [code.length, Math.floor(code.length / 3), Math.floor(code.length / 7)]) {
          const part = code.slice(0, cut);
          expect(
            tokenize(part)
              .map((t) => t.content)
              .join(""),
          ).toBe(part);
        }
      }
    });
  }
});

const scopes = (lang: string, code: string) =>
  scopeTokenizerFor(lang)!(code).map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);

describe("scopes", () => {
  it("c", () => {
    const s = scopes(
      "c",
      '#define MAX(a, b) ((a) > (b))\nstatic int f(int n, char **v) {\n  printf("%d\\n", p->x);\n  return kSize;\n}\n',
    );
    expect(s).toContainEqual([
      "MAX",
      "meta.preprocessor.macro.c entity.name.function.preprocessor.c",
    ]);
    expect(s).toContainEqual(["a", "meta.preprocessor.macro.c variable.parameter.preprocessor.c"]);
    expect(s).toContainEqual([
      "f",
      "meta.function.c meta.function.definition.parameters.c entity.name.function.c",
    ]);
    expect(s).toContainEqual([
      "n",
      "meta.function.c meta.function.definition.parameters.c variable.parameter.probably.c",
    ]);
    expect(s).toContainEqual([
      "printf",
      "meta.block.c meta.function-call.c entity.name.function.c",
    ]);
    expect(s).toContainEqual([
      "%d",
      "meta.block.c meta.function-call.c string.quoted.double.c constant.other.placeholder.c",
    ]);
    expect(s).toContainEqual(["x", "meta.block.c meta.function-call.c variable.other.member.c"]);
    expect(s).toContainEqual(["kSize", "meta.block.c constant.other.variable.mac-classic.c"]);
  });
  it("c: preprocessor quirks (`#if 0`, a condition's comment)", () => {
    const s = scopes("c", "#if 0\nint x;\n#endif\n#ifdef A // c\nint y;\n#endif\n");
    expect(s).toContainEqual(["\nint x;\n", "comment.block.preprocessor.if-branch.c"]);
    expect(s).toContainEqual(["int", "meta.preprocessor.c entity.name.function.preprocessor.c"]);
  });
  it("cpp", () => {
    const s = scopes(
      "cpp",
      "namespace n {\nclass Foo : public Bar {\npublic:\n  Foo(int x);\n  std::string name() const override;\n};\n}\n",
    );
    expect(s).toContainEqual(["n", "entity.name.namespace.cpp"]);
    expect(s).toContainEqual(["Foo", "meta.block.cpp entity.name.type.class.cpp"]);
    expect(s).toContainEqual([
      "Foo",
      "meta.block.cpp entity.name.function.constructor.cpp entity.name.function.definition.special.constructor.cpp",
    ]);
    expect(s).toContainEqual(["x", "meta.block.cpp variable.parameter.cpp"]);
    expect(s).toContainEqual(["std", "meta.block.cpp entity.name.scope-resolution.cpp"]);
    expect(s).toContainEqual(["name", "meta.block.cpp entity.name.function.definition.cpp"]);
    expect(s).toContainEqual([
      "override",
      "meta.block.cpp storage.modifier.specifier.functional.post-parameters.override.cpp",
    ]);
  });
  it("rust", () => {
    const s = scopes(
      "rust",
      "#[derive(Debug)]\nfn f<'a>(x: &'a str) -> Vec<u8> { println!(\"{x}\"); MAX_SIZE }\n",
    );
    expect(s).toContainEqual(["Debug", "meta.attribute.rust entity.name.type.rust"]);
    expect(s).toContainEqual(["f", "meta.function.definition.rust entity.name.function.rust"]);
    expect(s).toContainEqual(["a", "meta.function.definition.rust entity.name.type.lifetime.rust"]);
    expect(s).toContainEqual(["println!", "meta.macro.rust entity.name.function.macro.rust"]);
    expect(s).toContainEqual([
      "{",
      "string.quoted.double.rust meta.interpolation.rust punctuation.definition.interpolation.rust",
    ]);
    expect(s).toContainEqual(["MAX_SIZE", "constant.other.caps.rust"]);
  });
  it("rust: Shiki 4.7's grammar (numeric types, bitwise operators, C strings, nested comments)", () => {
    const s = scopes(
      "rust",
      'let x: u8 = 1.5f32 as u8 ^ 2;\nlet c = c"a\\x7f"; /* a /* b */ c */ r#"q"#\n',
    );
    expect(s).toContainEqual(["u8", "storage.type.numeric.rust"]);
    expect(s).toContainEqual(["f32", "constant.numeric.decimal.rust storage.type.numeric.rust"]);
    expect(s).toContainEqual(["^", "keyword.operator.bitwise.rust"]);
    expect(s).toContainEqual(["c", "string.quoted.double.c.rust string.quoted.c.rust"]);
    expect(s).toContainEqual([
      "x7f",
      "string.quoted.double.c.rust constant.character.escape.rust constant.character.escape.bit.rust",
    ]);
    expect(s).toContainEqual(["/* b */", "comment.block.rust comment.block.rust"]);
    expect(s).toContainEqual([
      "#",
      "string.quoted.double.rust punctuation.definition.string.raw.rust",
    ]);
  });
  it("swift", () => {
    const s = scopes(
      "swift",
      'func greet(to person: String) -> String? { return "hi \\(person)" }\nlet c = items.map { $0 }\n',
    );
    expect(s).toContainEqual(["greet", "entity.name.function.swift"]);
    expect(s).toContainEqual(["to", "entity.name.function.swift"]);
    expect(s).toContainEqual(["person", "variable.parameter.function.swift"]);
    expect(s).toContainEqual(["String", "support.type.swift"]);
    expect(s).toContainEqual([
      "\\(",
      "string.quoted.double.single-line.swift meta.embedded.line.swift punctuation.section.embedded.begin.swift",
    ]);
    expect(s).toContainEqual(["map", "support.function.swift"]);
    expect(s).toContainEqual(["$0", "variable.language.closure-parameter.swift"]);
  });
  it("swift: comments (nested, playground, a `#!` line)", () => {
    const s = scopes("swift", '#!/usr/bin/swift\n/* a /* b */ c */ x /*: p */ let u = "//"\n');
    expect(s).toContainEqual(["/usr/bin/swift\n", "comment.line.number-sign.swift"]);
    expect(s).toContainEqual([" a /* b */ c ", "comment.block.swift"]);
    expect(s).toContainEqual([" p ", "comment.block.documentation.playground.swift"]);
    expect(s).toContainEqual(["//", "string.quoted.double.single-line.swift"]);
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

/** 4x the text in under 10x the time (as test/growth-helper.ts, for scoped tokens). */
function growth(lang: string, cases: Record<string, string>) {
  const run = scopeTokenizerFor(lang)!;
  for (const [name, unit] of Object.entries(cases))
    it(`${lang}: ${name}`, () => {
      let size = 16_000;
      let small = unit.repeat(Math.ceil(size / unit.length));
      run(small);
      while (cpu(() => run(small)) < 20 && size < 1_000_000) {
        size *= 4;
        small = unit.repeat(Math.ceil(size / unit.length));
      }
      const measure = (n: number) => {
        const s = unit.repeat(Math.ceil(n / unit.length));
        const l = unit.repeat(Math.ceil((n * 4) / unit.length));
        let a = Infinity;
        let b = Infinity;
        for (let i = 0; i < 5; i++) {
          a = Math.min(
            a,
            cpu(() => run(s)),
          );
          b = Math.min(
            b,
            cpu(() => run(l)),
          );
        }
        return [a, b] as const;
      };
      let [a, b] = measure(size);
      if (b / Math.max(a, 0.5) >= 10 && b < 1000) [a, b] = measure(size * 4);
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    }, 60_000);
}

describe("linear time", () => {
  growth("c", {
    statements: "int f(int a) { return g(a->b, c[1]); }\n",
    "nested braces": "{ (",
    "a long #define": "#define X(a) (a + f(a, \\\n",
  });
  growth("cpp", {
    statements: "template <typename T> T f(const T& a) { return std::g<T>(a.b); }\n",
    "nested templates": "a<b<",
    "nested braces": "namespace n { struct S { ",
  });
  growth("rust", {
    statements: "fn f(x: Vec<u8>) -> u8 { g(x.len(), y::<T>(1)) }\n",
    "nested calls": "f(g(",
    "nested generics": "Vec<Box<",
    "nested block comments": "/* a /** b ",
    "strings never closed": '"{ a \\" b"',
    "a long line": "let x = a.b(c) + d::<T>(1) * 'x' < y && z; ",
  });
  growth("swift", {
    statements: 'func f(a b: Int) -> String { return "\\(g(b))" }\n',
    "nested calls": "f(x: g(",
    "nested closures": "map { ",
    "nested block comments": "/* a /** b /*/ ",
    "line comments": "a // b /* c\n",
  });
});
