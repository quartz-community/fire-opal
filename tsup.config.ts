import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022",
  // each grammar module is a chunk of its own, loaded by loadLanguages (a dynamic import)
  splitting: true,
  outDir: "dist",
  platform: "neutral",
});
