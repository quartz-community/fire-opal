// GLSL, labelled by tree-sitter-glsl's syntax tree (built from the revision nvim-treesitter pins)
// with C's labeller (scripts/rich-oracle/c.ts): swizzles (`v.xyz`) are field access, a block's
// name (`uniform Block { … } b;`) a type.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { treeOracle } from "./c";
import { root } from "./lib";

/**
 * A tree-sitter grammar's wasm built from its source at a revision (`tree-sitter build --wasm`,
 * byte-reproducible; the output's basename is in it: `<name>.wasm`), checked against its SHA-256.
 */
export async function builtWasm(
  name: string,
  repo: string,
  rev: string,
  sha256: string,
): Promise<string> {
  const target = path.join(root, ".corpus/tree-sitter", `tree-sitter-${name}-${rev}.wasm`);
  const hash = (f: string) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  if (fs.existsSync(target) && hash(target) === sha256) return target;
  const run = (cmd: string, args: string[], cwd?: string) =>
    execFileSync(cmd, args, { cwd, stdio: "pipe", timeout: 600_000 });
  const src = path.join(root, ".corpus/tree-sitter-src", `${name}-${rev}`);
  if (!fs.existsSync(path.join(src, ".git", "FETCH_DONE"))) {
    fs.rmSync(src, { recursive: true, force: true });
    fs.mkdirSync(src, { recursive: true });
    run("git", ["init", "-q"], src);
    run("git", ["fetch", "-q", "--depth", "1", repo, rev], src);
    run("git", ["checkout", "-q", "FETCH_HEAD"], src);
    fs.writeFileSync(path.join(src, ".git", "FETCH_DONE"), rev);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `tree-sitter-${name}-`));
  try {
    const out = path.join(tmp, `${name}.wasm`);
    run("tree-sitter", ["build", "--wasm", "-o", out, src]);
    const got = hash(out);
    if (got !== sha256) throw new Error(`${repo}@${rev}: SHA-256 ${got}, want ${sha256}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(out, target);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return target;
}

const REV = "24a6c8ef698e4480fecf8340d771fbcb5de8fbb4";

export default treeOracle({
  name: "GLSL",
  language: "glsl",
  wasm: () =>
    builtWasm(
      "glsl",
      "https://github.com/tree-sitter-grammars/tree-sitter-glsl",
      REV,
      "0dba3bc18d006a4b5a7fc358dac1199b6eb60623d99fc5c0eac421ea3fbeb874",
    ),
  reference: `tree-sitter-glsl ${REV.slice(0, 7)}'s syntax tree`,
  nvim: "glsl",
  // (SPIRV-Cross's HLSL and Metal outputs, glslang's HLSL tests, ShaderMan's Unity shaders: other
  // languages)
  skip: (file) => /\/shaders-(msl|hlsl)|\/ShaderMan\/|\/hlsl\/|\/hlsl\.[^/]*$/.test(file),
});
