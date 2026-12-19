import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Pattern } from "../../src/core/grammar";
import { json } from "../../src/languages/json";
import { compareLanguage, comparePattern, randomText, rng } from "./fuzz";
import { PIECES } from "./json-pieces";

const CASES = 20000;

describe("json: each matcher finds what its Prism regex finds", () => {
  for (const [type, value] of Object.entries(json)) {
    const patterns = (Array.isArray(value) ? value : [value]) as Pattern[];
    patterns.forEach((pattern, j) => {
      it(`${type}[${j}]`, () => {
        const random = rng(0x5eed + j);
        for (let n = 0; n < CASES; n++) {
          const text = randomText(random, PIECES, 12);
          const from = Math.floor(random() * (text.length + 1));
          const r = comparePattern(pattern, "json", type, j, text, from);
          if (!r.same) expect({ text, from, ours: r.mine }).toEqual({ text, from, ours: r.theirs });
        }
      });
    });
  }
});

describe("json: tokens are Obsidian's", () => {
  it("on random input", () => {
    const random = rng(42);
    for (let n = 0; n < CASES; n++) {
      const text = randomText(random, PIECES, 24);
      const r = compareLanguage(text, json, "json");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  });

  it("on real JSON files", () => {
    const files = installedPackageJsons(200);
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const r = compareLanguage(fs.readFileSync(f, "utf8"), json, "json");
      if (!r.same) expect({ f, tokens: r.ours }).toEqual({ f, tokens: r.theirs });
    }
  });
});

/**
 * Up to `limit` installed packages' package.json files. npm installs a flat `node_modules`; pnpm
 * (a workspace) links only the direct dependencies there and keeps the rest in the workspace
 * root's `node_modules/.pnpm/node_modules`, so this looks in every `node_modules` up the tree and
 * in scoped (`@scope/name`) folders.
 */
function installedPackageJsons(limit: number): string[] {
  const dirs: string[] = [];
  for (let dir = path.join(import.meta.dirname, "../.."); ; dir = path.dirname(dir)) {
    const modules = path.join(dir, "node_modules");
    dirs.push(modules, path.join(modules, ".pnpm", "node_modules"));
    if (path.dirname(dir) === dir) break;
  }
  const seen = new Set<string>();
  const files: string[] = [];
  const add = (packageDir: string) => {
    const file = path.join(packageDir, "package.json");
    if (!fs.existsSync(file)) return;
    const real = fs.realpathSync(file);
    if (seen.has(real)) return;
    seen.add(real);
    files.push(real);
  };
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (files.length >= limit) return files;
      if (name.startsWith(".")) continue;
      const entry = path.join(dir, name);
      if (name.startsWith("@")) {
        for (const scoped of fs.readdirSync(entry)) add(path.join(entry, scoped));
      } else add(entry);
    }
  }
  return files;
}
