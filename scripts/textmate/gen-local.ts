// Dev-only: compiles Opal's own TextMate grammars (src/textmate/grammars-src/<name>.tmLanguage.json,
// MIT, written for Opal: see src/textmate/grammars-src/licenses.json) into
// src/textmate/grammars/<name>.ts for the engine, as scripts/textmate/gen-grammar.ts does for
// Shiki's (the same module format; this file has a copy of its compile step), and updates their
// entries in src/textmate/grammars/manifest.json. Run it after gen-grammar.ts, which writes Shiki's
// grammar of the same name. A grammar's `displayName` and `aliases` (other fence names: Prism's),
// as in Shiki's language objects, go into its manifest entry.
//   tsx scripts/textmate/gen-local.ts [name …]     (default: every grammar in grammars-src)
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { translate } from "./onig-to-js";

const SRC = path.join(import.meta.dirname, "../../src/textmate/grammars-src");
const OUT = path.join(import.meta.dirname, "../../src/textmate/grammars");

type Cap = [number, string, string, number];
type Ref = number | string;

/** A grammar's rules and regexes in the engine's format (gen-grammar.ts's compileGrammar). */
function compileGrammar(g: any): { data: any; deps: string[]; failures: string[] } {
  const out: { rules: any[]; regexes: any[] } = { rules: [], regexes: [] };
  const ids = new Map<any, number>();
  const regexIds = new Map<string, number>();
  const deps = new Set<string>();
  const failures: string[] = [];

  function regex(src: string, keep: Set<number>, endOf?: Map<number, number>) {
    let t;
    try {
      t = translate(src, keep, endOf);
    } catch (e) {
      failures.push(`${(e as Error).message} :: ${src}`);
      t = translate("(?!)", new Set());
    }
    const row = [
      t.kw ? "" : t.src,
      t.flags,
      t.first,
      t.firstAtStart,
      t.ws,
      t.prev,
      t.req,
      t.lit ?? "",
      t.second,
      t.kw ? JSON.stringify(t.kw) : "",
    ];
    while (row.length > 2 && row[row.length - 1] === "") row.pop();
    const key = JSON.stringify(row);
    let id = regexIds.get(key);
    if (id === undefined) {
      id = out.regexes.length;
      out.regexes.push(row);
      regexIds.set(key, id);
    }
    return { id, groups: t.groups };
  }

  function keepOf(caps: any, ...names: Array<string | undefined>): Set<number> {
    const k = new Set<number>();
    for (const [key, v] of Object.entries<any>(caps ?? {})) {
      if (/^\d+$/.test(key)) k.add(Number(key));
      names.push(v?.name, v?.contentName);
    }
    for (const n of names)
      if (n) for (const m of n.matchAll(/\$(\d+)|\$\{(\d+):/g)) k.add(Number(m[1] ?? m[2]));
    return k;
  }
  const renameGroups = (name: string | undefined, map: Map<number, number>) =>
    (name ?? "").replace(/\$(\d+)|\$\{(\d+):/g, (_all, a, b) => {
      const n = Number(a ?? b);
      const js = n === 0 ? 0 : map.get(n);
      if (js === undefined) return a !== undefined ? "$99" : "${99:";
      return a !== undefined ? "$" + js : "${" + js + ":";
    });

  function captures(c: any, map: Map<number, number>, repo: any): Cap[] | 0 {
    if (!c) return 0;
    const res: Cap[] = [];
    for (const [k, v] of Object.entries<any>(c)) {
      if (!/^\d+$/.test(k) || !v) continue;
      const n = Number(k);
      const js = n === 0 ? 0 : map.get(n);
      if (js === undefined) continue;
      const pats = v.patterns ? ruleId(v, repo) : -1;
      if (!v.name && !v.contentName && pats < 0) continue;
      res.push([js, renameGroups(v.name, map), renameGroups(v.contentName, map), pats]);
    }
    res.sort((a, b) => a[0] - b[0]);
    return res.length ? res : 0;
  }

  function ref(inc: string, repo: any): Ref {
    if (inc === "$self") return 0;
    if (inc === "$base") return "$base";
    if (inc.startsWith("#")) {
      const r = repo[inc.slice(1)];
      if (!r) failures.push(`missing rule ${inc}`);
      return r ? ruleId(r, repo) : -1;
    }
    const hash = inc.indexOf("#");
    const scope = hash < 0 ? inc : inc.slice(0, hash);
    if (scope === g.scopeName) {
      if (hash < 0) return 0;
      const r = g.repository?.[inc.slice(hash + 1)];
      return r ? ruleId(r, g.repository) : -1;
    }
    deps.add(scope);
    return inc;
  }

  function patterns(list: any[] | undefined, repo: any): Ref[] {
    return (list ?? []).map((p) => (p.include ? ref(p.include, repo) : ruleId(p, repo)));
  }

  function ruleId(desc: any, repo: any): number {
    let id = ids.get(desc);
    if (id !== undefined) return id;
    id = out.rules.length;
    ids.set(desc, id);
    out.rules.push(null);
    if (desc.repository) repo = { ...repo, ...desc.repository };
    if (desc.match) {
      const re = regex(desc.match, keepOf(desc.captures, desc.name));
      out.rules[id] = [
        0,
        re.id,
        renameGroups(desc.name, re.groups),
        captures(desc.captures, re.groups, repo),
      ];
    } else if (desc.begin === undefined) {
      let pats = desc.patterns;
      if (pats === undefined && desc.include) pats = [{ include: desc.include }];
      out.rules[id] = [3, patterns(pats, repo)];
    } else {
      const isWhile = !!desc.while;
      const tail: string = isWhile ? desc.while : desc.end || "￿";
      const beginCaps = desc.beginCaptures || desc.captures;
      const tailCaps = (isWhile ? desc.whileCaptures : desc.endCaptures) || desc.captures;
      const keep = keepOf(beginCaps, desc.name, desc.contentName);
      for (const m of tail.matchAll(/\\(\d+)/g)) keep.add(Number(m[1]));
      const begin = regex(desc.begin, keep);
      const beginMap = new Map(begin.groups);
      beginMap.set(0, 0);
      const end = regex(tail, keepOf(tailCaps), /\\\d/.test(tail) ? beginMap : undefined);
      const row: any[] = [
        isWhile ? 2 : 1,
        begin.id,
        renameGroups(desc.name, begin.groups),
        captures(beginCaps, begin.groups, repo),
        end.id,
        captures(tailCaps, end.groups, repo),
        patterns(desc.patterns, repo),
        renameGroups(desc.contentName, begin.groups),
        !isWhile && desc.applyEndPatternLast ? 1 : 0,
      ];
      while (row.length > 7 && !row[row.length - 1]) row.pop();
      out.rules[id] = row;
    }
    return id;
  }

  const repository = g.repository ?? {};
  ruleId(g, repository);
  const data: any = { name: g.name, scope: g.scopeName };
  // its injections (a template language's tags in its host language's strings)
  const injections: Array<[string, number]> = [];
  for (const [sel, r] of Object.entries<any>(g.injections ?? {}))
    injections.push([sel, ruleId(r, repository)]);
  if (g.embeddedLangs?.length) data.embedded = g.embeddedLangs;
  if (injections.length) data.injections = injections;
  data.rules = out.rules;
  data.regexes = out.regexes;
  return { data, deps: [...deps].sort(), failures };
}

const rawJson = (json: string) =>
  json.replace(
    /[^\x20-\x7e]|`|\$(?=\{)/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );

const names = process.argv.slice(2);
const all = fs
  .readdirSync(SRC)
  .filter((f) => f.endsWith(".tmLanguage.json"))
  .map((f) => f.slice(0, -".tmLanguage.json".length))
  .sort();
const manifestFile = path.join(OUT, "manifest.json");
const manifest: Record<string, any> = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
let failed = 0;
for (const name of names.length ? names : all) {
  const g = JSON.parse(fs.readFileSync(path.join(SRC, name + ".tmLanguage.json"), "utf8"));
  const { data, deps, failures } = compileGrammar(g);
  for (const f of failures) console.log(`${name}: ${f.slice(0, 300)}`);
  failed += failures.length;
  const src =
    `// Generated by scripts/textmate/gen-local.ts from Opal's own ${name} grammar ` +
    `(src/textmate/grammars-src/${name}.tmLanguage.json, MIT): do not edit.\n` +
    `// ${g.scopeName}: ${data.rules.length} rules, ${data.regexes.length} regexes.\n` +
    `import type { GrammarData } from "../engine";\n\n` +
    `const grammar: GrammarData = JSON.parse(String.raw\`${rawJson(JSON.stringify(data))}\`);\nexport default grammar;\n`;
  fs.writeFileSync(path.join(OUT, name + ".ts"), src);
  const prev = manifest[name] ?? {};
  manifest[name] = {
    scope: g.scopeName,
    ...((g.displayName ?? prev.display) ? { display: g.displayName ?? prev.display } : {}),
    ...((g.aliases ?? prev.aliases) ? { aliases: g.aliases ?? prev.aliases } : {}),
    ...(g.embeddedLangs?.length ? { embedded: g.embeddedLangs } : {}),
    ...(deps.length ? { includes: deps } : {}),
    bundled: prev.bundled ?? true,
    own: true,
    rules: data.rules.length,
    regexes: data.regexes.length,
    bytes: src.length,
    gzip: gzipSync(src).length,
    ...(failures.length ? { untranslated: failures.length } : {}),
  };
  console.log(`${name}: ${data.rules.length} rules, ${data.regexes.length} regexes`);
}
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1) + "\n");
if (failed) process.exitCode = 1;
