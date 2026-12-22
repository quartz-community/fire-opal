// Dev-only: the licences of the grammars Opal ships, merged into src/textmate/grammars/licenses.json
// and written out as LICENSE-THIRD-PARTY.md's "TextMate grammars" part (the part before it, Prism's,
// is kept as it is). Sources: Shiki's grammars' records (written by
// scripts/textmate/grammar-licenses.ts from tm-grammars), corrected by licenses-checked.json where
// tm-grammars found no licence; the local grammars' records (the licenses.json of
// src/textmate/grammars-src/ and grammars-vendor/, see gen-local.ts). One record per grammar module
// of the manifest, each with its `origin` ("shiki", "opal", "vendor"). Licence texts:
// scripts/textmate/licence-texts/ (one per licence; NOTICE files of Shiki's Apache-2.0 grammars in
// notices/), a vendored grammar's own licence file and NOTICE file where it has them
// (grammars-vendor/licenses/: the licence files printed once per text, those whose terms are the same
// but for their copyright lines together). The one generator of LICENSE-THIRD-PARTY.md's grammar
// part. gen-local.ts runs it.
//   tsx scripts/textmate/licenses.ts
import fs from "node:fs";
import path from "node:path";
import { type LocalGrammar, localGrammars } from "./gen-local";
import { REGEX_PATCHES } from "./regex-patches";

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
    // (what Opal changed in it: the regexes it patches, scripts/textmate/regex-patches.ts)
    const { modifications: _m, ...kept } = r;
    const changes = REGEX_PATCHES.filter((p) => p.grammar === id).map(
      (p) => `rule ${p.rule}'s ${p.key} regex rewritten to match the same, ${p.reason}`,
    );
    out[id] = {
      ...kept,
      origin: "shiki",
      ...(changes.length ? { modifications: changes } : {}),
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
  Unlicense: { title: "The Unlicense", texts: ["Unlicense.txt"] },
  "LicenseRef-TextMate-bundle-grant": {
    title: "The TextMate bundles' licence",
    texts: ["LicenseRef-TextMate-bundle-grant.txt"],
  },
};

const md = (s: string) => s.replace(/</g, "&lt;");

/**
 * A licence text's terms: from its first "Permission" / "Redistribution" / "TERMS AND CONDITIONS"
 * on (an Apache-2.0 text up to "END OF TERMS AND CONDITIONS": the appendix is a how-to), letters
 * only: texts that differ only in their copyright lines have the same terms.
 */
function terms(text: string): string {
  const start = text.search(/Permission|Redistribution|TERMS AND CONDITIONS|In jurisdictions/);
  let t = start >= 0 ? text.slice(start) : text;
  const end = t.indexOf("END OF TERMS AND CONDITIONS");
  if (end >= 0) t = t.slice(0, end);
  return t.toLowerCase().replace(/[^a-z]+/g, "");
}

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
      ? `[${md(r.repository?.replace("https://github.com/", "") ?? "source")}](${/[()]/.test(r.source) ? `<${r.source}>` : r.source})`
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
      .map((l: string) => md(l.replace(/\s+/g, " ")))
      .join("; ");
    // (what Opal changed in a vendored grammar, besides converting it to JSON, or in Shiki's)
    const changes = (r.modifications ?? []).filter((m: string) => !m.startsWith("Converted from"));
    const used = r.sibling
      ? ` Included by ${r.usedBy.map((u: string) => `\`${u}\``).join(", ")}.`
      : "";
    s += `- ${name}: ${src}, ${r.license}${copyright ? `. ${copyright}` : ""}.${used}${changes.length ? ` Changed: ${md(changes.join("; "))}${/[.)]$/.test(changes[changes.length - 1]) ? "" : "."}` : ""}\n`;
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
  // NOTICE files: Shiki's Apache-2.0 grammars' (licence-texts/notices/), vendored grammars' own
  const notices = new Map<string, string>();
  for (const f of fs.readdirSync(path.join(TEXTS, "notices")))
    if (f.endsWith(".NOTICE"))
      notices.set(f.slice(0, -".NOTICE".length), path.join(TEXTS, "notices", f));
  for (const id of ids)
    if (records[id].noticeText) notices.set(id, path.join(root, records[id].noticeText));
  if (notices.size) {
    s += `\n### NOTICE files\n\nThe NOTICE files of Apache-2.0 grammars' repositories, at the grammars' commits.\n`;
    for (const id of [...notices.keys()].sort())
      s +=
        `\n#### \`${id}\`\n\n` +
        "```\n" +
        fs.readFileSync(notices.get(id)!, "utf8").trimEnd() +
        "\n```\n";
  }
  // vendored grammars' licence files: each text once, with the grammars it covers
  const groups = new Map<string, { text: string; ids: string[] }>();
  for (const id of ids.filter((i) => records[i].licenseText)) {
    const text = fs.readFileSync(path.join(root, records[id].licenseText), "utf8");
    const key = records[id].license + "\n" + terms(text);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { text, ids: [] }));
    g.ids.push(id);
  }
  if (groups.size) {
    s += `\n### Vendored grammars' licence files\n\nAs their repositories have them, at the grammars' commits; a text whose terms several grammars share (their copyright lines differ: see the list above) is given once, as the first of them has it.\n`;
    for (const { text, ids: covered } of groups.values())
      s +=
        `\n#### ${records[covered[0]!].license}: ${covered.map((u) => `\`${u}\``).join(", ")}\n\n` +
        "```\n" +
        text.trimEnd() +
        "\n```\n";
  }
  fs.writeFileSync(file, s);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename))
  writeLicenses(localGrammars());
