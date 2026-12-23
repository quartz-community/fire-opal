// Writes the documentation's language pages: docs/languages/<id>.md for every language (its names,
// scope, embedded languages, grammar origin and licence, and a sample highlighted by the site) and
// docs/languages/index.md, the table of them all. Generated: edit this script, not the pages.
//
// Samples, in order of preference (each page says where its sample comes from):
//   1. Shiki's grammar repository's samples/<id>.sample (MIT), at SHIKI_COMMIT;
//   2. PrismJS's examples/prism-<name>.html (MIT), at PRISM_TAG, for a name of the language Prism has;
//   3. scripts/docs/samples/<id>.txt, written for Fire Opal.
// Downloads are cached in .cache/docs-samples/ (git-ignored).
//
//   npx tsx scripts/docs/gen-languages.ts [--check]   (--check: fail if a page would change)
import fs from "node:fs";
import path from "node:path";
import { ALIASES, BUNDLED, LANGS } from "../../src/textmate/grammars/index";
import { OTHER_NAMES } from "../../src/textmate/index";

const root = path.join(import.meta.dirname, "../..");
const OUT = path.join(root, "docs/languages");
const CACHE = path.join(root, ".cache/docs-samples");
const OWN = path.join(root, "scripts/docs/samples");
const SHIKI_REPO = "shikijs/textmate-grammars-themes";
const SHIKI_COMMIT = "a802b4c9bd797fff22b8a70ccc533b5ebdaa91d2";
const PRISM_REPO = "PrismJS/prism";
const PRISM_TAG = "v1.30.0";
const REPO_BLOB = "https://github.com/quartz-community/fire-opal/blob/main";
/** Longest sample shown, in lines: a longer one is cut at a blank line before this. */
const MAX_LINES = 60;

const check = process.argv.includes("--check");
const manifest: Record<string, { display?: string; scope: string; source?: string }> = JSON.parse(
  fs.readFileSync(path.join(root, "src/textmate/grammars/manifest.json"), "utf8"),
);
type Licence = {
  origin?: string;
  license?: string;
  repository?: string;
  source?: string;
};
const licences: Record<string, Licence> = JSON.parse(
  fs.readFileSync(path.join(root, "src/textmate/grammars/licenses.json"), "utf8"),
).grammars;

/** A file from GitHub at a commit or tag, cached; undefined if it doesn't exist. */
async function fetchCached(repo: string, ref: string, file: string): Promise<string | undefined> {
  const cached = path.join(CACHE, repo.replace("/", "__"), ref, file);
  const missing = cached + ".missing";
  if (fs.existsSync(cached)) return fs.readFileSync(cached, "utf8");
  if (fs.existsSync(missing)) return undefined;
  const url = `https://raw.githubusercontent.com/${repo}/${ref}/${file}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch((e) => e as Error);
    if (!(res instanceof Error) && (res.ok || res.status === 404)) {
      fs.mkdirSync(path.dirname(cached), { recursive: true });
      if (res.status === 404) {
        fs.writeFileSync(missing, "");
        return undefined;
      }
      const text = await res.text();
      fs.writeFileSync(cached, text);
      return text;
    }
    if (attempt === 3)
      throw new Error(`${url}: ${res instanceof Error ? res.message : res.status}`);
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");

/** A Prism example page's code blocks, as text. */
function prismCode(html: string): string {
  const blocks = [...html.matchAll(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/g)].map(
    (m) => unescape(m[1]!.replace(/<[^>]+>/g, "")).replace(/^\n+|\s+$/g, ""),
  );
  return blocks.filter(Boolean).join("\n\n");
}

/** At most MAX_LINES lines, cut at a blank line where there is one in the second half. */
function trimmed(code: string): string {
  const lines = code.replace(/\r\n?/g, "\n").replace(/\s+$/, "").split("\n");
  if (lines.length <= MAX_LINES) return lines.join("\n");
  let cut = MAX_LINES;
  for (let i = MAX_LINES; i > MAX_LINES / 2; i--)
    if (lines[i]!.trim() === "") {
      cut = i;
      break;
    }
  return lines.slice(0, cut).join("\n").replace(/\s+$/, "");
}

/** A code block of `code` in `lang`, its fence longer than any run of backticks in it. */
function block(code: string, lang: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${lang}\n${code}\n${fence}`;
}

const names: Record<string, string[]> = {};
for (const id of BUNDLED) names[id] = [id];
for (const [name, id] of [...Object.entries(ALIASES), ...Object.entries(OTHER_NAMES)])
  if (names[id] && !names[id].includes(name)) names[id].push(name);
const display = (id: string) => manifest[id]?.display ?? id;
const ORIGIN: Record<string, string> = {
  shiki: "Shiki's grammar",
  opal: "Fire Opal's own grammar",
  vendor: "a vendored grammar",
};
const cell = (s: string) => s.replace(/\|/g, "\\|");

