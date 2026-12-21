// Dev-only: compiles the grammars Opal ships that aren't Shiki's into src/textmate/grammars/<id>.ts
// (the same modules scripts/textmate/gen-grammar.ts writes from Shiki's grammars; the compilation is
// scripts/textmate/compile.ts), updates their entries in src/textmate/grammars/manifest.json, the
// merged src/textmate/grammars/licenses.json and LICENSE-THIRD-PARTY.md (scripts/textmate/licenses.ts),
// and the catalogue (scripts/textmate/catalog.ts). A local grammar replaces Shiki's of the same id:
// gen-grammar.ts skips it.
//
// Input (one directory per origin; the file name is Opal's id for the language, the grammar's own
// `name` is ignored and its `scopeName` used as it is):
//   src/textmate/grammars-src/<id>.tmLanguage.json     Opal's own grammars (MIT, written for Opal)
//   src/textmate/grammars-vendor/<id>.tmLanguage.json  third-party grammars under permissive
//                                                      licences, as upstream has them (plist / YAML /
//                                                      CSON converted to JSON, nothing else changed)
// Each directory has a licenses.json: { "<id>": record }, a record being
//   { "license": SPDX id, "copyright": [the licence's copyright lines, as written],
//     "repository": URL, "source": URL of the file (at the commit, for vendored ones),
//     "commit"?: full SHA, "licenseUrl"?: URL of the licence file at the commit,
//     "licenseText"?: path (from the repository root) of the licence's full text when it isn't a
//     standard one (a vendored LICENSE as upstream has it), "notes"?: string, "basedOn"?: [what an
//     own grammar was written from],
//     "display"?: the language's name, "aliases"?: [other names] }
// (display and aliases otherwise from the grammar's own `displayName` and `aliases`, else Shiki's
// for that id, if it has one). A local grammar's injections compile as Shiki's do; its id and
// aliases are public names of the TextMate mode, loaded lazily through the catalogue like any other
// grammar (nothing imports a grammar module statically).
//
// Manifest fields of a local grammar: scope, display, aliases, embedded (the ids of the grammars it
// includes, loaded with it), includes (their scopes), bundled: true, source: "opal" | "vendor",
// rules, regexes, bytes, gzip (untranslated: regexes that couldn't be translated).
//   tsx scripts/textmate/gen-local.ts [id …]     (default: every local grammar)
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { writeCatalog } from "./catalog";
import { compileGrammar, exportsOf, grammarModule, sizes } from "./compile";
import { writeLicenses } from "./licenses";

const root = path.join(import.meta.dirname, "../..");
const OUT = path.join(root, "src/textmate/grammars");
/** The local grammars' directories, by the manifest's `source`. */
export const LOCAL_DIRS = {
  opal: path.join(root, "src/textmate/grammars-src"),
  vendor: path.join(root, "src/textmate/grammars-vendor"),
} as const;

/**
 * Shiki's grammars Opal never ships: GPL (ada, gnuplot, nginx, org, racket, v, ahk2), MPL-2.0 (hcl,
 * terraform, bird2, rhai: copyleft per file) or without a licence (dax, glsl, tcl). Each has a local
 * replacement.
 */
export const EXCLUDED = [
  "ada",
  "gnuplot",
  "nginx",
  "org",
  "racket",
  "v",
  "ahk2",
  "dax",
  "glsl",
  "tcl",
  "hcl",
  "terraform",
  "bird2",
  "rhai",
];

export interface LocalGrammar {
  id: string;
  origin: keyof typeof LOCAL_DIRS;
  file: string;
  grammar: any;
  record: any;
}

/** Every local grammar, by id (an id in both directories is an error). */
export function localGrammars(): Map<string, LocalGrammar> {
  const out = new Map<string, LocalGrammar>();
  for (const [origin, dir] of Object.entries(LOCAL_DIRS) as Array<
    [LocalGrammar["origin"], string]
  >) {
    if (!fs.existsSync(dir)) continue;
    const records = readRecords(dir);
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith(".tmLanguage.json")) continue;
      const id = f.slice(0, -".tmLanguage.json".length);
      if (out.has(id)) throw new Error(`${id}: in both ${out.get(id)!.file} and ${dir}`);
      if (!records[id]) throw new Error(`${id}: no record in ${dir}/licenses.json`);
      const file = path.join(dir, f);
      out.set(id, {
        id,
        origin,
        file,
        grammar: JSON.parse(fs.readFileSync(file, "utf8")),
        record: records[id],
      });
    }
  }
  return out;
}

