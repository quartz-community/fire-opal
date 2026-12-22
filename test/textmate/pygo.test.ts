// The TextMate mode for Python and Go (the line scanner following Shiki's grammars: MagicPython and
// Go's): the scopes Shiki gives some constructs that depend on the grammars' details, Oniguruma's
// semantics where JS's differ (Unicode `\w`, `^` after the last line break), and linear time.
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

/** The code's text with the scopes (root left out) of each piece, as `[piece, scopes]` pairs, and
 * each character's scopes: `[piece, scopes]` is in it when all of the piece's characters have them. */
function scopes(lang: string, code: string): Array<[string, string]> {
  const at: string[] = [];
  for (const t of scopeTokenizerFor(lang)!(code))
    for (const _ of t.content) at.push(t.scopes.split(" ").slice(1).join(" "));
  const pieces: Array<[string, string]> = [];
  // every run of characters with the same scopes, split at spaces and punctuation too
  for (const m of code.matchAll(/[^\s]+/g))
    for (let i = m.index; i < m.index + m[0].length; i++)
      for (let j = i + 1; j <= m.index + m[0].length && j - i <= 40; j++)
        if (at.slice(i, j).every((x) => x === at[i])) pieces.push([code.slice(i, j), at[i]!]);
  return pieces;
}

describe("python scopes", () => {
  it("regular expressions in raw strings", () => {
    const s = scopes("python", 'P = re.compile(r"(?P<name>[a-z]+)\\d{2,}")\n');
    const re =
      "meta.member.access.python meta.function-call.python meta.function-call.arguments.python string.regexp.quoted.single.python";
    expect(s).toContainEqual([
      "?P<name>",
      `${re} meta.named.regexp entity.name.tag.named.group.regexp`,
    ]);
    expect(s).toContainEqual([
      "a",
      `${re} meta.named.regexp meta.character.set.regexp constant.character.set.regexp`,
    ]);
    expect(s).toContainEqual(["{2,}", `${re} keyword.operator.quantifier.regexp`]);
  });

  it("f-strings' code and format specs, format placeholders", () => {
    const s = scopes("python", 'x = f"{a.b!r:>{w}} {{lit}}"\ny = "%(k)s and {0:.2f}"\n');
    expect(s).toContainEqual([
      "b",
      "meta.fstring.python meta.member.access.python meta.attribute.python",
    ]);
    expect(s).toContainEqual(["!r", "meta.fstring.python storage.type.format.python"]);
    expect(s).toContainEqual(["{{", "meta.fstring.python constant.character.escape.python"]);
    expect(s).toContainEqual([
      "%(k)s",
      "string.quoted.single.python meta.format.percent.python constant.character.format.placeholder.other.python",
    ]);
    expect(s).toContainEqual([
      ":.2f",
      "string.quoted.single.python meta.format.brace.python constant.character.format.placeholder.other.python storage.type.format.python",
    ]);
  });

  it("a string after a line continuation is no docstring (`^` doesn't match after the line's end)", () => {
    const s = scopes("python", 'if a and \\\n   "b" in c:\n    pass\n');
    expect(s).toContainEqual(["b", "string.quoted.single.python"]);
  });

  it("names past ASCII are words (Oniguruma's Unicode `\\w`)", () => {
    const s = scopes("python", "def 函数(参数):\n    return naïve(größe)\n");
    expect(s).toContainEqual(["函数", "meta.function.python entity.name.function.python"]);
    expect(s).toContainEqual([
      "参数",
      "meta.function.python meta.function.parameters.python variable.parameter.function.language.python",
    ]);
    expect(s).toContainEqual([
      "naïve",
      "meta.function-call.python meta.function-call.generic.python",
    ]);
  });
});

describe("go scopes", () => {
  it("raw strings, generic types, struct fields and tags, methods", () => {
    const s = scopes(
      "go",
      'var src = `func main() { return 1 }`\n\ntype Pair[K comparable, V any] struct {\n\tKey K `json:"key"`\n}\n\nfunc (p *Pair[K, V]) Get() K { return p.Key }\n',
    );
    expect(s).toContainEqual(["main()", "string.quoted.raw.go"]);
    expect(s).toContainEqual(["K", "variable.parameter.go"]);
    expect(s).toContainEqual(["comparable", "entity.name.type.comparable.go"]);
    expect(s).toContainEqual(["Key", "variable.other.property.go"]);
    expect(s).toContainEqual(['json:"key"', "string.quoted.raw.go"]);
    expect(s).toContainEqual(["Get", "entity.name.function.go"]);
  });

  it("names past ASCII are words", () => {
    const s = scopes("go", "func 世界(参数 int) error {\n\tx := naïve(größe)\n}\n");
    expect(s).toContainEqual(["世界", "entity.name.function.go"]);
    expect(s).toContainEqual(["参数", "variable.parameter.go"]);
    expect(s).toContainEqual(["naïve", "entity.name.function.support.go"]);
  });
});

const cpu = (f: () => void) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

/** `unit` repeated to n and 4n characters takes under 10× the time (quadratic: ~16×). */
function growth(lang: string, cases: Record<string, string>) {
  const run = scopeTokenizerFor(lang)!;
  for (const [name, unit] of Object.entries(cases))
    it(`${lang}: ${name}`, () => {
      const small = unit.repeat(Math.ceil(30_000 / unit.length));
      const large = unit.repeat(Math.ceil(120_000 / unit.length));
      run(small);
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 3; i++) {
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
    }, 60_000);
}

describe("linear time", () => {
  growth("python", {
    "a long list": "a, ",
    "nested calls": "f(",
    "nested calls, one a line": "f(\n",
    "nested brackets": "[{",
    "member chains": "a.b",
    "unclosed string": '"a\\',
    "unclosed docstring": '"""a\n',
    "f-string fields": 'f"{a!r:>{w}}',
    parameters: "def f(a: int = 1, ",
    "regular expressions": 'r"(?P<n>[a-z]+)\\d{2,}',
    "with … as": "with a as b, ",
    "line continuations": "x = a \\\n",
    "a minified line": "x=1;",
  });
  growth("go", {
    "a long list": "1, ",
    "nested calls": "f(",
    "nested calls, one a line": "f(\n",
    "nested brackets": "[{",
    parameters: "func f(a int, ",
    "an assignment's names": "a, ",
    "member chains": "a.b",
    "unclosed raw string": "`a\n",
    "unclosed comment": "/* a\n",
    "struct fields": '\tA, B int `json:"a"`\n',
    "generic types": "f[T",
    "map types": "map[string]",
    "a minified line": "x:=1;",
  });
});