const pages = new Map<string, string>();
const sources = { shiki: 0, prism: 0, own: 0 };
for (const id of BUNDLED) {
  let sample: string | undefined;
  let from = "";
  const shiki = await fetchCached(SHIKI_REPO, SHIKI_COMMIT, `samples/${id}.sample`);
  if (shiki?.trim()) {
    sample = shiki;
    from = `[Shiki's samples](https://github.com/${SHIKI_REPO}/blob/${SHIKI_COMMIT}/samples/${id}.sample) (MIT)`;
    sources.shiki++;
  } else {
    for (const name of names[id]!) {
      const html = await fetchCached(PRISM_REPO, PRISM_TAG, `examples/prism-${name}.html`);
      const code = html && prismCode(html);
      if (code) {
        sample = code;
        from = `[PrismJS's examples](https://github.com/${PRISM_REPO}/blob/${PRISM_TAG}/examples/prism-${name}.html) (MIT)`;
        sources.prism++;
        break;
      }
    }
  }
  if (!sample) {
    const own = path.join(OWN, `${id}.txt`);
    if (!fs.existsSync(own))
      throw new Error(`no sample for ${id}: write ${path.relative(root, own)}`);
    sample = fs.readFileSync(own, "utf8");
    from = "written for Fire Opal";
    sources.own++;
  }

  const lic = licences[id] ?? {};
  const origin = ORIGIN[lic.origin ?? manifest[id]?.source ?? "shiki"] ?? "a grammar";
  const embedded = (LANGS[id]?.[1] ?? []).filter((e) => BUNDLED.includes(e));
  // own grammars' sources are paths in this repository
  const source =
    lic.source && !/^https?:/.test(lic.source) ? `${REPO_BLOB}/${lic.source}` : lic.source;
  const grammar = source
    ? `[${lic.repository?.replace(/^https:\/\/github\.com\//, "") ?? "source"}](${source})`
    : (lic.repository ?? "");
  const rows = [
    ["Names", names[id]!.map((n) => `\`${n}\``).join(", ")],
    ["Scope", `\`${LANGS[id]![0]}\``],
    ...(embedded.length
      ? [["Embeds", embedded.map((e) => `[[languages/${e}\\|${cell(display(e))}]]`).join(", ")]]
      : []),
    ["Grammar", `${origin}${grammar ? ": " + grammar : ""}`],
    ["Licence", lic.license ? `\`${lic.license}\`` : "see LICENSE-THIRD-PARTY.md"],
  ];
  pages.set(
    `${id}.md`,
    [
      "---",
      `title: ${JSON.stringify(display(id))}`,
      "---",
      "",
      "<!-- Generated by scripts/docs/gen-languages.ts: do not edit. -->",
      "",
      "|  |  |",
      "| --- | --- |",
      ...rows.map(([k, v]) => `| ${k} | ${v} |`),
      "",
      "## Sample",
      "",
      block(trimmed(sample), id),
      "",
      `Sample: ${from}.`,
      "",
    ].join("\n"),
  );
}

const sorted = [...BUNDLED].sort((a, b) =>
  display(a).localeCompare(display(b), "en", { sensitivity: "base" }),
);
pages.set(
  "index.md",
  [
    "---",
    "title: Languages",
    "---",
    "",
    "<!-- Generated by scripts/docs/gen-languages.ts: do not edit. -->",
    "",
    `Fire Opal has ${BUNDLED.length} languages. Each page shows the language's names, where its grammar`,
    "comes from, and a sample highlighted by Fire Opal (through this site's Quartz).",
    "",
    `Samples come from Shiki's grammar repository (${sources.shiki}), PrismJS's examples (${sources.prism}),`,
    `both MIT-licensed, or were written for Fire Opal (${sources.own}); each page links to its source.`,
    "",
    "| Language | Names |",
    "| --- | --- |",
    ...sorted.map(
      (id) =>
        `| [[languages/${id}\\|${cell(display(id))}]] | ${names[id]!.map((n) => `\`${cell(n)}\``).join(", ")} |`,
    ),
    "",
  ].join("\n"),
);

let changed = 0;
const existing = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => f.endsWith(".md")) : [];
for (const f of existing)
  if (!pages.has(f)) {
    changed++;
    if (check) console.error(`would remove docs/languages/${f}`);
    else fs.rmSync(path.join(OUT, f));
  }
fs.mkdirSync(OUT, { recursive: true });
for (const [f, text] of pages) {
  const file = path.join(OUT, f);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) continue;
  changed++;
  if (check) console.error(`would write docs/languages/${f}`);
  else fs.writeFileSync(file, text);
}
console.log(
  `${pages.size - 1} languages (samples: Shiki ${sources.shiki}, Prism ${sources.prism}, own ${sources.own}); ` +
    `${changed} file(s) ${check ? "out of date" : "written"}`,
);
if (check && changed) process.exit(1);
