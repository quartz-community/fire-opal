// Dev-only: compiles Shiki's TextMate grammars (@shikijs/langs, every grammar Shiki bundles, embedded
// ones included) into src/textmate/grammars/<name>.ts, one module per grammar, for the engine
// (src/textmate/engine.ts). A module has the grammar's rules as vscode-textmate compiles them (match,
// begin/end, begin/while and include-only rules; captures with their patterns), each pattern list
// with its includes: rules of the grammar by number, other grammars' by scope (`source.css`,
// `source.css#rule`, `$base`), resolved by the engine against the grammars loaded; its injections;
// and the regexes in JavaScript (scripts/textmate/onig-to-js.ts), with where each can start.
// Also writes src/textmate/grammars/manifest.json (names, scopes, aliases, embedded languages,
// sizes) and src/textmate/grammars/licenses.json (each grammar's source and licence).
//   tsx scripts/textmate/gen-grammar.ts [name …]     (default: all; SHIKI_DIR as for the parity scripts)
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { translate } from "./onig-to-js";

const require = createRequire(import.meta.url);
const shikiDir = process.env.SHIKI_DIR ?? path.dirname(require.resolve("shiki/package.json"));
const langsDir = path.resolve(
  path.dirname(createRequire(path.join(shikiDir, "package.json")).resolve("@shikijs/langs/python")),
  "..",
);
const langsVersion: string = JSON.parse(
  fs.readFileSync(path.join(langsDir, "package.json"), "utf8"),
).version;
const OUT = path.join(import.meta.dirname, "../../src/textmate/grammars");

// ------------------------------------------------------------------------------------------------
// the grammars: every module of @shikijs/langs, each an array of the grammar and those it embeds

const grammars = new Map<string, any>();
for (const f of fs.readdirSync(path.join(langsDir, "dist")).sort()) {
  if (!f.endsWith(".mjs") || f === "index.mjs") continue;
  const mod = (await import(pathToFileURL(path.join(langsDir, "dist", f)).href)).default;
  for (const g of mod) if (!grammars.has(g.name)) grammars.set(g.name, g);
}
const byScope = new Map<string, any>();
for (const g of grammars.values()) if (!byScope.has(g.scopeName)) byScope.set(g.scopeName, g);
const { bundledLanguagesInfo } = await import(
  pathToFileURL(path.join(shikiDir, "dist/index.mjs")).href
);
const info = new Map<string, any>(bundledLanguagesInfo.map((l: any) => [l.id, l]));

