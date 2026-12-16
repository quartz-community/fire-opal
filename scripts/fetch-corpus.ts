// Fetches real code to compare on, into the git-ignored .corpus/ (test/parity/corpus.ts reads it;
// nothing of it is committed):
// - RosettaCode's solutions (acmeism/RosettaCodeData, a pinned commit), for the languages in
//   test/corpus/rosetta.json (Prism id -> RosettaCode language): a sparse, blob-filtered clone
//   into .corpus/rosetta, a few seconds and a few MB per language;
// - files from GitHub repositories at pinned commits, listed in test/corpus/github.json (Prism id
//   -> repositories, commits, paths: Obsidian themes' SCSS, LaTeX from Obsidian plugins, well-known
//   projects' Makefiles), into .corpus/github/<id>/<repo>/<path>.
// - Prism v1.30.0's own test fixtures (tests/languages/<id>/*.test), their code into
//   .corpus/prism/<id>/.
// Usage: tsx scripts/fetch-corpus.ts [prism ids…]   (default: the mapped languages we have)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** The RosettaCodeData commit the corpus is taken from (2026-07-16). */
export const ROSETTA_COMMIT = "1d475861d7141ef2fafff293d9339f56e4b0f5db";
const REPO = "https://github.com/acmeism/RosettaCodeData.git";

const root = path.join(import.meta.dirname, "..");
const dir = path.join(root, ".corpus/rosetta");
const mapping = JSON.parse(
  fs.readFileSync(path.join(root, "test/corpus/rosetta.json"), "utf8"),
) as Record<string, string>;

const ids = process.argv.slice(2);
// by default the languages we have (a module in src/languages)
const wanted = ids.length
  ? ids
  : Object.keys(mapping).filter((id) =>
      fs.existsSync(path.join(root, "src/languages", `${id}.ts`)),
    );
const unknown = wanted.filter((id) => !mapping[id]);
if (unknown.length) console.warn(`no RosettaCode language for: ${unknown.join(", ")}`);
const names = wanted.flatMap((id) => (mapping[id] ? [mapping[id]] : []));

function git(args: string[], cwd = dir) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 600_000 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
  return r.stdout.trim();
}

if (!fs.existsSync(path.join(dir, ".git"))) {
  fs.mkdirSync(dir, { recursive: true });
  git(["init", "-q"]);
  git(["remote", "add", "origin", REPO]);
  git(["config", "core.sparseCheckout", "true"]);
  git(["config", "remote.origin.promisor", "true"]);
  git(["config", "remote.origin.partialclonefilter", "blob:none"]);
}
const head = spawnSync("git", ["rev-parse", "-q", "--verify", "HEAD"], {
  cwd: dir,
  encoding: "utf8",
  timeout: 60_000,
}).stdout.trim();
if (head !== ROSETTA_COMMIT) {
  git(["fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", ROSETTA_COMMIT]);
}
// every requested language, plus those already checked out
const patterns = new Set(names.map((n) => `/Task/*/${n}/*`));
const sparse = path.join(dir, ".git/info/sparse-checkout");
if (fs.existsSync(sparse))
  for (const line of fs.readFileSync(sparse, "utf8").split("\n"))
    if (line.trim()) patterns.add(line.trim());
fs.writeFileSync(sparse, [...patterns].sort().join("\n") + "\n");
git(["checkout", "-q", "--detach", ROSETTA_COMMIT]);
git(["read-tree", "-mu", "HEAD"]);

for (const name of names) {
  let n = 0;
  const task = path.join(dir, "Task");
  for (const t of fs.existsSync(task) ? fs.readdirSync(task) : []) {
    const d = path.join(task, t, name);
    if (fs.existsSync(d)) n += fs.readdirSync(d).length;
  }
  console.log(`${name}: ${n} files`);
}

// ------------------------------------------------------------------------------- GitHub files

const github = JSON.parse(
  fs.readFileSync(path.join(root, "test/corpus/github.json"), "utf8"),
) as Record<string, Array<{ repo: string; sha: string; paths: string[] }>>;
const jobs: Array<{ url: string; file: string }> = [];
for (const id of ids.length ? ids : Object.keys(github)) {
  if (!ids.length && !fs.existsSync(path.join(root, "src/languages", `${id}.ts`))) continue;
  for (const { repo, sha, paths } of github[id] ?? []) {
    for (const p of paths) {
      const file = path.join(root, ".corpus/github", id, repo, p);
      if (fs.existsSync(file)) continue;
      const url = `https://raw.githubusercontent.com/${repo}/${sha}/${p.split("/").map(encodeURIComponent).join("/")}`;
      jobs.push({ url, file });
    }
  }
}
let failed = 0;
async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    try {
      const res = await fetch(job.url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(String(res.status));
      fs.mkdirSync(path.dirname(job.file), { recursive: true });
      fs.writeFileSync(job.file, Buffer.from(await res.arrayBuffer()));
    } catch (error) {
      failed++;
      console.warn(`${job.url}: ${String(error)}`);
    }
  }
}
const total = jobs.length;
await Promise.all(Array.from({ length: 16 }, worker));
console.log(`GitHub files: ${total - failed} fetched, ${failed} failed`);

// -------------------------------------------------------------- Prism's own test fixtures

/** PrismJS v1.30.0 (the version Obsidian bundles): its tests/languages/<id>/*.test fixtures. */
export const PRISM_COMMIT = "76dde18a575831c91491895193f56081ac08b0c5";
const prismRepo = path.join(root, ".corpus/prism-repo");
const prismOut = path.join(root, ".corpus/prism");
const gitIn = (cwd: string, a: string[]) => {
  const r = spawnSync("git", a, { cwd, encoding: "utf8", timeout: 600_000 });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr || r.error}`);
  return r.stdout.trim();
};
if (!fs.existsSync(path.join(prismRepo, ".git"))) {
  fs.mkdirSync(prismRepo, { recursive: true });
  gitIn(prismRepo, ["init", "-q"]);
  gitIn(prismRepo, ["remote", "add", "origin", "https://github.com/PrismJS/prism.git"]);
  gitIn(prismRepo, ["config", "core.sparseCheckout", "true"]);
  gitIn(prismRepo, ["config", "remote.origin.promisor", "true"]);
  gitIn(prismRepo, ["config", "remote.origin.partialclonefilter", "blob:none"]);
  fs.writeFileSync(path.join(prismRepo, ".git/info/sparse-checkout"), "/tests/languages/\n");
  gitIn(prismRepo, ["fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", PRISM_COMMIT]);
  gitIn(prismRepo, ["checkout", "-q", "--detach", PRISM_COMMIT]);
}
// each fixture's code (before its first line of dashes), per language folder named by a Prism id
const fixtures = path.join(prismRepo, "tests/languages");
let written = 0;
for (const id of fs.readdirSync(fixtures)) {
  if (!/^[a-z0-9-]+$/.test(id)) continue; // combinations such as "css!+css-extras": skipped
  for (const f of fs.readdirSync(path.join(fixtures, id))) {
    if (!f.endsWith(".test")) continue;
    const text = fs.readFileSync(path.join(fixtures, id, f), "utf8").replace(/\r\n?/g, "\n");
    const code = text.split(/^-{10,}$/m)[0]!.replace(/\n$/, "");
    const out = path.join(prismOut, id, f.replace(/\.test$/, ".txt"));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, code);
    written++;
  }
}
console.log(`Prism fixtures: ${written}`);
