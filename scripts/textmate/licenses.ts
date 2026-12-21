// Dev-only: the licences of the grammars Opal ships, merged into src/textmate/grammars/licenses.json:
// Shiki's (written by scripts/textmate/grammar-licenses.ts from tm-grammars) and the local ones
// (the licenses.json of src/textmate/grammars-src/ and grammars-vendor/, see gen-local.ts), one
// record per grammar module of the manifest, each with its `origin` ("shiki", "opal", "vendor").
// gen-local.ts runs it.
import fs from "node:fs";
import path from "node:path";
import type { LocalGrammar } from "./gen-local";

const root = path.join(import.meta.dirname, "../..");
const GRAMMARS = path.join(root, "src/textmate/grammars");

export function writeLicenses(local: ReadonlyMap<string, LocalGrammar>): void {
  const file = path.join(GRAMMARS, "licenses.json");
  const current = JSON.parse(fs.readFileSync(file, "utf8"));
  const manifest: Record<string, any> = JSON.parse(
    fs.readFileSync(path.join(GRAMMARS, "manifest.json"), "utf8"),
  );
  const out: Record<string, any> = {};
  for (const id of Object.keys(manifest).sort()) {
    const l = local.get(id);
    if (l) {
      const { display: _d, aliases: _a, ...record } = l.record;
      out[id] = { origin: l.origin, ...record };
    } else {
      const r = current.grammars[id];
      if (!r || r.origin === "opal" || r.origin === "vendor")
        throw new Error(`${id}: no licence record (scripts/textmate/grammar-licenses.ts)`);
      out[id] = { origin: "shiki", ...r };
    }
  }
  fs.writeFileSync(file, JSON.stringify({ from: current.from, grammars: out }, null, 1) + "\n");
}
