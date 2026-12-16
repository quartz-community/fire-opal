// Finds corpus files on GitHub (for test/corpus/github.json): for each repository given (one per
// line on stdin, owner/name), its HEAD commit and the files whose names end in the given suffixes
// (or equal the given names), with sizes, as JSON lines on stdout. Uses the gh CLI.
// Usage: node scripts/scan-github.mjs <.suffix|name>... < repos.txt > found.jsonl
import { execFile } from "node:child_process";
import readline from "node:readline";

const want = process.argv.slice(2);
const matches = (p) => {
  const base = p.split("/").pop();
  return want.some((w) => (w.startsWith(".") ? p.endsWith(w) : base === w));
};
const gh = (args) =>
  new Promise((resolve) =>
    execFile("gh", args, { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }, (err, out) =>
      resolve(err ? null : out),
    ),
  );

const repos = [];
for await (const line of readline.createInterface({ input: process.stdin }))
  if (line.trim()) repos.push(line.trim());

let i = 0;
async function worker() {
  while (i < repos.length) {
    const repo = repos[i++];
    const sha = (await gh(["api", `repos/${repo}/commits/HEAD`, "--jq", ".sha"]))?.trim();
    if (!sha) continue;
    const tree = await gh(["api", `repos/${repo}/git/trees/${sha}?recursive=1`]);
    if (!tree) continue;
    let files;
    try {
      files = JSON.parse(tree)
        .tree.filter((e) => e.type === "blob" && matches(e.path))
        .map((e) => ({ path: e.path, size: e.size }));
    } catch {
      continue;
    }
    if (files.length) process.stdout.write(JSON.stringify({ repo, sha, files }) + "\n");
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
