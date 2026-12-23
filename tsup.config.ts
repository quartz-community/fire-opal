import { defineConfig } from "tsup";

export default defineConfig({
  // the package's entries (package.json "exports"): one build, so their shared modules are shared
  // chunks and every entry uses one set of loaded languages
  entry: {
    index: "src/index.ts",
    core: "src/core.ts",
    rehype: "src/rehype.ts",
    "markdown-it": "src/markdown-it.ts",
    // `fire-opal compile` (package.json "bin"): shares the engine's and grammars' chunks; the
    // compiler is a chunk only it imports
    cli: "src/cli.ts",
  },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022",
  // each grammar module is a chunk of its own, loaded by loadLanguages (a dynamic import)
  splitting: true,
  outDir: "dist",
  platform: "neutral",
  // the CLI's Node modules (no other entry imports one: test/entries.test.ts)
  external: [/^node:/],
  // kept as `node:fs`: Deno needs the prefix
  removeNodeProtocol: false,
});
