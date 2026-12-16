// Fetches real code to compare on: RosettaCode's solutions (acmeism/RosettaCodeData, a pinned
// commit), for the languages in test/corpus/rosetta.json (Prism id -> RosettaCode language), into
// .corpus/rosetta (git-ignored; test/parity/corpus.ts reads it). A sparse, blob-filtered clone:
// a few seconds and a few MB per language. Nothing of it is committed.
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
