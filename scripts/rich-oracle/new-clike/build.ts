// Grammars without a release wasm, for the oracles of Apex, Groovy, Vala, D and Crystal
// (scripts/rich-oracle/<language>.ts): built from a pinned revision of their sources with the
// tree-sitter CLI (0.26.11: `tree-sitter build --wasm`, byte-reproducible; the output's basename is
// part of the wasm, so it is always built as `<name>.wasm`) into .corpus, checked against SHA-256.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { root } from "../lib";

const run = (cmd: string, args: string[], cwd?: string) =>
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "ignore", "inherit"], timeout: 600_000 });

/**
 * The wasm of a grammar built from `repo` at commit `rev` (its `subdir`), at
 * .corpus/tree-sitter/tree-sitter-<name>-<rev>.wasm.
 */
export function sourceWasm(
  name: string,
  repo: string,
  rev: string,
  sha256: string,
  subdir?: string,
): string {
  const target = path.join(root, ".corpus/tree-sitter", `tree-sitter-${name}-${rev}.wasm`);
  if (!fs.existsSync(target)) {
    const src = path.join(root, ".corpus/tree-sitter-src", `${name}-${rev}`);
    if (!fs.existsSync(path.join(src, ".git"))) {
      fs.mkdirSync(src, { recursive: true });
      run("git", ["init", "-q"], src);
      run("git", ["fetch", "-q", "--depth", "1", repo, rev], src);
      run("git", ["checkout", "-q", "FETCH_HEAD"], src);
    }
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "opal-wasm-"));
    run("tree-sitter", [
      "build",
      "--wasm",
      "-o",
      path.join(out, `${name}.wasm`),
      subdir ? path.join(src, subdir) : src,
    ]);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(out, `${name}.wasm`), target);
    fs.rmSync(out, { recursive: true });
  }
  const got = crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex");
  if (got !== sha256) {
    fs.rmSync(target);
    throw new Error(`${name} @ ${rev}: SHA-256 ${got}, want ${sha256}`);
  }
  return target;
}
