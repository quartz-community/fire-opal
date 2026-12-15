// Confirms the oracle (npm prismjs + Obsidian's component list) tokenizes like Obsidian's own
// bundled prism.min.js. Usage: tsx scripts/check-oracle.ts <obsidian>/lib/prism.min.js [files...]
// Every language Obsidian has is run over the given sample files (any text) and its own name.
import fs from "node:fs";
import vm from "node:vm";
import { canonicalPrism, oracle } from "../test/parity/oracle";

const [bundlePath, ...samples] = process.argv.slice(2);
if (!bundlePath) throw new Error("usage: check-oracle.ts <prism.min.js> [sample files...]");

const sandbox: Record<string, unknown> = { console, setTimeout, clearTimeout };
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.Prism = { manual: true, disableWorkerMessageHandler: true };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(bundlePath, "utf8"), sandbox);
const bundled = sandbox.Prism as typeof import("prismjs");
const ours = oracle();

const texts = samples.map((f) => fs.readFileSync(f, "utf8"));
const bundledNames = Object.keys(bundled.languages).filter(
  (k) => typeof bundled.languages[k] === "object" && k !== "DFS",
);
let compared = 0;
const missing: string[] = [];
const differing: string[] = [];
for (const name of bundledNames) {
  const theirs = bundled.languages[name]!;
  const mine = ours.languages[name];
  if (!mine || typeof mine !== "object") {
    missing.push(name);
    continue;
  }
  for (const text of [...texts, `${name} example "x" 1 // c`]) {
    compared++;
    const a =
      JSON.stringify(canonicalPrism(bundled.tokenize(text, theirs))) +
      bundled.highlight(text, theirs, name);
    const b =
      JSON.stringify(canonicalPrism(ours.tokenize(text, mine))) + ours.highlight(text, mine, name);
    if (a !== b) {
      differing.push(name);
      break;
    }
  }
}
const extra = Object.keys(ours.languages).filter(
  (k) => typeof ours.languages[k] === "object" && k !== "DFS" && !bundledNames.includes(k),
);
console.log(
  JSON.stringify({ languages: bundledNames.length, compared, missing, differing, extra }, null, 2),
);
if (missing.length || differing.length) process.exit(1);
