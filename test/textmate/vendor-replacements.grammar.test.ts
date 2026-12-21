// The vendored grammars that replace Shiki's GPL and unlicensed ones (V, Tcl, gnuplot, DAX, GLSL,
// Org: src/textmate/grammars-vendor/, compiled by scripts/textmate/gen-local.ts) on the engine:
// they give the text back, a few constructs get their grammar's scopes, and the time they take
// grows linearly. Their scopes against Shiki's engine on the same grammars:
// scripts/textmate/check-local.ts.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import type { GrammarData } from "../../src/textmate/engine";
import { LANGS, LOADERS } from "../../src/textmate/grammars/index";

const FIX = path.join(import.meta.dirname, "fixtures/vendor");
const SAMPLES: Record<string, string> = {
  v: "sample.v",
  tcl: "sample.tcl",
  gnuplot: "sample.gp",
  dax: "sample.dax",
  glsl: "sample.glsl",
  org: "sample.org",
};

// the grammars' modules (and those they embed)
const modules = new Map<string, GrammarData>();
async function need(id: string): Promise<void> {
  if (modules.has(id)) return;
  modules.set(id, (await LOADERS[id]!()).default);
  for (const e of LANGS[id]![1]) await need(e);
}
for (const id of Object.keys(SAMPLES)) await need(id);

function runner(id: string) {
  const reg = new Registry();
  const seen = new Set<string>();
  const add = (i: string) => {
    if (seen.has(i)) return;
    seen.add(i);
    for (const e of LANGS[i]![1]) add(e);
    reg.add(modules.get(i)!);
  };
  add(id);
  const scope = LANGS[id]![0];
  return (code: string) => {
    const out = new Emitter(scope);
    tokenize(reg, scope, code, out);
    return out.tokens;
  };
}

/** Each token's text (trimmed) and scopes (the root left out). */
const scoped = (id: string, code: string) =>
  runner(id)(code).map((t) => [t.content.trim(), t.scopes.split(" ").slice(1).join(" ")]);

const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("vendored grammars", () => {
  for (const [id, file] of Object.entries(SAMPLES)) {
    const code = fs.readFileSync(path.join(FIX, file), "utf8");
    it(`${id}: gives the text back`, () => {
      const run = runner(id);
      for (const cut of [code.length, Math.floor(code.length / 2), Math.floor(code.length / 5)]) {
        const part = code.slice(0, cut);
        expect(
          run(part)
            .map((t) => t.content)
            .join(""),
        ).toBe(part);
      }
    });
    it(`${id}: linear time`, () => {
      const run = runner(id);
      // the sample over and over, and on one line; unclosed brackets and quotes (4 times the
      // text: about 5 times the time, as with Shiki's grammars on the engine)
      for (const unit of [code, code.replace(/\n/g, " "), '"(', "[{ a ", "'/*"]) {
        const small = unit.repeat(Math.ceil(20_000 / unit.length));
        const large = unit.repeat(Math.ceil(80_000 / unit.length));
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
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(12);
      }
    });
  }
});

describe("vendored grammars: scopes", () => {
  const read = (f: string) => fs.readFileSync(path.join(FIX, f), "utf8");
  it("v", () => {
    const s = scoped("v", read("sample.v"));
    expect(s).toContainEqual(["struct", "meta.definition.struct.v storage.type.struct.v"]);
    expect(s).toContainEqual(["str", "meta.definition.function.v entity.name.function.v"]);
    expect(s).toContainEqual(["return", "keyword.control.v"]);
  });
  it("tcl", () => {
    const s = scoped("tcl", read("sample.tcl"));
    expect(s).toContainEqual(["proc", "keyword.other.tcl"]);
    expect(s).toContainEqual(["greet", "entity.name.function.tcl"]);
  });
  it("gnuplot", () => {
    const s = scoped("gnuplot", read("sample.gp"));
    expect(s).toContainEqual(["sin", "support.function.gnuplot"]);
    expect(s).toContainEqual(["plot", "keyword.other.command.gnuplot"]);
  });
  it("dax", () => {
    const s = scoped("dax", read("sample.dax"));
    expect(s).toContainEqual(["CALCULATE", "support.function.dax"]);
    expect(s).toContainEqual(["RETURN", "keyword.control.statement.dax"]);
  });
  it("glsl", () => {
    const s = scoped("glsl", read("sample.glsl"));
    expect(s).toContainEqual(["uniform", "storage.modifier.glsl"]);
    expect(s).toContainEqual(["gl_Position", "variable.language.glsl"]);
    expect(s).toContainEqual(["clamp", "support.function.glsl"]);
  });
  it("org, with a Python block", () => {
    const s = scoped("org", read("sample.org"));
    expect(s).toContainEqual(["TODO", "markup.heading.1.org keyword.other.todo.org"]);
    expect(s).toContainEqual(["bold", "markup.bold.org markup.bold.content.org"]);
    expect(s).toContainEqual([
      "def",
      "meta.embedded.block.python.org meta.embedded.block.python meta.function.python storage.type.function.python",
    ]);
  });
});
