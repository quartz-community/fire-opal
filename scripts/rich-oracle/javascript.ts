// JavaScript and JSX, labelled as TypeScript and TSX are (typescript.ts: the TypeScript
// compiler's classification, which reads JavaScript too), with the same rows.
import path from "node:path";
import { createRequire } from "node:module";
import { corpus } from "../../test/parity/corpus";
import { nvimHighlighter, type OracleLanguage } from "./lib";
import typescript, { labels } from "./typescript";

const require = createRequire(import.meta.url);

const language: OracleLanguage = {
  name: "JavaScript",
  reference: "the TypeScript compiler's classification",
  inputs: (only) =>
    only
      ? only.map((file) => ({ file, language: file.endsWith(".jsx") ? "jsx" : "javascript" }))
      : [
          ...corpus("javascript").map((file) => ({ file, language: "javascript" })),
          ...corpus("jsx").map((file) => ({ file, language: "jsx" })),
        ],
  labels: (code, lang, index) => labels(`/virtual/${index}.${lang === "jsx" ? "jsx" : "js"}`, code),
  async engines() {
    const dir = path.dirname(require.resolve("tree-sitter-javascript/package.json"));
    const js = await nvimHighlighter(path.join(dir, "tree-sitter-javascript.wasm"), "javascript");
    return { "tree-sitter": (code) => js(code, "javascript") };
  },
  rows: typescript.rows,
  thresholds: {
    "parameter decl": 0.95,
    "parameter use": 0.99,
    // (uses before the declaration, hoisted, stay plain)
    "function ref": 0.5,
  },
};

export default language;
