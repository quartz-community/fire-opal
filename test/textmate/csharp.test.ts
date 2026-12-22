// The TextMate mode for C#: the scopes Shiki's C# grammar gives the usual constructs, and linear
// time on inputs that nest or run long (brackets, generics, strings, comments).
import { describe, expect, it } from "vitest";
import { loadLanguages, scopeTokenizerFor } from "../../src/index";

await loadLanguages([
  "javascript",
  "typescript",
  "tsx",
  "jsx",
  "python",
  "go",
  "java",
  "kotlin",
  "csharp",
  "json",
  "css",
  "yaml",
  "html",
  "markdown",
  "c",
  "cpp",
  "rust",
  "swift",
  "php",
  "ruby",
  "bash",
  "sql",
]);

const tokenize = scopeTokenizerFor("csharp")!;
const scopes = (code: string) =>
  tokenize(code).map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);

describe("csharp scopes", () => {
  it("declarations: types, members, parameters, locals", () => {
    const s = scopes(
      "namespace N {\n  public class A<T> : B where T : class {\n    private int _n = 0;\n    public string Name { get; set; }\n    public void F(int a, ref string b) {\n      var x = new List<int>(a);\n      int y = 1, z;\n    }\n  }\n  enum E { One, Two }\n}\n",
    );
    expect(s).toContainEqual(["namespace", "storage.type.namespace.cs"]);
    expect(s).toContainEqual(["N", "entity.name.type.namespace.cs"]);
    expect(s).toContainEqual(["A", "entity.name.type.class.cs"]);
    expect(s).toContainEqual(["T", "entity.name.type.type-parameter.cs"]);
    expect(s).toContainEqual(["B", "entity.name.type.cs"]);
    expect(s).toContainEqual(["_n", "entity.name.variable.field.cs"]);
    expect(s).toContainEqual(["Name", "entity.name.variable.property.cs"]);
    expect(s).toContainEqual(["get", "storage.type.accessor.get.cs"]);
    expect(s).toContainEqual(["F", "entity.name.function.cs"]);
    expect(s).toContainEqual(["a", "entity.name.variable.parameter.cs"]);
    expect(s).toContainEqual(["ref", "storage.modifier.ref.cs"]);
    expect(s).toContainEqual(["x", "entity.name.variable.local.cs"]);
    expect(s).toContainEqual(["z", "entity.name.variable.local.cs"]);
    expect(s).toContainEqual(["List", "entity.name.type.cs"]);
    expect(s).toContainEqual(["<", "punctuation.definition.typeparameters.begin.cs"]);
    expect(s).toContainEqual(["One", "entity.name.variable.enum-member.cs"]);
  });
  it("expressions: members, calls, operators", () => {
    const s = scopes(
      "class A { void F() { obj.Prop.Call(x => x + 1); arr[i] = s?.Length ?? 0; } }",
    );
    expect(s).toContainEqual(["obj", "variable.other.object.cs"]);
    expect(s).toContainEqual(["Prop", "variable.other.object.property.cs"]);
    expect(s).toContainEqual(["Call", "entity.name.function.cs"]);
    expect(s).toContainEqual(["=>", "keyword.operator.arrow.cs"]);
    expect(s).toContainEqual(["arr", "variable.other.object.property.cs"]);
    expect(s).toContainEqual(["i", "variable.other.readwrite.cs"]);
    expect(s).toContainEqual(["??", "keyword.operator.null-coalescing.cs"]);
  });
  it("strings, interpolation, comments, preprocessor, attributes", () => {
    const s = scopes(
      '/// <summary>Doc</summary>\n[Obsolete("x")]\nclass A {\n#region R\n  string s = $"v={x,5:N2}" + @"a""b" + "\\n";\n#endregion\n}\n',
    );
    expect(s).toContainEqual([
      "summary",
      "comment.block.documentation.cs meta.tag.cs entity.name.tag.cs entity.name.tag.localname.cs",
    ]);
    expect(s).toContainEqual(["Obsolete", "entity.name.type.cs"]);
    expect(s).toContainEqual(["region", "meta.preprocessor.cs keyword.preprocessor.region.cs"]);
    expect(s).toContainEqual([
      "{",
      "string.quoted.double.cs meta.embedded.interpolation.cs punctuation.definition.interpolation.begin.cs",
    ]);
    expect(s).toContainEqual([
      "x",
      "string.quoted.double.cs meta.embedded.interpolation.cs variable.other.readwrite.cs",
    ]);
    expect(s).toContainEqual(['""', "string.quoted.double.cs constant.character.escape.cs"]);
    expect(s).toContainEqual(["\\n", "string.quoted.double.cs constant.character.escape.cs"]);
  });
  it("patterns and switch expressions", () => {
    const s = scopes(
      "class A { int F(object o) { switch (o) { case Color.Red: break; case Foo f when f.X > 1: break; }\n return o switch { int n => n, _ => 0 }; } }",
    );
    expect(s).toContainEqual(["Color", "entity.name.type.cs"]);
    expect(s).toContainEqual(["f", "entity.name.variable.local.cs"]);
    expect(s).toContainEqual(["when", "keyword.control.conditional.when.cs"]);
    expect(s).toContainEqual(["n", "entity.name.variable.local.cs"]);
    expect(s).toContainEqual(["_", "variable.language.discard.cs"]);
  });
  it("vscode-textmate's details: begin/while over empty lines, `^`, possessive spaces, a BOM", () => {
    // Shiki doesn't tokenize an empty line: a `//` comment's while rule goes on past it
    expect(scopes("// a\n\n/// b\n")).toContainEqual(["/ b\n", "comment.line.double-slash.cs"]);
    // Oniguruma's `^` doesn't match at the end of the line's text: `*/` ends the doc comment
    expect(scopes("class A {\n\t/****\n\t * T\n\t ****/\n\tint a;\n}\n")).toContainEqual([
      "*/",
      "comment.block.documentation.cs punctuation.definition.comment.cs",
    ]);
    // `using\s*+(?!\()`: a using statement, not a directive
    expect(scopes("using (A a = new A()) { }\n")).toContainEqual([
      "using",
      "keyword.control.context.using.cs",
    ]);
    expect(scopes("\ufeffusing System;\n")).toContainEqual([
      "using",
      "keyword.other.directive.using.cs",
    ]);
  });
});

