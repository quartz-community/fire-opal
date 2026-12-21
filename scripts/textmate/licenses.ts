// Dev-only: the licences of the grammars Opal ships, merged into src/textmate/grammars/licenses.json
// and written out as LICENSE-THIRD-PARTY.md's "TextMate grammars" part (the part before it, Prism's,
// is kept as it is). Sources: Shiki's grammars' records (written by
// scripts/textmate/grammar-licenses.ts from tm-grammars), corrected by licenses-checked.json where
// tm-grammars found no licence; the local grammars' records (the licenses.json of
// src/textmate/grammars-src/ and grammars-vendor/, see gen-local.ts). One record per grammar module
// of the manifest, each with its `origin` ("shiki", "opal", "vendor"). Licence texts:
// scripts/textmate/licence-texts/ (one per licence; NOTICE files of Apache-2.0 grammars in
// notices/), a vendored grammar's own licence file where it has one. gen-local.ts runs it.
//   tsx scripts/textmate/licenses.ts
import fs from "node:fs";
import path from "node:path";
import { type LocalGrammar, localGrammars } from "./gen-local";

const root = path.join(import.meta.dirname, "../..");
const GRAMMARS = path.join(root, "src/textmate/grammars");
const TEXTS = path.join(import.meta.dirname, "licence-texts");

export function writeLicenses(local: ReadonlyMap<string, LocalGrammar>): void {
  const file = path.join(GRAMMARS, "licenses.json");
  const current = JSON.parse(fs.readFileSync(file, "utf8"));
  const checked = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "licenses-checked.json"), "utf8"),
  );
  const manifest: Record<string, any> = JSON.parse(
    fs.readFileSync(path.join(GRAMMARS, "manifest.json"), "utf8"),
  );
  const out: Record<string, any> = {};
  for (const id of Object.keys(manifest).sort()) {
    const l = local.get(id);
    if (l) {
      const { display: _d, aliases: _a, ...record } = l.record;
      out[id] = { origin: l.origin, ...record };
      continue;
    }
    const r = current.grammars[id];
    if (!r || r.origin === "opal" || r.origin === "vendor")
      throw new Error(`${id}: no licence record (scripts/textmate/grammar-licenses.ts)`);
    const c = checked.grammars[id];
    out[id] = {
      ...r,
      origin: "shiki",
      ...(c
        ? {
            license: c.license,
            copyright: c.copyright,
            ...(c.attribution ? { attribution: c.attribution } : {}),
            checked: checked.checked,
            evidence: c.evidence,
          }
        : {}),
    };
  }
  for (const [id, r] of Object.entries<any>(out))
    if (!LICENCES[r.license]) throw new Error(`${id}: licence ${r.license} has no text`);
  fs.writeFileSync(file, JSON.stringify({ from: current.from, grammars: out }, null, 1) + "\n");
  writeNotices(out, manifest);
}

/** The licences grammars are under, each with its text and how the notices name it. */
const LICENCES: Record<string, { title: string; texts: string[] }> = {
  MIT: { title: "MIT License", texts: ["MIT.txt"] },
  ISC: { title: "ISC License", texts: ["ISC.txt"] },
  "BSD-2-Clause": { title: 'BSD 2-Clause "Simplified" License', texts: ["BSD-2-Clause.txt"] },
  "BSD-3-Clause": { title: 'BSD 3-Clause "New" or "Revised" License', texts: ["BSD-3-Clause.txt"] },
  "Apache-2.0": { title: "Apache License 2.0", texts: ["Apache-2.0.txt"] },
  "Apache-2.0 WITH LLVM-exception": {
    title: "Apache License 2.0 with LLVM Exceptions",
    texts: ["Apache-2.0.txt", "LLVM-exception.txt"],
  },
  "MPL-2.0": { title: "Mozilla Public License 2.0", texts: ["MPL-2.0.txt"] },
  "LicenseRef-TextMate-bundle-grant": {
    title: "The TextMate bundles' licence",
    texts: ["LicenseRef-TextMate-bundle-grant.txt"],
  },
};

const md = (s: string) => s.replace(/</g, "&lt;");

/**
 * A copyright line (tm-grammars takes every line of the licence text that starts like one: not
 * those of the licence's own wording).
 */
const isCopyrightLine = (l: string) =>
  /^(copyright\b|\(c\)|©)/i.test(l) &&
  !/copyright (notice|license|holders?|owner|statement)|copyright\s*$|liable|retain/i.test(l);

