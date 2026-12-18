import { copyFileSync } from "node:fs";
import { defineConfig } from "tsup";
import { lazyRegistryPlugin } from "./scripts/lazy-registry";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022",
  splitting: false,
  outDir: "dist",
  platform: "neutral",
  // each language module loads on first use (see scripts/lazy-registry.ts)
  esbuildPlugins: [lazyRegistryPlugin()],
  onSuccess: async () => copyFileSync("src/styles.css", "dist/styles.css"),
});
