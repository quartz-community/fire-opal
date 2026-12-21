// Checks the rich-token oracle's "parameter use" labels (scripts/rich-oracle/scopes.ts) against an
// exact reference, over the language's corpus: Go's (go/parser's object resolution: needs `go`) and
// Ruby's (Prism's: @ruby/prism, installed on first use into .cache/prism, git-ignored, never a
// dependency). Only names the oracle labels "other" or "parameter use" are compared (the names
// the resolver decides about), in the files the reference parses without errors.
//
// Usage: tsx scripts/rich-oracle-uses/check.ts go|ruby [--show 40]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { corpus } from "../../test/parity/corpus";
import type { OracleLanguage } from "../rich-oracle/lib";

const root = path.join(import.meta.dirname, "../..");
const PRISM = "@ruby/prism@2.3.0";

interface Reference {
  file: string;
  ok: boolean;
  /** Byte offsets of the parameters' uses. */
  uses: number[];
}

function go(files: string[]): Reference[] {
  const out = execFileSync("go", ["run", path.join(import.meta.dirname, "go-params.go")], {
    input: files.join("\n") + "\n",
    timeout: 600_000,
    maxBuffer: 1 << 28,
  });
  return out
    .toString()
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Reference);
}

async function ruby(files: string[]): Promise<Reference[]> {
  const dir = path.join(root, ".cache/prism");
  const entry = path.join(dir, "node_modules/@ruby/prism/src/index.js");
  if (!fs.existsSync(entry))
    execFileSync(
      "npm",
      [
        "install",
        "--prefix",
        dir,
        "--no-save",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        PRISM,
      ],
      { stdio: "inherit", timeout: 300_000 },
    );
  const { loadPrism } = await import(entry);
  const parse = await loadPrism();
  type PrismNode = {
    constructor: { name: string };
    compactChildNodes(): PrismNode[];
    parameters?: PrismNode | null;
    name?: string;
    depth?: number;
    location: { startOffset: number };
    nameLoc?: { startOffset: number };
  };
  const SCOPES = new Set([
    "ProgramNode",
    "DefNode",
    "ClassNode",
    "ModuleNode",
    "SingletonClassNode",
    "BlockNode",
    "LambdaNode",
  ]);
  // (numbered parameters and `it` aren't parameters to the oracle either)
  const NOT = new Set(["BlockLocalVariableNode", "NumberedParametersNode", "ItParametersNode"]);
  const params = (scope: PrismNode) => {
    const names = new Set<string>();
    const walk = (n: PrismNode) => {
      if (NOT.has(n.constructor.name)) return;
      if (n.constructor.name.endsWith("ParameterNode") && n.name) names.add(n.name);
      for (const c of n.compactChildNodes()) walk(c);
    };
    if (scope.parameters) walk(scope.parameters);
    return names;
  };
  const USES = /^LocalVariable(Read|Write|OperatorWrite|AndWrite|OrWrite|Target)Node$/;
  return files.map((file) => {
    const result = parse(new Uint8Array(fs.readFileSync(file)));
    const uses: number[] = [];
    const stack: Array<Set<string>> = [];
    const walk = (n: PrismNode) => {
      const scope = SCOPES.has(n.constructor.name);
      if (scope) stack.push(params(n));
      if (USES.test(n.constructor.name) && stack[stack.length - 1 - n.depth!]?.has(n.name!))
        uses.push((n.nameLoc ?? n.location).startOffset);
      for (const c of n.compactChildNodes()) walk(c);
      if (scope) stack.pop();
    };
    walk(result.value);
    return { file, ok: result.errors.length === 0, uses };
  });
}

const [language, ...args] = process.argv.slice(2);
if (language !== "go" && language !== "ruby") throw new Error("usage: check.ts go|ruby");
const show = args.includes("--show") ? Number(args[args.indexOf("--show") + 1]) : 40;
const files = corpus(language);
const refs = language === "go" ? go(files) : await ruby(files);
const oracle = (await import(`../rich-oracle/${language}.ts`)).default as OracleLanguage;
await oracle.setup?.();

let names = 0;
let agree = 0;
let ours = 0;
let theirs = 0;
let checked = 0;
const differ: string[] = [];
for (const ref of refs) {
  if (!ref.ok) continue;
  checked++;
  const code = fs.readFileSync(ref.file, "utf8");
  // the references' byte offsets -> the code's (UTF-16) offsets
  const offset = new Map<number, number>();
  for (let i = 0, b = 0; i < code.length; i++) {
    offset.set(b, i);
    const c = code.codePointAt(i)!;
    b += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (c >= 0x10000) i++;
  }
  const at = new Set(ref.uses.map((b) => offset.get(b)));
  for (const l of oracle.labels(code, language, 0)) {
    if (l.row !== "other" && l.row !== "parameter use") continue;
    names++;
    const mine = l.row === "parameter use";
    const exact = at.has(l.from);
    if (mine) ours++;
    if (exact) theirs++;
    if (mine === exact) agree++;
    else if (differ.length < show) {
      const line = code.slice(code.lastIndexOf("\n", l.from) + 1, code.indexOf("\n", l.to) >>> 0);
      const n = code.slice(0, l.from).split("\n").length;
      differ.push(`${mine ? "only ours" : "only exact"} ${ref.file}:${n}: ${line.trim()}`);
    }
  }
}
console.log(differ.join("\n"));
console.log(
  `${language}: ${checked} of ${refs.length} files; ${names} names; parameter uses: ${ours} ours, ` +
    `${theirs} exact; agreement ${((agree / names) * 100).toFixed(3)}%`,
);
