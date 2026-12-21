// The textmate mode for Kotlin: the scopes Shiki's Kotlin grammar gives the usual constructs, and
// linear time on inputs that make its regexes scan ahead (generics, type annotations, templates).
import { describe, expect, it } from "vitest";
import { loadLanguages, scopeTokenizerFor } from "../../src/index";
import { Emitter } from "../../src/textmate/emit";
import { kotlinScopes } from "../../src/textmate/kotlin";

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
  scopeTokenizerFor("kotlin")!(code).map((t) => [
    t.content,
    t.scopes.split(" ").slice(1).join(" "),
  ]);

describe("kotlin scopes", () => {
  it("declarations, calls and types", () => {
    const s = scopes(
      "fun <T> List<T>.f(a: Map<String, Int>): Unit {\n  val x = listOf<Int>(1)\n}\n",
    );
    expect(s).toContainEqual(["fun", "keyword.hard.fun.kotlin"]);
    expect(s).toContainEqual(["List", "entity.name.function.declaration.kotlin"]);
    expect(s).toContainEqual(["f", "entity.name.function.call.kotlin"]);
    expect(s).toContainEqual(["String", "entity.name.type.kotlin"]);
    expect(s).toContainEqual(["Unit", "entity.name.type.kotlin"]);
    expect(s).toContainEqual(["val", "keyword.hard.kotlin"]);
    expect(s).toContainEqual(["listOf", "entity.name.function.call.kotlin"]);
    expect(s).toContainEqual(["1", "constant.numeric.decimal.kotlin"]);
    const c = scopes("data class P<out T>(val x: T) : Base()\nobject O\n");
    expect(c).toContainEqual(["class", "keyword.hard.class.kotlin"]);
    expect(c).toContainEqual(["P", "entity.name.type.class.kotlin"]);
    expect(c).toContainEqual(["out", "entity.name.type.kotlin"]);
    expect(c).toContainEqual(["O", "entity.name.type.object.kotlin"]);
  });
  it("string templates", () => {
    const s = scopes('val s = "a $x ${y.f()} \\n"\n');
    expect(s).toContainEqual(["$x", "string.quoted.double.kotlin variable.string-escape.kotlin"]);
    expect(s).toContainEqual([
      "${",
      "string.quoted.double.kotlin meta.template.expression.kotlin punctuation.definition.template-expression.begin",
    ]);
    expect(s).toContainEqual([
      "f",
      "string.quoted.double.kotlin meta.template.expression.kotlin entity.name.function.call.kotlin",
    ]);
    expect(s).toContainEqual([
      "\\n",
      "string.quoted.double.kotlin constant.character.escape.kotlin",
    ]);
  });
  it("imports, annotations, comments", () => {
    const s = scopes('import a.b.*\n@file:JvmName("X")\n@Test fun t() {} // c\n');
    expect(s).toContainEqual(["import", "meta.import.kotlin keyword.soft.kotlin"]);
    expect(s).toContainEqual([
      "*",
      "meta.import.kotlin entity.name.package.kotlin variable.language.wildcard.kotlin",
    ]);
    expect(s).toContainEqual(["@file", "entity.name.type.annotation-site.kotlin"]);
    expect(s).toContainEqual(["@Test", "entity.name.type.annotation.kotlin"]);
    expect(s).toContainEqual(["// c", "comment.line.double-slash.kotlin"]);
  });
});

/** CPU time of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("kotlin scopes: linear time", () => {
  const run = (text: string) => kotlinScopes(text, new Emitter("source.kotlin"));
  const CASES: Record<string, string> = {
    "unclosed generics": "f<a, b<c ",
    "closed generics, no call": "a < b > c ",
    "type annotations' groups": "x: (a, (b, <c ",
    "nested templates": '"${"${',
    "unclosed backticks": "`a ",
    "dotted annotations": "@a.b.",
    "kdoc links": "/** {@link #a( ",
    "kdoc links, closed": "/** {@link a#b( } ",
    numbers: "1.2e3uL.",
    "long names": "abcdefghijklmnop",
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
