// Real files to compare on: test/corpus/<language>.txt lists paths (one per line, `#` comments),
// absolute or relative to the repository. Those missing on this machine are left out, so a
// corpus of local files (/nix/store, /usr/share, …) only runs where they exist.
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "../..");

export function corpus(language: string): string[] {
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