function writeNotices(records: Record<string, any>, manifest: Record<string, any>): void {
  const file = path.join(root, "LICENSE-THIRD-PARTY.md");
  const prev = fs.readFileSync(file, "utf8");
  const head = prev.slice(0, prev.indexOf("## TextMate grammars")).trimEnd();
  const ids = Object.keys(records).sort();
  const count = (o: string) => ids.filter((id) => records[id].origin === o).length;
  let s = `${head}

## TextMate grammars

The TextMate mode's grammars (\`src/textmate/grammars/\`, in the package \`dist/\`) are compiled from TextMate grammars: their rules, with their regular expressions rewritten for JavaScript. Each keeps its own licence:

- ${count("shiki")} come from the grammars Shiki distributes (\`@shikijs/langs\` 4.7.0; their sources and licences as tm-grammars 1.33.0 records them, corrected where it found none: \`scripts/textmate/licenses-checked.json\`). Shiki's GPL grammars (Ada, gnuplot, nginx, Org, Racket, V, AutoHotkey v2), its MPL-2.0 ones (HCL, Terraform, BIRD 2, Rhai) and those without a licence (DAX, GLSL, Tcl) are not shipped: Opal has its own or another grammar for each.
- ${count("vendor")} are third-party grammars under permissive licences (\`src/textmate/grammars-vendor/\`, pinned to a commit).
- ${count("opal")} are Opal's own (\`src/textmate/grammars-src/\`), under Opal's MIT licence.

\`src/textmate/grammars/licenses.json\` in the repository has every grammar's record (source file at its commit, licence, copyright lines, evidence). The licences' texts follow the list.

`;
  for (const id of ids) {
    const r = records[id];
    const name = manifest[id]?.display ? `${manifest[id].display} (\`${id}\`)` : `\`${id}\``;
    const src = r.source?.startsWith("http")
      ? `[${md(r.repository?.replace("https://github.com/", "") ?? "source")}](${r.source})`
      : r.origin === "opal"
        ? "Opal"
        : md(r.source ?? "");
    const copyright = [
      // (tm-grammars' lines filtered; checked and local records' as they are)
      ...(r.copyright ?? []).filter(
        (l: string) => r.origin !== "shiki" || r.checked || isCopyrightLine(l),
      ),
      ...(r.attribution ? [r.attribution] : []),
    ]
      .map(md)
      .join("; ");
    s += `- ${name}: ${src}, ${r.license}${copyright ? `. ${copyright}` : ""}\n`;
  }
  s += `\n### Licence texts\n\nEach grammar's copyright lines are in the list above; the texts are the licences' own.\n`;
  const used = [...new Set(ids.map((id) => records[id].license as string))].sort();
  for (const lic of used) {
    const { title, texts } = LICENCES[lic]!;
    const users = ids.filter((id) => records[id].license === lic);
    s += `\n#### ${title} (${lic})\n\nGrammars: ${users.map((u) => `\`${u}\``).join(", ")}.\n`;
    if (lic === "MPL-2.0")
      s +=
        "\nThe Source Code Form of these grammars is available at their source repositories (linked above), at the commits given.\n";
    for (const t of texts)
      s += "\n```\n" + fs.readFileSync(path.join(TEXTS, t), "utf8").trimEnd() + "\n```\n";
  }
  const notices = fs
    .readdirSync(path.join(TEXTS, "notices"))
    .filter((f) => f.endsWith(".NOTICE"))
    .sort();
  if (notices.length) {
    s += `\n### NOTICE files\n\nThe NOTICE files of Apache-2.0 grammars' repositories, at the grammars' commits.\n`;
    for (const f of notices)
      s +=
        `\n#### \`${f.slice(0, -".NOTICE".length)}\`\n\n` +
        "```\n" +
        fs.readFileSync(path.join(TEXTS, "notices", f), "utf8").trimEnd() +
        "\n```\n";
  }
  const own = ids.filter((id) => records[id].licenseText);
  if (own.length) {
    s += `\n### Vendored grammars' licence files\n\nAs their repositories have them, at the grammars' commits.\n`;
    for (const id of own)
      s +=
        `\n#### \`${id}\` (${records[id].repository})\n\n` +
        "```\n" +
        fs.readFileSync(path.join(root, records[id].licenseText), "utf8").trimEnd() +
        "\n```\n";
  }
  fs.writeFileSync(file, s);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename))
  writeLicenses(localGrammars());
