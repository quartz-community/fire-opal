// Every gate of the recipe (AGENTS.md) for one language, with a verdict each:
// PASS, FAIL (fix it), or REVIEW (a finding a person or the reviewer has to accept, recorded in
// docs/languages/<language>.md). Exit code 1 if any gate fails. Usage:
// tsx scripts/check-language.ts <prism id> [--quick]   (--quick: no growth search, no speed)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { corpus } from "../test/parity/corpus";

const root = path.join(import.meta.dirname, "..");
const language = process.argv[2];
const quick = process.argv.includes("--quick");
if (!language) throw new Error("usage: check-language.ts <prism id> [--quick]");

type Verdict = "PASS" | "FAIL" | "REVIEW";
const results: Array<[gate: string, verdict: Verdict, detail: string]> = [];

function run(cmd: string, args: string[], timeoutMs: number) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const timedOut = r.error && (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
  return { ok: r.status === 0 && !timedOut, output, timedOut };
}

const tail = (s: string, n = 12) => s.trim().split("\n").slice(-n).join("\n");

// 1. files where they belong
const mod = path.join(root, "src/languages", `${language}.ts`);
const testFile = path.join(root, "test/parity", `${language}.test.ts`);
const pieces = path.join(root, "test/parity", `${language}-pieces.ts`);
const notes = path.join(root, "docs/languages", `${language}.md`);
const missing = [mod, testFile, pieces, notes].filter((f) => !fs.existsSync(f));
results.push([
  "files",
  missing.length ? "FAIL" : "PASS",
  missing.length ? `missing: ${missing.map((f) => path.relative(root, f)).join(", ")}` : "",
]);

// 2. the registry has it
{
  const r = run("npx", ["tsx", "scripts/gen-registry.ts", "--check"], 120_000);
  const registry = fs.readFileSync(path.join(root, "src/languages/registry.ts"), "utf8");
  const listed = registry.includes(`from "./${language}"`);
  results.push([
    "registry",
    r.ok && listed ? "PASS" : "FAIL",
    r.ok ? (listed ? "" : "not in registry.ts") : tail(r.output, 3),
  ]);
}

// 3. types and formatting (the scripts import the built package: build first)
{
  run("npm", ["run", "build"], 300_000);
  const r = run("npx", ["tsc", "--noEmit"], 300_000);
  results.push(["typecheck", r.ok ? "PASS" : "FAIL", r.ok ? "" : tail(r.output)]);
}
{
  const r = run("npx", ["prettier", "--check", "."], 300_000);
  results.push(["format", r.ok ? "PASS" : "FAIL", r.ok ? "" : tail(r.output)]);
}

// 4. parity: matchers, coverage, tokens on random input and the corpus, shared grammars, growth
{
  const r = run("npx", ["vitest", "run", `test/parity/${language}.test.ts`], 1_800_000);
  const summary = r.output.match(/Tests\s+[^\n]*/)?.[0] ?? "(no summary)";
  results.push([
    "parity",
    r.ok ? "PASS" : "FAIL",
    r.ok ? summary : `${summary}\n${tail(r.output, 30)}`,
  ]);
}

// 5. the corpus
{
  const n = corpus(language).length;
  results.push([
    "corpus",
    n >= 20 ? "PASS" : n > 0 ? "REVIEW" : "FAIL",
    `${n} real files (test/corpus/${language}.txt)`,
  ]);
}

if (!quick) {
  const build = run("npm", ["run", "build"], 300_000);
  results.push(["build", build.ok ? "PASS" : "FAIL", build.ok ? "" : tail(build.output)]);

  // 6. growth: no input superlinear where Prism isn't (the search prints Prism's growth too)
  if (build.ok) {
    const r = run("npx", ["tsx", "scripts/growth.ts", language, "8", "400"], 1_500_000);
    const m = r.output.match(/(\d+) of (\d+) inputs grow faster/);
    const found = m ? Number(m[1]) : -1;
    results.push([
      "growth",
      !r.ok || found < 0 ? "FAIL" : found === 0 ? "PASS" : "REVIEW",
      found < 0 ? tail(r.output) : tail(r.output, 12),
    ]);

    // 7. speed against Prism, same process
    if (corpus(language).length) {
      const s = run("npx", ["tsx", "scripts/compare-speed.ts", language], 900_000);
      const line = s.output.split("\n").find((l) => l.startsWith("{"));
      const ratio = line ? (JSON.parse(line) as { warmRatio: number }).warmRatio : NaN;
      results.push([
        "speed",
        !s.ok || Number.isNaN(ratio) ? "FAIL" : ratio <= 2 ? "PASS" : "REVIEW",
        line ?? tail(s.output),
      ]);
    }
  }
}

for (const [gate, verdict, detail] of results) {
  console.log(
    `${verdict.padEnd(6)} ${gate}${detail ? `\n${detail.replace(/^/gm, "       ")}` : ""}`,
  );
}
const failed = results.filter(([, v]) => v === "FAIL").length;
const review = results.filter(([, v]) => v === "REVIEW").length;
console.log(`\n${language}: ${failed} failed, ${review} to review, ${results.length} gates`);
process.exit(failed ? 1 : 0);
