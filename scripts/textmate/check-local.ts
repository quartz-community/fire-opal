// Dev-only: Opal's own and vendored grammars (scripts/textmate/gen-local.ts) on Opal's engine
// against the same grammars run by Shiki (vscode-textmate and Oniguruma): the full scope stack of
// every non-space character on the test fixtures, the corpus (test/parity/corpus.ts) and texts
// made of their lines shuffled (with unclosed brackets and quotes).
//   tsx scripts/textmate/check-local.ts [id …]     (default: every local grammar)
import fs from "node:fs";
import path from "node:path";
import { corpus } from "../../test/parity/corpus";
import { rng } from "../../test/parity/fuzz";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import { LANGS, LOADERS } from "../../src/textmate/grammars/index";
import { localGrammars } from "./gen-local";
import { shiki } from "./shiki";

const local = localGrammars();
const FIX = path.join(import.meta.dirname, "../../test/textmate/fixtures");
const extra: Record<string, string[]> = {
  gnuplot: [FIX + "/vendor/sample.gp"],
  org: [FIX + "/vendor/sample.org"],
  v: [FIX + "/vendor/sample.v"],
  tcl: [FIX + "/vendor/sample.tcl"],
  dax: [FIX + "/vendor/sample.dax"],
  glsl: [FIX + "/vendor/sample.glsl"],
  ada: [FIX + "/ada/features.adb"],
  nginx: [FIX + "/nginx/site.conf"],
  racket: [FIX + "/racket/features.rkt"],
  ahk2: [FIX + "/ahk2/features.ahk"],
  hcl: [FIX + "/hcl/features.hcl"],
  terraform: [FIX + "/terraform/main.tf", FIX + "/terraform/vars.tfvars"],
  bird2: [FIX + "/bird2/bird.conf"],
  rhai: [FIX + "/rhai/features.rhai"],
};
const ids = process.argv.slice(2);
let inexact = 0;
for (const id of ids.length ? ids : [...local.keys()]) {
  const l = local.get(id)!;
  const deps = LANGS[id][1] as string[];
  const hl = await shiki.createHighlighter({
    themes: ["github-dark"],
    // (a dependency that is a local grammar too, as Opal has it: terraform includes Opal's hcl)
    langs: [
      ...deps.map((d) => (local.has(d) ? { ...local.get(d)!.grammar, name: d } : d)),
      { ...l.grammar, name: id },
    ],
  });
  const reg = new Registry();
  const add = async (i: string, seen = new Set<string>()) => {
    if (seen.has(i)) return;
    seen.add(i);
    for (const e of LANGS[i]![1]) await add(e, seen);
    reg.add((await LOADERS[i]!()).default);
  };
  await add(id);
  const scope = LANGS[id][0];
  const files = [...(extra[id] ?? []), ...corpus(id === "ahk2" ? "autohotkey" : id).slice(0, 25)];
  const texts = files
    .map((f) => fs.readFileSync(f, "utf8").replace(/\r\n?/g, "\n"))
    .filter((t) => t.length < 30000);
  // fuzz: lines of the texts shuffled with random pieces
  const r = rng(7);
  const lines = texts.join("\n").split("\n");
  for (let k = 0; k < 20; k++) {
    let t = "";
    for (let j = 0; j < 30; j++)
      t +=
        lines[Math.floor(r() * lines.length)] +
        (r() < 0.2 ? '"([{'[Math.floor(r() * 4)] : "") +
        "\n";
    texts.push(t);
  }
  let same = 0,
    total = 0;
  const ex: string[] = [];
  for (const code of texts) {
    const want: string[] = new Array(code.length).fill("");
    for (const line of hl.codeToTokensBase(code, {
      lang: id,
      theme: "github-dark",
      tokenizeTimeLimit: 0,
      includeExplanation: "scopeName",
    }))
      for (const tk of line) {
        let o = tk.offset;
        for (const e of tk.explanation ?? []) {
          want.fill(e.scopes.map((x: any) => x.scopeName).join(" "), o, o + e.content.length);
          o += e.content.length;
        }
      }
    const out = new Emitter(scope);
    tokenize(reg, scope, code, out);
    const mine: string[] = new Array(code.length).fill("");
    let p = 0;
    for (const t of out.tokens) {
      mine.fill(t.scopes, p, p + t.content.length);
      p += t.content.length;
    }
    for (let k = 0; k < code.length; k++) {
      if (/\s/.test(code[k]!)) continue;
      total++;
      if (mine[k] === want[k]) same++;
      else if (ex.length < 3) {
        const ls = code.lastIndexOf("\n", k - 1) + 1;
        ex.push(
          `${JSON.stringify(code.slice(ls, ls + 80))} @${k - ls}\n   shiki ${want[k]}\n   ours  ${mine[k]}`,
        );
      }
    }
  }
  if (same < total) inexact++;
  console.log(`${id}: ${texts.length} texts, ${((100 * same) / total).toFixed(3)}% of ${total}`);
  for (const e of ex) console.log("  " + e);
  hl.dispose();
}
if (inexact) process.exitCode = 1;
