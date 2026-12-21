// Dev-only: compiles Opal's own TextMate grammars (src/textmate/grammars-src/<name>.tmLanguage.json,
// MIT, written for Opal: see src/textmate/grammars-src/licenses.json) into
// src/textmate/grammars/<name>.ts for the engine, as scripts/textmate/gen-grammar.ts does for
// Shiki's (the same module format; this file has a copy of its compile step), and updates their
// entries in src/textmate/grammars/manifest.json. Run it after gen-grammar.ts, which writes Shiki's
// grammar of the same name.
//
// It also compiles the third-party grammars vendored in src/textmate/grammars-vendor/ (permissively
// licensed grammars for languages Prism has and Shiki hasn't; each one's repository, commit, path,
// licence, copyright and licence text in grammars-vendor/licenses.json) the same way: manifest
// entries with `source: "vendor"`, their fence names (the language's names in
// src/languages/registry.ts, and ALIASES below) as `aliases`, and the grammars of other scopes they
// include (Shiki's or vendored) as `embedded`. Rules other grammars include (`scope#rule`) are
// exported, injections compiled. It writes src/textmate/grammars/vendor.ts: each fence name's grammar and
// those it needs, for scopeTokenizerFor.
//   tsx scripts/textmate/gen-local.ts [name …]     (default: every grammar in grammars-src and
//   grammars-vendor; vendor.ts lists every vendored grammar in the manifest)
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { translate } from "./onig-to-js";

const SRC = path.join(import.meta.dirname, "../../src/textmate/grammars-src");
const VENDOR = path.join(import.meta.dirname, "../../src/textmate/grammars-vendor");
const OUT = path.join(import.meta.dirname, "../../src/textmate/grammars");
const REGISTRY = path.join(import.meta.dirname, "../../src/languages/registry.ts");

/** Fence names for vendored grammars besides the language's names in Opal's registry. */
const ALIASES: Record<string, string[]> = {
  dot: ["graphviz"],
  bro: ["zeek"],
  "plant-uml": ["puml"],
  robotframework: ["robot-framework"],
  "go-module": ["gomod"],
  "icu-message-format": ["icu"],
  "dns-zone-file": ["zone"],
  qsharp: ["q#"],
  sml: ["standard-ml"],
  "firestore-security-rules": ["firestore"],
};

type Cap = [number, string, string, number];
type Ref = number | string;

