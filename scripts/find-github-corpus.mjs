// Finds real files in a language on GitHub and adds them to test/corpus/github.json (pinned to
// each repository's current commit; scripts/fetch-corpus.ts downloads them). The language's
// Linguist name, extensions and file names come from test/corpus/linguist.json.
//   1. the most-starred repositories whose language is it: their files with its extensions;
//   2. if that gives too few (formats that rarely make up a whole repository: Sass, Less, …),
//      GitHub code search by extension.
// Files already listed for the language are kept. Uses the gh CLI; search calls are spaced out
// (GitHub allows 30 repository and 10 code searches a minute).
// Usage: node scripts/find-github-corpus.mjs <prism id>... [--repos 15] [--per-repo 10] [--max 300]
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args.splice(i, 2)[1]) : fallback;
};
const REPOS = option("repos", 15);
const PER_REPO = option("per-repo", 10);
const MAX = option("max", 300);
const MAX_SIZE = 200_000;
const ids = args;

const linguist = JSON.parse(fs.readFileSync(path.join(root, "test/corpus/linguist.json"), "utf8"));
const listFile = path.join(root, "test/corpus/github.json");
const list = JSON.parse(fs.readFileSync(listFile, "utf8"));

const gh = (a) =>
  new Promise((resolve) =>
    execFile("gh", a, { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 }, (err, out) =>
      resolve(err ? null : out),
    ),
  );
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SKIP = /(^|\/)(node_modules|vendor|dist|build|third_party|\.git)\//;

/** A repository's current commit and its files the language takes (path, size). */
async function scan(repo, match) {
  const sha = (await gh(["api", `repos/${repo}/commits/HEAD`, "--jq", ".sha"]))?.trim();
  if (!sha) return null;
  const tree = await gh(["api", `repos/${repo}/git/trees/${sha}?recursive=1`]);
  if (!tree) return null;
  try {
    const files = JSON.parse(tree)
      .tree.filter(
        (e) => e.type === "blob" && e.size < MAX_SIZE && !SKIP.test(e.path) && match(e.path),
      )
      .map((e) => e.path)
      .sort();
    return { sha, files };
  } catch {
    return null;
  }
}

/** Every nth, at most `n`. */
const spread = (files, n) =>
  files.filter((_, i) => i % Math.max(1, Math.floor(files.length / n)) === 0).slice(0, n);

for (const id of ids) {
  const lang = linguist[id];
  if (!lang) {
    console.warn(`${id}: no Linguist language in test/corpus/linguist.json`);
    continue;
  }
  const exts = lang.extensions.map((e) => e.toLowerCase());
  const names = new Set(lang.filenames);
  const match = (p) => {
    const base = p.split("/").pop();
    return names.has(base) || exts.some((e) => base.toLowerCase().endsWith(e));
  };
  const entries = list[id] ?? [];
  const have = new Set(entries.map((e) => e.repo));
  let count = entries.reduce((n, e) => n + e.paths.length, 0);
  const add = (repo, sha, files) => {
    const paths = spread(files, Math.min(PER_REPO, MAX - count));
    if (!paths.length) return;
    entries.push({ repo, sha, paths });
    have.add(repo);
    count += paths.length;
  };

  // 1. repositories in the language (where Linguist knows it)
  let found = "";
  if (lang.language) {
    found = await gh([
      "search",
      "repos",
      "--language",
      lang.language,
      "--sort",
      "stars",
      "--limit",
      String(REPOS),
      "--json",
      "fullName",
      "--jq",
      ".[].fullName",
    ]);
    await pause(2500);
  }
  for (const repo of (found ?? "").split("\n").filter(Boolean)) {
    if (count >= MAX) break;
    if (have.has(repo)) continue;
    const r = await scan(repo, match);
    if (r?.files.length) add(repo, r.sha, r.files);
  }

  // 2. code search by extension (the last part: GitHub matches `js.flow` as `flow`) or file name
  const queries = [
    ...exts.slice(0, 3).map((e) => ["--extension", e.split(".").pop()]),
    ...[...names].slice(0, 2).map((n) => ["--filename", n]),
  ];
  for (const query of queries) {
    if (count >= MAX * 0.5) break;
    const hits = await gh([
      "search",
      "code",
      ...query,
      "--limit",
      "100",
      "--json",
      "repository,path",
      "--jq",
      '.[] | "\\(.repository.nameWithOwner) \\(.path)"',
    ]);
    await pause(7000);
    const byRepo = new Map();
    for (const line of (hits ?? "").split("\n").filter(Boolean)) {
      const [repo, p] = [line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1)];
      if (!have.has(repo) && !SKIP.test(p)) byRepo.set(repo, [...(byRepo.get(repo) ?? []), p]);
    }
    for (const [repo] of byRepo) {
      if (count >= MAX) break;
      const r = await scan(repo, match);
      if (r?.files.length) add(repo, r.sha, r.files);
    }
  }

  list[id] = entries;
  fs.writeFileSync(listFile, JSON.stringify(list, null, 2) + "\n");
  console.log(
    `${id} (${lang.language ?? "by extension or name"}): ${count} files in ${entries.length} repositories`,
  );
}
