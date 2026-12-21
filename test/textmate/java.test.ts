// The textmate mode for Java: the scopes Shiki's Java grammar gives the usual constructs, and
// linear time on inputs that make its lookaheads scan the line or nest its contexts deeply.
import { describe, expect, it } from "vitest";
import { loadLanguages, scopeTokenizerFor } from "../../src/index";
import { Emitter } from "../../src/textmate/emit";
import { java } from "../../src/textmate/java";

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

const scopes = (code: string) =>
  scopeTokenizerFor("java")!(code).map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);

describe("java scopes", () => {
  it("classes, methods, calls and declarations", () => {
    const s = scopes(
      "public class A<T> extends B implements C {\n  private int x = 1;\n  public static void main(String[] args) {\n    List<String> l = new ArrayList<>();\n    l.add(f(x));\n  }\n}\n",
    );
    const cls = "meta.class.java";
    const body = cls + " meta.class.body.java";
    const method = body + " meta.method.java";
    const mbody = method + " meta.method.body.java";
    expect(s).toContainEqual(["public", cls + " storage.modifier.java"]);
    expect(s).toContainEqual([
      "A",
      cls + " meta.class.identifier.java entity.name.type.class.java",
    ]);
    expect(s).toContainEqual([
      "B",
      cls + " meta.definition.class.inherited.classes.java entity.other.inherited-class.java",
    ]);
    expect(s).toContainEqual([
      "x",
      body + " meta.definition.variable.java variable.other.definition.java",
    ]);
    expect(s).toContainEqual([
      "void",
      method + " meta.method.return-type.java storage.type.primitive.java",
    ]);
    expect(s).toContainEqual([
      "main",
      method + " meta.method.identifier.java entity.name.function.java",
    ]);
    expect(s).toContainEqual([
      "String",
      method + " meta.method.identifier.java storage.type.object.array.java",
    ]);
    expect(s).toContainEqual([
      "args",
      method + " meta.method.identifier.java variable.parameter.java",
    ]);
    expect(s).toContainEqual(["List", mbody + " meta.definition.variable.java storage.type.java"]);
    expect(s).toContainEqual(["new", mbody + " keyword.control.new.java"]);
    expect(s).toContainEqual(["l", mbody + " variable.other.object.java"]);
    expect(s).toContainEqual(["add", mbody + " meta.method-call.java entity.name.function.java"]);
    expect(s).toContainEqual([
      "f",
      mbody + " meta.method-call.java meta.function-call.java entity.name.function.java",
    ]);
  });
  it("imports, annotations, literals and comments", () => {
    const s = scopes(
      "import static java.util.*;\n/** @param x the {@link A#b(int)} */\n@SuppressWarnings(\"x\")\nclass A { long y = 0x1FL; char c = '\\n'; } // c\n",
    );
    expect(s).toContainEqual(["import", "meta.import.java keyword.other.import.java"]);
    expect(s).toContainEqual(["static", "meta.import.java storage.modifier.java"]);
    expect(s).toContainEqual([
      "*",
      "meta.import.java storage.modifier.import.java variable.language.wildcard.java",
    ]);
    expect(s).toContainEqual([
      "@param",
      "comment.block.javadoc.java keyword.other.documentation.javadoc.java",
    ]);
    expect(s).toContainEqual(["x", "comment.block.javadoc.java variable.parameter.java"]);
    expect(s).toContainEqual([
      "SuppressWarnings",
      "meta.declaration.annotation.java storage.type.annotation.java",
    ]);
    expect(s).toContainEqual([
      "0x1FL",
      "meta.class.java meta.class.body.java constant.numeric.hex.java",
    ]);
    expect(s).toContainEqual([
      "\\n",
      "meta.class.java meta.class.body.java string.quoted.single.java constant.character.escape.java",
    ]);
    expect(s).toContainEqual([
      "//",
      "comment.line.double-slash.java punctuation.definition.comment.java",
    ]);
    expect(s).toContainEqual([" c", "comment.line.double-slash.java"]);
  });
});

/** CPU time of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("java scopes: linear time", () => {
  const run = (text: string) => java(text, new Emitter("source.java"));
  const CASES: Record<string, string> = {
    "names on one line": "a b ",
    "declarations on one line": "Foo x, ",
    "a class body's members on one line": "class A { public f( ",
    "nested calls": "f(",
    "nested method calls": "a.f(",
    "nested blocks": "{ ",
    "nested generics": "List<",
    "nested new": "new A(",
    "unclosed strings": '"a\\',
    "javadoc tags": "/** @param a {@link b#c( ",
    numbers: "1.2e3f.",
  };
  for (const [name, unit] of Object.entries(CASES))
    it(name, () => {
      const small = unit.repeat(Math.ceil(40_000 / unit.length));
      const large = unit.repeat(Math.ceil(160_000 / unit.length));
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
