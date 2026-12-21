// Dev-only: compiles Opal's own TextMate grammars (src/textmate/grammars-src/<name>.tmLanguage.json,
// MIT, written for Opal from each language's documentation) into src/textmate/grammars/<name>.ts,
// the same modules scripts/textmate/gen-grammar.ts writes from Shiki's grammars, and updates their
// entries in src/textmate/grammars/manifest.json (`source: "opal"`). The compilation is
// gen-grammar.ts's (vscode-textmate's rule numbering, regexes translated by onig-to-js.ts), for
// self-contained grammars: no other grammar's rules, no injections, no embedded languages.
//   tsx scripts/textmate/gen-local.ts [name …]     (default: every grammar in grammars-src/)
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { translate } from "./onig-to-js";

const root = path.join(import.meta.dirname, "../..");
const SRC = path.join(root, "src/textmate/grammars-src");
const OUT = path.join(root, "src/textmate/grammars");

/** A capture: JS group, name, content name, patterns (an include-only rule; -1 for none). */
type Cap = [number, string, string, number];

export function compileGrammar(g: any): { data: any; failures: string[] } {
  const rules: any[] = [];
  const regexes: any[] = [];
  const ids = new Map<any, number>();
  const regexIds = new Map<string, number>();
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
      id = regexes.length;
      regexes.push(row);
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

  function ref(inc: string, repo: any): number {
    if (inc === "$self" || inc === "$base") return 0;
    if (inc.startsWith("#")) {
      const r = repo[inc.slice(1)];
      if (!r) throw new Error(`${g.scopeName}: no rule ${inc}`);
      return ruleId(r, repo);
    }
    throw new Error(`${g.scopeName}: includes another grammar (${inc})`);
  }

  function patterns(list: any[] | undefined, repo: any): number[] {
    return (list ?? []).map((p) => (p.include ? ref(p.include, repo) : ruleId(p, repo)));
  }

  function ruleId(desc: any, repo: any): number {
    let id = ids.get(desc);
    if (id !== undefined) return id;
    id = rules.length;
    ids.set(desc, id);
    rules.push(null);
    if (desc.repository) repo = { ...repo, ...desc.repository };
    if (desc.match) {
      const re = regex(desc.match, keepOf(desc.captures, desc.name));
      rules[id] = [
        0,
        re.id,
        renameGroups(desc.name, re.groups),
        captures(desc.captures, re.groups, repo),
      ];
    } else if (desc.begin === undefined) {
      let pats = desc.patterns;
      if (pats === undefined && desc.include) pats = [{ include: desc.include }];
      rules[id] = [3, patterns(pats, repo)];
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
      rules[id] = row;
    }
    return id;
  }

  ruleId(g, g.repository ?? {});
  return { data: { name: g.name, scope: g.scopeName, rules, regexes }, failures };
}

/** JSON for a raw template literal (see gen-grammar.ts). */
const rawJson = (json: string) =>
  json.replace(
    /[^\x20-\x7e]|`|\$(?=\{)/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const only = process.argv.slice(2);
  const names = fs
    .readdirSync(SRC)
    .filter((f) => f.endsWith(".tmLanguage.json"))
    .map((f) => f.slice(0, -".tmLanguage.json".length))
    .filter((n) => !only.length || only.includes(n))
    .sort();
  const manifestFile = path.join(OUT, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  let failed = 0;
  for (const name of names) {
    const g = JSON.parse(fs.readFileSync(path.join(SRC, name + ".tmLanguage.json"), "utf8"));
    if (g.name !== name) throw new Error(`${name}: the grammar's name is ${g.name}`);
    const { data, failures } = compileGrammar(g);
    for (const f of failures) console.log(`  ${name}: ${f.slice(0, 300)}`);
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
      ...(prev.display ? { display: prev.display } : {}),
      ...(prev.aliases ? { aliases: prev.aliases } : {}),
      bundled: prev.bundled ?? true,
      source: "opal",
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
}
