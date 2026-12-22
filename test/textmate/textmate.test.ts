// The TextMate mode (src/textmate): its scoped tokens give the code back whatever the input, and
// the theme resolver follows vscode-textmate's rules. Colour parity with Shiki itself is measured
// by scripts/textmate/parity.ts (it needs Shiki, which this package doesn't depend on).
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { highlightWithTheme, loadLanguages, scopeTokenizerFor, Theme } from "../../src/index";
import { corpus } from "../inputs/corpus";
import { randomText, rng } from "../inputs/fuzz";
import { PIECES as GO } from "../inputs/go-pieces";
import { PIECES as JS } from "../inputs/javascript-pieces";
import { PIECES as PY } from "../inputs/python-pieces";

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

const LANGUAGES: Array<[string, readonly string[]]> = [
  ["javascript", JS],
  ["python", PY],
  ["go", GO],
];

describe("scoped tokens give the code back", () => {
  for (const [lang, pieces] of LANGUAGES) {
    const tokenize = scopeTokenizerFor(lang)!;
    it(`${lang}: random code`, () => {
      const random = rng(7);
      for (let k = 0; k < 2000; k++) {
        const code = randomText(random, pieces, 40);
        const tokens = tokenize(code);
        expect(tokens.map((t) => t.content).join("")).toBe(code);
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

describe("scopes", () => {
  const scopes = (lang: string, code: string) =>
    scopeTokenizerFor(lang)!(code).map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);
  it("python", () => {
    const s = scopes("python", "def f(self, x=1):\n    return len(x)\n");
    expect(s).toContainEqual(["def", "meta.function.python storage.type.function.python"]);
    expect(s).toContainEqual(["f", "meta.function.python entity.name.function.python"]);
    expect(s).toContainEqual([
      "self",
      "meta.function.python meta.function.parameters.python variable.parameter.function.language.python variable.parameter.function.language.special.self.python",
    ]);
    expect(s).toContainEqual(["len", "meta.function-call.python support.function.builtin.python"]);
  });
  it("go", () => {
    const s = scopes("go", 'func f(n int) {\n\tx := fmt.Sprintf("%d", n)\n}\n');
    expect(s).toContainEqual(["func", "keyword.function.go"]);
    expect(s).toContainEqual(["f", "entity.name.function.go"]);
    expect(s).toContainEqual(["n", "variable.parameter.go"]);
    expect(s).toContainEqual(["x", "variable.other.assignment.go"]);
    expect(s).toContainEqual(["Sprintf", "entity.name.function.support.go"]);
    expect(s).toContainEqual(["%d", "string.quoted.double.go constant.other.placeholder.go"]);
  });
});

describe("theme resolver (vscode-textmate's rules)", () => {
  const theme = new Theme({
    fg: "#111111",
    tokenColors: [
      { scope: "keyword", settings: { foreground: "#aa0000" } },
      { scope: "keyword.control", settings: { foreground: "#bb0000", fontStyle: "italic" } },
      { scope: "string", settings: { foreground: "#00aa00" } },
      { scope: "meta.function string", settings: { foreground: "#00bb00" } },
      { scope: "meta.a > string", settings: { foreground: "#00cc00" } },
      { scope: "comment, punctuation.definition.comment", settings: { foreground: "#888888" } },
      { scope: ["variable"], settings: { fontStyle: "bold" } },
      { scope: "keyword.control", settings: { foreground: "#cc0000" } },
    ],
  });
  const r = (s: string) => theme.resolve("source.x " + s);
  it("picks the most specific scope, and inherits what a rule doesn't set", () => {
    expect(r("keyword.operator.x")).toEqual({ color: "#aa0000", fontStyle: 0 });
    expect(r("keyword.control.flow.x")).toEqual({ color: "#cc0000", fontStyle: 1 });
    expect(r("variable.other.x")).toEqual({ color: "#111111", fontStyle: 2 });
    expect(r("keyword.control.x variable.other.x")).toEqual({ color: "#cc0000", fontStyle: 2 });
    expect(r("other.x")).toEqual({ color: "#111111", fontStyle: 0 });
  });
  it("parent selectors: ancestors, and `>` for the direct parent", () => {
    expect(r("string.quoted.x")).toEqual({ color: "#00aa00", fontStyle: 0 });
    expect(r("meta.function.x meta.block.x string.quoted.x").color).toBe("#00bb00");
    expect(r("meta.a.x string.quoted.x").color).toBe("#00cc00");
    expect(r("meta.a.x meta.b.x string.quoted.x").color).toBe("#00aa00");
    expect(r("comment.line.x").color).toBe("#888888");
  });
  it("caches in bounded memory, with the same styles", () => {
    // a long-lived theme against a fresh one per stack: deep stacks, siblings, many distinct ones
    const make = () =>
      new Theme({
        fg: "#111111",
        tokenColors: [
          { scope: "keyword", settings: { foreground: "#aa0000" } },
          { scope: "meta.a > string", settings: { foreground: "#00cc00" } },
          { scope: "meta.function string", settings: { foreground: "#00bb00", fontStyle: "bold" } },
        ],
      });
    const kept = make();
    const random = rng(7);
    const scopes = ["meta.a.x", "meta.b.x", "meta.function.x", "string.q.x", "keyword.k.x"];
    const stack: string[] = ["source.x"];
    for (let i = 0; i < 40_000; i++) {
      const roll = random();
      if (roll < 0.45 && stack.length > 1) stack.pop();
      else if (roll < 0.5) stack.push(`meta.unique${i}.x`);
      else stack.push(scopes[Math.floor(random() * scopes.length)]!);
      const s = stack.join(" ");
      if (i % 23 === 0) expect(kept.resolve(s), s).toEqual(make().resolve(s));
      else kept.resolve(s);
    }
    const internals = kept as unknown as Record<string, Map<unknown, unknown> | number>;
    expect((internals.cache as Map<unknown, unknown>).size).toBeLessThanOrEqual(16384);
    expect(internals.trieSize as number).toBeLessThanOrEqual(32768);
  });
  it("colours a whole snippet", () => {
    const tokens = highlightWithTheme("if x: pass  # c", "python", theme)!;
    expect(tokens.map((t) => t.content).join("")).toBe("if x: pass  # c");
    expect(tokens[0]).toEqual({ content: "if", color: "#cc0000", fontStyle: 1 });
    expect(tokens.at(-1)!.color).toBe("#888888");
  });
});