// repository rules other grammars include (`source.x#name`): each grammar exports those
const exported = new Map<string, Set<string>>();
{
  const seen = new Set<any>();
  const walk = (r: any) => {
    if (!r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    if (Array.isArray(r)) return r.forEach(walk);
    if (typeof r.include === "string") {
      const m = /^([^#$][^#]*)#(.+)$/.exec(r.include);
      if (m) {
        if (!exported.has(m[1]!)) exported.set(m[1]!, new Set());
        exported.get(m[1]!)!.add(m[2]!);
      }
    }
    for (const v of Object.values(r)) walk(v);
  };
  for (const g of grammars.values()) walk(g);
}

// ------------------------------------------------------------------------------------------------
// one grammar

/** A capture: JS group, name, content name, patterns (an include-only rule; -1 for none). */
type Cap = [number, string, string, number];
/** A pattern: a rule of this grammar, another grammar's (`scope`, `scope#rule`, `$base`), -1 missing. */
type Ref = number | string;

interface Out {
  /** match: [0, regex, name, captures] */
  rules: any[];
  regexes: string[];
}

const stats = { regexes: 0, failed: 0 };

function compileGrammar(g: any): { data: any; deps: string[]; failures: string[] } {
  const out: Out = { rules: [], regexes: [] };
  const ids = new Map<any, number>();
  const regexIds = new Map<string, number>();
  const deps = new Set<string>();
  const failures: string[] = [];

  function regex(src: string, keep: Set<number>, endOf?: Map<number, number>) {
    stats.regexes++;
    let t;
    try {
      t = translate(src, keep, endOf);
    } catch (e) {
      stats.failed++;
      failures.push(`${(e as Error).message} :: ${src}`);
      // a regex that can't be translated never matches (reported)
      t = translate("(?!)", new Set());
    }
    // (a list of words is looked up: its source isn't needed)
    // (a list of words is looked up: its source isn't needed; tests of one character at the start
    // are the engine's)
    const row = [
      t.kw ? "" : t.lead ? t.lead.src : t.src,
      t.lead && !t.kw ? t.lead.flags : t.flags,
      t.first,
      t.firstAtStart,
      t.ws,
      t.prev,
      t.req,
      t.lit ?? "",
      t.second,
      t.kw ? JSON.stringify(t.kw) : "",
      t.lead && !t.kw ? JSON.stringify(t.lead.guards) : "",
    ];
    while (row.length > 2 && row[row.length - 1] === "") row.pop();
    const key = JSON.stringify(row);
    let id = regexIds.get(key);
    if (id === undefined) {
      id = out.regexes.length;
      out.regexes.push(row as any);
      regexIds.set(key, id);
    }
    return { id, groups: t.groups };
  }

  /** Groups something reads: captures, `$n` in names, the end's back references. */
  function keepOf(caps: any, ...names: Array<string | undefined>): Set<number> {
    const k = new Set<number>();
    for (const [key, v] of Object.entries<any>(caps ?? {})) {
      if (/^\d+$/.test(key)) k.add(Number(key));
      // (a capture's name may have other captures' text in it)
      names.push(v?.name, v?.contentName);
    }
    for (const n of names)
      if (n) for (const m of n.matchAll(/\$(\d+)|\$\{(\d+):/g)) k.add(Number(m[1] ?? m[2]));
    return k;
  }
  const renameGroups = (name: string | undefined, map: Map<number, number>) =>
    (name ?? "").replace(/\$(\d+)|\$\{(\d+):/g, (all, a, b) => {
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

  /** A rule's number (vscode-textmate's getCompiledRuleId: one per rule object, first repository wins). */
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
      const tail: string = isWhile ? desc.while : desc.end || "\uFFFF";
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
  const injections: Array<[string, number]> = [];
  for (const [sel, r] of Object.entries<any>(g.injections ?? {}))
    injections.push([sel, ruleId(r, repository)]);
  const ex: Record<string, number> = {};
  for (const name of [...(exported.get(g.scopeName) ?? [])].sort()) {
    const r = repository[name];
    if (r) ex[name] = ruleId(r, repository);
  }
  // the languages it embeds (Shiki loads them with it) and those it can embed when loaded
  if (g.embeddedLangs?.length) data.embedded = g.embeddedLangs;
  if (g.embeddedLangsLazy?.length) data.embeddedLazy = g.embeddedLangsLazy;
  if (injections.length) data.injections = injections;
  if (g.injectTo) data.injectTo = g.injectTo;
  // (an array reads as its items joined by commas, as vscode-textmate's matcher reads it)
  if (g.injectionSelector) data.injectionSelector = String(g.injectionSelector);
  if (Object.keys(ex).length) data.exports = ex;
  // the root's and exports' kinds, +4 where it has patterns whatever grammars are loaded (a match
  // rule among them, or a rule that has: other grammars include it without reading the rules)
  const sure = new Map<number, boolean>();
  const hasPatterns = (id: number, visiting: Set<number>): boolean => {
    const row = out.rules[id];
    if (row[0] === 0) return true;
    if (sure.get(id)) return true;
    visiting.add(id);
    const refs: Ref[] = row[0] === 3 ? row[1] : row[6];
    const yes = refs.some(
      (r) => typeof r === "number" && r >= 0 && !visiting.has(r) && hasPatterns(r, visiting),
    );
    visiting.delete(id);
    if (yes) sure.set(id, true);
    return yes;
  };
  const heads: Record<string, number> = {};
  for (const id of [0, ...Object.values(ex)])
    heads[id] = out.rules[id][0] + (hasPatterns(id, new Set()) ? 4 : 0);
  data.heads = heads;
  data.rules = out.rules;
  data.regexes = out.regexes;
  return { data, deps: [...deps].sort(), failures };
}

// ------------------------------------------------------------------------------------------------

/**
 * JSON for a raw template literal (String.raw: backslashes stay as they are): only printable ASCII,
 * with no backtick or `${` (each JSON escapes of the same characters, inside its strings).
 */
const rawJson = (json: string) =>
  json.replace(
    /[^\x20-\x7e]|`|\$(?=\{)/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );

const only = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const manifest: Record<string, any> = {};
const prevManifest = fs.existsSync(path.join(OUT, "manifest.json"))
  ? JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8"))
  : {};
const allFailures: string[] = [];
for (const [name, g] of grammars) {
  if (only.length && !only.includes(name)) {
    if (prevManifest[name]) manifest[name] = prevManifest[name];
    continue;
  }
  const { data, deps, failures } = compileGrammar(g);
  for (const f of failures) allFailures.push(`${name}: ${f}`);
  // the rules and regexes as JSON in a string: parsed when first needed (see GrammarData's body)
  const { rules, regexes, ...head } = data;
  const body = JSON.stringify([rules, regexes]);
  const src =
    `// Generated by scripts/textmate/gen-grammar.ts from Shiki's ${name} grammar (@shikijs/langs ${langsVersion}): do not edit.\n` +
    `// ${g.scopeName}: ${data.rules.length} rules, ${data.regexes.length} regexes. The grammar's licence: see licenses.json.\n` +
    `import type { GrammarData } from "../engine";\n\n` +
    `const grammar: GrammarData = {\n  ...${rawJson(JSON.stringify(head))},\n  body: String.raw\`${rawJson(body)}\`,\n};\nexport default grammar;\n`;
  fs.writeFileSync(path.join(OUT, name + ".ts"), src);
  const l = info.get(name);
  manifest[name] = {
    scope: g.scopeName,
    ...(l ? { display: l.name } : {}),
    ...(l?.aliases?.length ? { aliases: l.aliases } : {}),
    ...(g.embeddedLangs?.length ? { embedded: g.embeddedLangs } : {}),
    ...(g.embeddedLangsLazy?.length ? { embeddedLazy: g.embeddedLangsLazy } : {}),
    ...(deps.length ? { includes: deps } : {}),
    ...(g.injectTo ? { injectTo: g.injectTo } : {}),
    bundled: !!l,
    rules: data.rules.length,
    regexes: data.regexes.length,
    bytes: src.length,
    gzip: gzipSync(src).length,
    ...(failures.length ? { untranslated: failures.length } : {}),
  };
}
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
console.log(
  `${Object.keys(manifest).length} grammars, ${stats.regexes} regexes, ${stats.failed} not translated`,
);
for (const f of allFailures.slice(0, 60)) console.log("  " + f.slice(0, 300));