export function readRecords(dir: string): Record<string, any> {
  const file = path.join(dir, "licenses.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const only = process.argv.slice(2);
  const local = localGrammars();
  const manifestFile = path.join(OUT, "manifest.json");
  const manifest: Record<string, any> = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  // Shiki's display names and aliases (for local grammars of the same id)
  const require = createRequire(import.meta.url);
  const shikiDir = path.dirname(require.resolve("shiki/package.json"));
  const { bundledLanguagesInfo } = await import(
    pathToFileURL(path.join(shikiDir, "dist/index.mjs")).href
  );
  const info = new Map<string, any>(bundledLanguagesInfo.map((l: any) => [l.id, l]));
  // repository rules other grammars include: Shiki's grammars' includes of these count too
  const langsDir = path.resolve(
    path.dirname(
      createRequire(path.join(shikiDir, "package.json")).resolve("@shikijs/langs/python"),
    ),
    "..",
  );
  const shikiGrammars: any[] = [];
  for (const f of fs.readdirSync(path.join(langsDir, "dist")))
    if (f.endsWith(".mjs") && f !== "index.mjs")
      shikiGrammars.push(
        ...(await import(pathToFileURL(path.join(langsDir, "dist", f)).href)).default,
      );
  const exported = exportsOf([...shikiGrammars, ...[...local.values()].map((l) => l.grammar)]);
  // scopes to ids, for the grammars a local one includes
  const idOfScope = new Map<string, string>();
  for (const [id, m] of Object.entries<any>(manifest))
    if (!idOfScope.has(m.scope)) idOfScope.set(m.scope, id);
  for (const l of local.values()) idOfScope.set(l.grammar.scopeName, l.id);

  let failed = 0;
  for (const l of local.values()) {
    if (only.length && !only.includes(l.id)) continue;
    const g = { ...l.grammar, name: l.id };
    const { data, deps, failures } = compileGrammar(g, exported);
    for (const f of failures) console.log(`  ${l.id}: ${f.slice(0, 300)}`);
    failed += failures.length;
    const embedded: string[] = [];
    for (const scope of deps) {
      const id = idOfScope.get(scope);
      if (id === undefined)
        console.log(`  ${l.id}: includes ${scope}, which Opal has no grammar for`);
      else if (id !== l.id && !embedded.includes(id)) embedded.push(id);
    }
    if (embedded.length) data.embedded = embedded;
    const rel = path.relative(root, l.file);
    const src = grammarModule(
      l.origin === "opal"
        ? `Generated by scripts/textmate/gen-local.ts from Opal's own ${l.id} grammar (${rel}, MIT)`
        : `Generated by scripts/textmate/gen-local.ts from ${rel} (${l.record.repository}, ${l.record.license})`,
      g.scopeName,
      data,
    );
    fs.writeFileSync(path.join(OUT, l.id + ".ts"), src);
    const prev = manifest[l.id] ?? {};
    const display =
      l.record.display ?? l.grammar.displayName ?? info.get(l.id)?.name ?? prev.display;
    const aliases =
      l.record.aliases ?? l.grammar.aliases ?? info.get(l.id)?.aliases ?? prev.aliases;
    manifest[l.id] = {
      scope: g.scopeName,
      ...(display ? { display } : {}),
      ...(aliases?.length ? { aliases } : {}),
      ...(embedded.length ? { embedded } : {}),
      ...(deps.length ? { includes: deps } : {}),
      ...(g.injectTo ? { injectTo: g.injectTo } : {}),
      bundled: true,
      source: l.origin,
      rules: data.rules.length,
      regexes: data.regexes.length,
      ...sizes(src),
      ...(failures.length ? { untranslated: failures.length } : {}),
    };
    console.log(`${l.id}: ${data.rules.length} rules, ${data.regexes.length} regexes`);
  }
  // a local grammar that's gone: its entry goes too
  for (const [id, m] of Object.entries<any>(manifest))
    if ((m.source === "opal" || m.source === "vendor") && !local.has(id)) {
      delete manifest[id];
      fs.rmSync(path.join(OUT, id + ".ts"), { force: true });
    }
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1) + "\n");
  writeCatalog();
  writeLicenses(local);
  if (failed) process.exitCode = 1;
}
