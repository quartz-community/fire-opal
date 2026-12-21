// Dev-only: the generated grammars' sources and licences, for LICENSE-THIRD-PARTY.md, as
// src/textmate/grammars/licenses.json: per grammar its source (repository file at a commit), SPDX
// licence, licence URL and the copyright lines of its licence text, all from tm-grammars (the
// package Shiki's grammars come from: its index.js metadata and NOTICE, which has each licence's text;
// copyright lines are only those that text has).
//   tsx scripts/textmate/grammar-licenses.ts <unpacked tm-grammars package directory>
//   (npm pack tm-grammars@<version Shiki's @shikijs/langs was built from>, e.g. 1.33.0 for 4.7.0)
// Then run scripts/textmate/gen-local.ts: it merges the local grammars' licences in (and leaves
// out the Shiki grammars Opal doesn't ship).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dir = process.argv[2];
if (!dir) throw new Error("usage: grammar-licenses.ts <tm-grammars dir>");
const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
const { grammars, injections } = await import(pathToFileURL(path.join(dir, "index.js")).href);
const meta = new Map<string, any>(
  [...(grammars ?? []), ...(injections ?? [])].map((g: any) => [g.name, g]),
);

// NOTICE: blocks of "Files: a.json, b.json / License: url / SPDX: id / ---- / text"
const notice = fs.readFileSync(path.join(dir, "NOTICE"), "utf8");
const copyrights = new Map<string, string[]>();
for (const block of notice.split(/\n=+\n/)) {
  const files = /^Files:\s*(.+)$/m.exec(block);
  if (!files) continue;
  const text = block
    .split(/\n-+\n/)
    .slice(1)
    .join("\n");
  const lines = [
    ...new Set(
      text
        .split("\n")
        .map((l) => l.trim())
        .filter(
          (l) =>
            /^(copyright\b|\(c\)|©)/i.test(l) && !/\[yyyy\]|\{yyyy\}|<year>|\[name of/i.test(l),
        ),
    ),
  ];
  for (const f of files[1]!.split(/,\s*/)) copyrights.set(f.trim().replace(/\.json$/, ""), lines);
}

const root = path.join(import.meta.dirname, "../..");
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, "src/textmate/grammars/manifest.json"), "utf8"),
);
const out: Record<string, any> = {};
const missing: string[] = [];
for (const name of Object.keys(manifest).sort()) {
  const m = meta.get(name);
  if (!m) {
    missing.push(name);
    continue;
  }
  const repo = /^https:\/\/github\.com\/([^/]+\/[^/]+)\//.exec(m.source ?? "")?.[1];
  out[name] = {
    source: m.source,
    ...(repo ? { repository: "https://github.com/" + repo } : {}),
    license: m.license ?? null,
    ...(m.licenseUrl ? { licenseUrl: m.licenseUrl } : {}),
    copyright: copyrights.get(name) ?? [],
  };
}
fs.writeFileSync(
  path.join(root, "src/textmate/grammars/licenses.json"),
  JSON.stringify({ from: `tm-grammars ${pkg.version}`, grammars: out }, null, 1) + "\n",
);
console.log(
  `${Object.keys(out).length} grammars; not in tm-grammars: ${missing.join(", ") || "none"}`,
);
const byLicense = new Map<string, number>();
for (const g of Object.values<any>(out))
  byLicense.set(g.license ?? "(none given)", (byLicense.get(g.license ?? "(none given)") ?? 0) + 1);
console.log(
  [...byLicense]
    .sort((a, b) => b[1] - a[1])
    .map(([l, n]) => `${l}: ${n}`)
    .join(", "),
);
console.log(
  `without copyright lines: ${Object.entries<any>(out)
    .filter(([, g]) => !g.copyright.length)
    .map(([n]) => n)
    .join(", ")}`,
);
