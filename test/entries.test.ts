// The package's entries, built (dist/; CI builds before testing; locally: npm run build first):
// each in package.json's "exports", what each exports, one set of loaded languages behind all of
// them, and what each imports (statically: grammar chunks are dynamic imports, loaded on demand).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const ENTRIES: Record<string, string> = {
  ".": "index",
  "./core": "core",
  "./rehype": "rehype",
  "./markdown-it": "markdown-it",
};

const built = (entry: string) => {
  const file = path.join(root, "dist", ENTRIES[entry] + ".js");
  if (!fs.existsSync(file)) throw new Error(`${file} isn't built: npm run build first`);
  return file;
};
const load = (entry: string) => import(built(entry));

/** A built file's static imports, transitively (dynamic imports, `import(…)`, left out). */
function staticGraph(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const text = fs.readFileSync(file, "utf8");
  for (const m of text.matchAll(
    /^(?:import|export)\b[^;]*?from\s*"([^"]+)"|^import\s*"([^"]+)"/gm,
  )) {
    const spec = (m[1] ?? m[2])!;
    if (!spec.startsWith(".")) seen.add("bare:" + spec);
    else staticGraph(path.resolve(path.dirname(file), spec), seen);
  }
  return seen;
}

describe("entries", () => {
  it("are package.json's exports, with their types", () => {
    for (const [entry, name] of Object.entries(ENTRIES)) {
      expect(pkg.exports[entry]).toEqual({
        types: `./dist/${name}.d.ts`,
        import: `./dist/${name}.js`,
        default: `./dist/${name}.js`,
      });
      built(entry);
      expect(fs.existsSync(path.join(root, "dist", name + ".d.ts"))).toBe(true);
    }
    expect(Object.keys(pkg.exports).sort()).toEqual(
      [...Object.keys(ENTRIES), "./package.json"].sort(),
    );
  });

  it("`.` is core and the rehype plugin, the same functions", async () => {
    const [index, core, rehype] = await Promise.all([load("."), load("./core"), load("./rehype")]);
    expect(Object.keys(index).sort()).toEqual(
      [...Object.keys(core), "default", "rehypeFireOpal"].sort(),
    );
    for (const k of Object.keys(core)) expect(index[k], k).toBe(core[k]);
    expect(Object.keys(rehype).sort()).toEqual(["default", "rehypeFireOpal"]);
    expect(rehype.default).toBe(index.default);
    expect(rehype.rehypeFireOpal).toBe(rehype.default);
    const markdownIt = await load("./markdown-it");
    expect(Object.keys(markdownIt).sort()).toEqual([
      "default",
      "fromHighlighter",
      "setupMarkdownIt",
    ]);
    // 2.0's exports, all still there
    for (const k of [
      "compileTheme",
      "fenceLanguages",
      "FontStyle",
      "hasScopes",
      "highlightWithTheme",
      "isLoaded",
      "loadLanguages",
      "scopeTokenizerFor",
      "Theme",
      "themedHast",
      "default",
      "rehypeFireOpal",
    ])
      expect(index, k).toHaveProperty(k);
  });

  it("share one set of loaded languages", async () => {
    const [index, core, rehype] = await Promise.all([load("."), load("./core"), load("./rehype")]);
    await core.loadLanguages(["rust"]);
    expect(index.isLoaded("rust")).toBe(true);
    // the plugin loads what a tree uses, for every entry
    const tree = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "pre",
          properties: {},
          children: [
            {
              type: "element",
              tagName: "code",
              properties: { className: ["language-lua"] },
              children: [{ type: "text", value: "local x = 1" }],
            },
          ],
        },
      ],
    };
    const theme = {
      name: "t",
      settings: [{ settings: { foreground: "#111111", background: "#ffffff" } }],
    };
    await rehype.default({ theme })(tree);
    expect(core.isLoaded("lua")).toBe(true);
    expect(core.codeToHtml("local x = 1", { lang: "lua", theme })).toContain('class="line"');
  });

  it("import no package at run time (markdown-it neither), and core no adapter", () => {
    const graphs = Object.fromEntries(
      Object.entries(ENTRIES).map(([e]) => [e, staticGraph(built(e))]),
    );
    for (const [entry, graph] of Object.entries(graphs))
      expect(
        [...graph].filter((f) => f.startsWith("bare:")),
        entry,
      ).toEqual([]);
    const plugin = [...graphs["./rehype"]!].filter((f) => !graphs["./core"]!.has(f));
    // what the rehype entry adds to core: the plugin's chunk (and the entry itself)
    expect(plugin.length).toBeGreaterThan(0);
    for (const f of graphs["./core"]!)
      expect(fs.readFileSync(f, "utf8"), path.basename(f)).not.toMatch(
        /rehypeFireOpal|setupMarkdownIt/,
      );
  });

  it("`fire-opal compile` is the bin, the only one with the compiler (and Node's modules)", () => {
    expect(pkg.bin).toEqual({ "fire-opal": "dist/cli.js" });
    const cli = path.join(root, "dist/cli.js");
    expect(fs.readFileSync(cli, "utf8")).toMatch(/^#!\/usr\/bin\/env node\n/);
    expect(fs.statSync(cli).mode & 0o111).not.toBe(0);
    expect([...staticGraph(cli)].filter((f) => f.startsWith("bare:")).sort()).toEqual([
      "bare:node:fs",
      "bare:node:path",
      "bare:oniguruma-parser/parser",
    ]);
    expect(pkg.dependencies["oniguruma-parser"]).toBeDefined();
    expect(pkg.peerDependenciesMeta.shiki).toEqual({ optional: true });
    for (const entry of Object.keys(ENTRIES))
      for (const f of staticGraph(built(entry)))
        if (!f.startsWith("bare:"))
          expect(fs.readFileSync(f, "utf8"), `${entry}: ${path.basename(f)}`).not.toMatch(
            /function (translate|compileGrammar|compileLanguage)\(/,
          );
  });
});
