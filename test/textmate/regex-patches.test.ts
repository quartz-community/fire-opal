// The regex patches (scripts/textmate/regex-patches.ts): each still applies to Shiki's grammar, a
// stale one (its original source gone) is reported and skipped, and each patched grammar runs in
// linear time on the texts that made its original regex slow. Their equivalence with the originals
// under Oniguruma: scripts/textmate/check-patches.ts; the grammars' scopes against Shiki:
// scripts/textmate/check-grammars.ts.
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applyRegexPatches,
  REGEX_PATCHES,
  type RegexPatch,
} from "../../scripts/textmate/regex-patches";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import { LANGS, LOADERS } from "../../src/textmate/grammars/index";
import { linear } from "./linear";

const require = createRequire(import.meta.url);
const langs = path.join(path.dirname(require.resolve("@shikijs/langs/python")), "..");
async function shikiGrammar(name: string): Promise<any> {
  const mod = (await import(pathToFileURL(path.join(langs, "dist", name + ".mjs")).href)).default;
  return mod.find((g: any) => g.name === name);
}

describe("regex patches: applying them", () => {
  it("each applies to Shiki's grammar, which is left as it is", async () => {
    for (const p of REGEX_PATCHES) {
      const g = await shikiGrammar(p.grammar);
      const before = JSON.stringify(g);
      const { grammar, applied, stale } = applyRegexPatches(p.grammar, g, [p]);
      expect(stale, p.grammar).toEqual([]);
      expect(applied).toEqual([p]);
      let rule = grammar;
      for (const k of p.rule.split("/")) rule = rule[k];
      expect(rule[p.key]).toBe(p.replacement);
      expect(JSON.stringify(g)).toBe(before);
    }
  });

  it("a stale patch (its original source or rule gone) is reported and skipped", () => {
    const g = {
      scopeName: "source.x",
      patterns: [{ include: "#a" }],
      repository: { a: { patterns: [{ match: "(a+)+b", name: "x" }] } },
    };
    const patch: RegexPatch = {
      grammar: "x",
      rule: "repository/a/patterns/0",
      key: "match",
      original: "(a+)+b",
      replacement: "a+b",
      reason: "test",
      pieces: [],
      exhaustive: 0,
      slow: [],
    };
    const changed = { ...patch, original: "(a+)+c" };
    const missing = { ...patch, rule: "repository/b/patterns/0" };
    const res = applyRegexPatches("x", g, [changed, missing]);
    expect(res.applied).toEqual([]);
    expect(res.grammar).toBe(g);
    expect(res.stale).toHaveLength(2);
    expect(res.stale[0]).toMatch(
      /x repository\/a\/patterns\/0 \(match\): the source changed: "\(a\+\)\+b"/,
    );
    expect(res.stale[1]).toMatch(/repository\/b\/patterns\/0 \(match\): no such rule/);
    // (another grammar's patches aren't looked at)
    expect(applyRegexPatches("y", g, [changed]).stale).toEqual([]);
    const ok = applyRegexPatches("x", g, [patch]);
    expect(ok.stale).toEqual([]);
    expect(ok.grammar.repository.a.patterns[0]).toEqual({ match: "a+b", name: "x" });
    expect(g.repository.a.patterns[0]!.match).toBe("(a+)+b");
  });
});

async function runner(name: string): Promise<(code: string) => unknown> {
  const ids: string[] = [];
  const closure = (id: string) => {
    if (ids.includes(id)) return;
    ids.push(id);
    for (const e of LANGS[id]?.[1] ?? []) closure(e);
  };
  closure(name);
  const grammars = await Promise.all(ids.reverse().map(async (i) => (await LOADERS[i]!()).default));
  const reg = new Registry(grammars);
  const scope = LANGS[name]![0];
  return (code) => tokenize(reg, scope, code, new Emitter(scope));
}

describe("purescript (patched): linear time", async () => {
  const run = await runner("purescript");
  linear(run, {
    // (Shiki: 1.7 s at 1000 characters, 13 s at 2000)
    'nested `"(`': '"(',
    'nested `("`': '("',
    'nested `"(` with backslashes': '"(^\\',
  });
});

describe("slim (patched): linear time", async () => {
  const run = await runner("slim");
  linear(run, { "a/b": "a/b ", "escaped #": "a\\# " });
});