/** A grammar's rules and regexes in the engine's format (gen-grammar.ts's compileGrammar). */
function compileGrammar(
  g: any,
  exported: ReadonlySet<string> = new Set(),
): { data: any; deps: string[]; failures: string[] } {
  const out: { rules: any[]; regexes: any[] } = { rules: [], regexes: [] };
  const ids = new Map<any, number>();
  const regexIds = new Map<string, number>();
  const deps = new Set<string>();
  const failures: string[] = [];

  function regex(src: string, keep: Set<number>, endOf?: Map<number, number>) {
    let t;
    try {
      try {
        t = translate(src, keep, endOf);
      } catch (e) {
        // (a quantified lookaround, `(?=x)?`: Oniguruma takes it, the parser doesn't)
        const wrapped = wrapQuantifiedLookarounds(src);
        if (wrapped === src) throw e;
        t = translate(wrapped, keep, endOf);
      }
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
  const injections: Array<[string, number]> = [];
  for (const [sel, r] of Object.entries<any>(g.injections ?? {}))
    injections.push([sel, ruleId(r, repository)]);
  const ex: Record<string, number> = {};
  for (const name of [...exported].sort()) {
    const r = repository[name];
    if (r) ex[name] = ruleId(r, repository);
  }
  if (g.embeddedLangs?.length) data.embedded = g.embeddedLangs;
  if (injections.length) data.injections = injections;
  if (Object.keys(ex).length) data.exports = ex;
  data.rules = out.rules;
  data.regexes = out.regexes;
  return { data, deps: [...deps].sort(), failures };
}

/**
 * `src` with each quantified lookaround (`(?=x)?`, `(?<!x)*`, …) in a non-capturing group
 * (`(?:(?=x))?`): the same in Oniguruma (the group adds no capture), and a regex the parser reads.
 */
function wrapQuantifiedLookarounds(src: string): string {
  const opens: number[] = [];
  const wraps: Array<[number, number]> = [];
  let inClass = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") i++;
    else if (inClass) {
      if (c === "[") inClass++;
      else if (c === "]") inClass--;
    } else if (c === "[") inClass = 1;
    else if (c === "(") opens.push(i);
    else if (c === ")") {
      const at = opens.pop();
      if (
        at !== undefined &&
        /^\(\?(=|!|<=|<!)/.test(src.slice(at, at + 4)) &&
        /[?*+{]/.test(src[i + 1] ?? "")
      )
        wraps.push([at, i + 1]);
    }
  }
  // (inserted from the end: nested ones keep their offsets)
  const inserts = wraps.flatMap(([a, b]): Array<[number, string]> => [
    [a, "(?:"],
    [b, ")"],
  ]);
  let out = src;
  for (const [at, text] of inserts.sort((x, y) => y[0] - x[0]))
    out = out.slice(0, at) + text + out.slice(at);
  return out;
}

const rawJson = (json: string) =>
  json.replace(
    /[^\x20-\x7e]|`|\$(?=\{)/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );

const names = process.argv.slice(2);
const list = (dir: string) =>
  fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".tmLanguage.json"))
    .map((f) => f.slice(0, -".tmLanguage.json".length))
    .sort();
const own = list(SRC);
const vendored = fs.existsSync(VENDOR) ? list(VENDOR) : [];
const sources = new Map<string, any>();
for (const [dir, ns] of [
  [SRC, own],
  [VENDOR, vendored],
] as const)
  for (const n of ns)
    sources.set(n, JSON.parse(fs.readFileSync(path.join(dir, n + ".tmLanguage.json"), "utf8")));
const vendorLicenses: Record<string, any> = vendored.length
  ? JSON.parse(fs.readFileSync(path.join(VENDOR, "licenses.json"), "utf8"))
  : {};
const manifestFile = path.join(OUT, "manifest.json");
const manifest: Record<string, any> = JSON.parse(fs.readFileSync(manifestFile, "utf8"));

// the rules each scope's grammar exports: those any local grammar includes as `scope#rule`
const exportsOf = new Map<string, Set<string>>();
{
  const seen = new Set<any>();
  const walk = (r: any) => {
    if (!r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    if (Array.isArray(r)) return r.forEach(walk);
    if (typeof r.include === "string") {
      const m = /^([^#$][^#]*)#(.+)$/.exec(r.include);
      if (m) {
        if (!exportsOf.has(m[1]!)) exportsOf.set(m[1]!, new Set());
        exportsOf.get(m[1]!)!.add(m[2]!);
      }
    }
    for (const v of Object.values(r)) walk(v);
  };
  for (const g of sources.values()) walk(g);
}

// grammar names by scope: Shiki's (the manifest), then the local ones
const byScope = new Map<string, string>();
for (const [n, m] of Object.entries<any>(manifest))
  if (!byScope.has(m.scope)) byScope.set(m.scope, n);
for (const [n, g] of sources) byScope.set(g.scopeName, n);

// a language's names in Opal's registry (`{ names: ["dot", "gv"], definition: … }`)
const registryNames = new Map<string, string[]>();
for (const m of fs.readFileSync(REGISTRY, "utf8").matchAll(/names: \[([^\]]*)\]/g)) {
  const ns = [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
  for (const n of ns) registryNames.set(n, ns);
}

/** Rules a grammar exports: a local one's (exportsOf), a generated Shiki module's (`"exports":{…}`). */
function exportedBy(scope: string): Set<string> {
  const local = exportsOf.get(scope);
  const n = byScope.get(scope);
  if (sources.has(n!) || !n) return local ?? new Set();
  const m = /"exports":\{([^}]*)\}/.exec(fs.readFileSync(path.join(OUT, n + ".ts"), "utf8"));
  return new Set(m ? [...m[1]!.matchAll(/"([^"]+)":/g)].map((x) => x[1]!) : []);
}
/** Whether any of `g`'s includes of `scope` resolves: the whole grammar, or a rule it exports. */
function reaches(g: any, scope: string): boolean {
  let found = false;
  const seen = new Set<any>();
  const walk = (r: any) => {
    if (found || !r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    if (Array.isArray(r)) return r.forEach(walk);
    if (typeof r.include === "string") {
      const [s, rule] = r.include.split("#");
      if (s === scope && (!rule || exportedBy(scope).has(rule))) found = true;
    }
    for (const v of Object.values(r)) walk(v);
  };
  walk(g);
  return found;
}

let failed = 0;
for (const name of names.length ? names : [...own, ...vendored]) {
  const g = sources.get(name);
  if (!g) throw new Error(`no grammar ${name} in grammars-src or grammars-vendor`);
  const isVendor = vendored.includes(name);
  const { data, deps, failures } = compileGrammar(g, exportsOf.get(g.scopeName));
  // (vendored grammars: the display name stays in the manifest, the module's name is the file's)
  if (isVendor) data.name = name;
  const embedded = isVendor
    ? [
        ...new Set(
          deps
            .filter((d) => reaches(g, d))
            .map((d) => byScope.get(d))
            .filter((d): d is string => !!d),
        ),
      ].sort()
    : [];
  if (embedded.length) data.embedded = embedded;
  for (const f of failures) console.log(`${name}: ${f.slice(0, 300)}`);
  failed += failures.length;
  const lic = vendorLicenses[name];
  if (isVendor && !lic) throw new Error(`${name}: not in grammars-vendor/licenses.json`);
  const header = isVendor
    ? `// Generated by scripts/textmate/gen-local.ts from ${lic.url} ` +
      `(${lic.license}; src/textmate/grammars-vendor/${name}.tmLanguage.json, licence in ` +
      `grammars-vendor/licenses.json): do not edit.\n`
    : `// Generated by scripts/textmate/gen-local.ts from Opal's own ${name} grammar ` +
      `(src/textmate/grammars-src/${name}.tmLanguage.json, MIT): do not edit.\n`;
  const src =
    header +
    `// ${g.scopeName}: ${data.rules.length} rules, ${data.regexes.length} regexes.\n` +
    `import type { GrammarData } from "../engine";\n\n` +
    `const grammar: GrammarData = JSON.parse(String.raw\`${rawJson(JSON.stringify(data))}\`);\nexport default grammar;\n`;
  fs.writeFileSync(path.join(OUT, name + ".ts"), src);
  const prev = manifest[name] ?? {};
  const aliases = isVendor
    ? lic.sibling
      ? []
      : [...new Set([...(registryNames.get(name) ?? []), ...(ALIASES[name] ?? [])])].filter(
          (a) => a !== name,
        )
    : (prev.aliases ?? []);
  manifest[name] = {
    scope: g.scopeName,
    ...(isVendor
      ? g.name
        ? { display: g.name }
        : {}
      : prev.display
        ? { display: prev.display }
        : {}),
    ...(aliases.length ? { aliases } : {}),
    ...(isVendor
      ? embedded.length
        ? { embedded }
        : {}
      : g.embeddedLangs?.length
        ? { embedded: g.embeddedLangs }
        : {}),
    ...(deps.length ? { includes: deps } : {}),
    bundled: prev.bundled ?? true,
    ...(isVendor ? { source: "vendor", license: lic.license } : { own: true }),
    ...(isVendor && lic.sibling ? { sibling: true } : {}),
    rules: data.rules.length,
    regexes: data.regexes.length,
    bytes: src.length,
    gzip: gzipSync(src).length,
    ...(failures.length ? { untranslated: failures.length } : {}),
  };
  console.log(`${name}: ${data.rules.length} rules, ${data.regexes.length} regexes`);
}
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1) + "\n");

// src/textmate/grammars/vendor.ts: each vendored language's fence names, scope and grammars (its own and,
// transitively, those it embeds), as the manifest lists them
{
  const langs = Object.keys(manifest)
    .filter((n) => manifest[n].source === "vendor" && !manifest[n].sibling)
    .sort();
  const needed = (n: string, acc = new Set<string>()): Set<string> => {
    if (acc.has(n) || !manifest[n]) return acc;
    acc.add(n);
    for (const e of manifest[n].embedded ?? []) needed(e, acc);
    return acc;
  };
  const modules = new Set<string>();
  const rows: string[] = [];
  const fence: Array<[string, string]> = [];
  for (const n of langs) {
    const all = [...needed(n)];
    all.forEach((m) => modules.add(m));
    rows.push(
      `  ${JSON.stringify(n)}: [${JSON.stringify(manifest[n].scope)}, [${all.map(ident).join(", ")}]],`,
    );
    for (const a of [n, ...(manifest[n].aliases ?? [])]) fence.push([a.toLowerCase(), n]);
  }
  const imports = [...modules]
    .sort()
    .map((m) => `import ${ident(m)} from "./${m}";`)
    .join("\n");
  const out =
    `// Generated by scripts/textmate/gen-local.ts: do not edit. The vendored TextMate grammars\n` +
    `// (src/textmate/grammars-vendor/, licences in its licenses.json) by fence name: each language's\n` +
    `// root scope and the grammars it needs (its own first, then those it includes).\n` +
    `import type { GrammarData } from "../engine";\n${imports}\n\n` +
    `/** Vendored languages: root scope, grammars. */\n` +
    `export const VENDOR_LANGUAGES: Record<string, readonly [string, readonly GrammarData[]]> = {\n${rows.join("\n")}\n};\n\n` +
    `/** Fence names (lower case, aliases included) to the vendored language. */\n` +
    `export const VENDOR_NAMES: Record<string, string> = {\n${fence
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([a, n]) => `  ${JSON.stringify(a)}: ${JSON.stringify(n)},`)
      .join("\n")}\n};\n`;
  fs.writeFileSync(path.join(OUT, "vendor.ts"), out);
}
if (failed) process.exitCode = 1;

/** A module's import name. */
function ident(name: string): string {
  return "g_" + name.replace(/[^A-Za-z0-9]/g, "_");
}
