// The bundle loads each language module on first use (scripts/lazy-registry.ts); the parity
// suites run the sources, which import every language at once. This builds the bundle as
// `npm run build` does (into a temporary directory, so a stale dist/ can't hide anything) and
// checks it against the sources: every language name, the same tokens and HTML, and that
// importing it loads none of the registry's languages.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "tsup";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonical } from "./parity/fuzz";
import { corpus } from "./parity/corpus";
import * as source from "../src/prism";
import { REGISTRY } from "../src/languages/registry";
import { lazyRegistryPlugin } from "../scripts/lazy-registry";

type Api = typeof source;
const root = path.join(import.meta.dirname, "..");
let dir: string;
let bundle: Api;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "opal-bundle-"));
  await build({
    config: false,
    entry: { prism: path.join(root, "src/prism.ts") },
    format: ["esm"],
    splitting: true,
    target: "es2022",
    platform: "neutral",
    outDir: dir,
    dts: false,
    silent: true,
    esbuildPlugins: [lazyRegistryPlugin()],
  });
  bundle = (await import(path.join(dir, "prism.js"))) as Api;
}, 120_000);

afterAll(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

/** Code with a bit of everything: strings, comments, numbers, tags, operators, nesting. */
const SAMPLE = [
  `# comment\n// comment\n/* block */ -- dash ; semi % percent`,
  `function f(a, b) { return "str" + 'x' + 12.5e3 + 0x1F; } // end`,
  `<div class="a">text &amp; <b>bold</b></div>\n<?php echo $x; ?> {{ var }} {% tag %}`,
  `def g(x):\n    if x == 1: return [x, {"k": True}]\n\tend\nSELECT * FROM t WHERE a = 1;`,
  "```js\nlet a = 1;\n```\n# Heading\n- item *em* **strong** `code` [link](url)",
].join("\n");

const tokens = (api: Api, name: string, text: string) =>
  JSON.stringify(canonical(api.tokenizerFor(name)!(text)));

describe("the bundle (languages loaded on first use)", () => {
  it("loads no registry language at import", () => {
    // the first registry language's module is still uninitialized: its definition getter is
    // still on the bundle's `languages` (a loaded name becomes a plain property)
    const name = REGISTRY[0]!.names[0]!;
    const descriptor = Object.getOwnPropertyDescriptor(bundle.languages, name);
    expect(descriptor?.get).toBeTypeOf("function");
  });

  it("knows the same language names", () => {
    expect(Object.keys(bundle.languages).sort()).toEqual(Object.keys(source.languages).sort());
  });

  it("tokenizes every language as the sources do", () => {
    const names = Object.keys(source.languages);
    for (const name of names) {
      const texts = [
        SAMPLE,
        ...corpus(name)
          .slice(0, 2)
          .map((f) => fs.readFileSync(f, "utf8").slice(0, 4000)),
      ];
      for (const text of texts) {
        const ours = tokens(bundle, name, text);
        const expected = tokens(source, name, text);
        if (ours !== expected) expect({ name, text, ours }).toEqual({ name, text, ours: expected });
      }
    }
    expect(names.length).toBeGreaterThan(290);
  });

  it("renders as the sources do (wrap hooks: Markdown's fenced code)", () => {
    for (const name of ["markdown", "md", "javascript", "markup"]) {
      const a = JSON.stringify(bundle.toHast(bundle.tokenizerFor(name)!(SAMPLE), name));
      const b = JSON.stringify(source.toHast(source.tokenizerFor(name)!(SAMPLE), name));
      expect(a).toBe(b);
    }
  });
});