/** CPU time of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("csharp scopes: linear time", () => {
  const CASES: Record<string, string> = {
    "nested parentheses": "f((a",
    "nested braces": "{ new A { ",
    "unclosed generics": "List<Dictionary<a, ",
    "dotted chains": "a.b.c.",
    "raw strings, unclosed": '"""a ',
    "doc comments": "/// <a b='c'>\n",
    "line comments and docs": "// a\n\n/// b\n",
    interpolations: '$"{$"{',
    lambdas: "(a, b) => (c) => ",
    statements: "int x = y ? z : w; ",
    "nested parentheses over lines": "f((a,\n",
    "nested blocks over lines": "if (a) {\n",
    "tuples and casts": "(a, (int)(b, ",
    "generic calls": "F<A<B>>(x, G<",
    "a long line of words": "public static readonly int ",
    "unclosed strings over lines": '"a {\n@"b\n',
    "block comments unclosed": "/* a /** b\n",
    "switch expressions": "x switch { A a when a > 1 => ",
    queries: "from a in b where c select ",
    attributes: "[A(B = 1)] ",
  };
  for (const [name, unit] of Object.entries(CASES))
    it(name, () => {
      const small = unit.repeat(Math.ceil(40_000 / unit.length));
      const large = unit.repeat(Math.ceil(160_000 / unit.length));
      tokenize(small);
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 5; i++) {
        a = Math.min(
          a,
          cpu(() => tokenize(small)),
        );
        b = Math.min(
          b,
          cpu(() => tokenize(large)),
        );
      }
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    });
});
