// Real files to compare on: RosettaCode's solutions, files from GitHub repositories and Prism's own
// test fixtures in the language (all fetched by scripts/fetch-corpus.ts),
// and test/corpus/<language>.txt, which lists paths (one per line, `#` comments),
// absolute or relative to the repository. Those missing on this machine are left out, so a
// corpus of local files (/nix/store, /usr/share, …) only runs where they exist. Languages are named
// by Prism's ids (`markup`, `bash`, …: the corpus was first gathered for Opal's former Prism mode);
// scripts/textmate/check-grammars.ts maps Shiki's names to them. See docs/internals/corpus.md.
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "../..");

export function corpus(language: string): string[] {
  return [...listed(language), ...rosetta(language), ...github(language), ...fixtures(language)];
}

/** Prism v1.30.0's own test fixtures for the language: their code (scripts/fetch-corpus.ts). */
function fixtures(language: string): string[] {
  const dir = path.join(root, ".corpus/prism", language);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .sort()
    .map((f) => path.join(dir, f));
}

/**
 * Files from GitHub repositories: those test/corpus/github.json lists for the language (fetched
 * into .corpus/github), so files dropped from the list are no longer compared on.
 */
let githubList: Record<string, Array<{ repo: string; paths: string[] }>> | undefined;
function github(language: string): string[] {
  githubList ??= JSON.parse(fs.readFileSync(path.join(root, "test/corpus/github.json"), "utf8"));
  const found: string[] = [];
  for (const { repo, paths } of githubList![language] ?? [])
    for (const p of paths) {
      const file = path.join(root, ".corpus/github", language, repo, p);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) found.push(file);
    }
  found.sort();
  const step = Math.max(1, Math.ceil(found.length / ROSETTA_MAX));
  return found.filter((_, i) => i % step === 0);
}

function listed(language: string): string[] {
  const list = path.join(root, "test/corpus", `${language}.txt`);
  if (!fs.existsSync(list)) return [];
  return fs
    .readFileSync(list, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => (path.isAbsolute(l) ? l : path.join(root, l)))
    .filter((f) => fs.existsSync(f));
}

/** The most RosettaCode files a language's corpus takes (spread evenly over its tasks). */
const ROSETTA_MAX = 300;

/**
 * RosettaCode's solutions in the language (scripts/fetch-corpus.ts puts them in .corpus/rosetta;
 * none where it hasn't run): every nth of them, in task order, at most ROSETTA_MAX.
 */
function rosetta(language: string): string[] {
  const mapping = JSON.parse(
    fs.readFileSync(path.join(root, "test/corpus/rosetta.json"), "utf8"),
  ) as Record<string, string>;
  const name = mapping[language];
  const tasks = path.join(root, ".corpus/rosetta/Task");
  if (!name || !fs.existsSync(tasks)) return [];
  const found: string[] = [];
  for (const task of fs.readdirSync(tasks).sort()) {
    const dir = path.join(tasks, task, name);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) found.push(path.join(dir, f));
  }
  const step = Math.max(1, Math.ceil(found.length / ROSETTA_MAX));
  return found.filter((_, i) => i % step === 0);
}
