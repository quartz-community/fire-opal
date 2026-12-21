// Dev-only: one cold run, in a fresh process (scripts/textmate/check-grammars.ts runs it): the
// import, then the first highlight of a sample (its regexes compiled on the way), for Opal's engine
// with a generated grammar (and those it embeds) or for Shiki (Oniguruma); or, through the built
// package (dist/index.js and dist/prism.js: run `npm run build` first), the TextMate mode (`textmate`: import,
// loadLanguages, first highlight) or Prism mode (`prism`: import, first tokenize; <name> is then
// Prism's). Prints JSON.
//   tsx scripts/textmate/cold.ts ours|shiki|textmate|prism <name> <sample file>
//   tsx scripts/textmate/cold.ts --main [names…]   (a table of all four for the main languages)
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const root = path.join(import.meta.dirname, "../..");
if (process.argv[2] === "--main") {
  await table(process.argv.slice(3));
  process.exit(0);
}
const [which, name, file] = process.argv.slice(2) as [string, string, string];
const code = fs.readFileSync(file, "utf8");
if (which === "textmate" || which === "prism") {
  const t0 = performance.now();
  const opal = await import(
    pathToFileURL(path.join(root, which === "textmate" ? "dist/index.js" : "dist/prism.js")).href
  );
  const t1 = performance.now();
  if (which === "textmate") await opal.loadLanguages([name]);
  const t2 = performance.now();
  if (which === "textmate") opal.scopeTokenizerFor(name)(code);
  else opal.tokenizerFor(name)(code);
  const t3 = performance.now();
  console.log(JSON.stringify({ import: t1 - t0, load: t2 - t1, first: t3 - t2 }));
  process.exit(0);
}
const langs = (
  await import(
    pathToFileURL(path.join(root, "node_modules/@shikijs/langs/dist", name + ".mjs")).href
  )
).default;
const scope = langs.find((g: any) => g.name === name).scopeName;

if (which === "ours") {
  const t0 = performance.now();
  const { Registry, tokenize, engineStats, precompile } = await import("../../src/textmate/engine");
  const { Emitter } = await import("../../src/textmate/emit");
  const reg = new Registry();
  for (const g of langs)
    reg.add(
      (await import(pathToFileURL(path.join(root, "src/textmate/grammars", g.name + ".ts")).href))
        .default,
    );
  const t1 = performance.now();
  tokenize(reg, scope, code, new Emitter(scope));
  const t2 = performance.now();
  const regexes = engineStats().regexes;
  // then every regex of the grammars: what compiling them all costs
  for (const g of langs)
    precompile(
      (await import(pathToFileURL(path.join(root, "src/textmate/grammars", g.name + ".ts")).href))
        .default,
    );
  const t3 = performance.now();
  console.log(
    JSON.stringify({
      import: t1 - t0,
      first: t2 - t1,
      regexes,
      all: t3 - t2,
      total: engineStats().regexes,
    }),
  );
} else {
  const t0 = performance.now();
  const { createHighlighterCore } = await import(
    pathToFileURL(path.join(root, "node_modules/shiki/dist/core.mjs")).href
  );
  const { createOnigurumaEngine } = await import(
    pathToFileURL(path.join(root, "node_modules/@shikijs/engine-oniguruma/dist/index.mjs")).href
  );
  const hl = await createHighlighterCore({
    engine: createOnigurumaEngine(
      import(pathToFileURL(path.join(root, "node_modules/shiki/dist/wasm.mjs")).href),
    ),
    langs: [langs],
    // (a real theme: with none, Shiki skips tokenizing)
    themes: [
      (
        await import(
          pathToFileURL(path.join(root, "node_modules/@shikijs/themes/dist/github-dark.mjs")).href
        )
      ).default,
    ],
  });
  const t1 = performance.now();
  hl.codeToTokensBase(code, { lang: name, theme: "github-dark", tokenizeTimeLimit: 0 });
  const t2 = performance.now();
  console.log(JSON.stringify({ import: t1 - t0, first: t2 - t1 }));
}

/**
 * Cold runs of Prism mode, TextMate mode and Shiki through their packages, each in a fresh plain Node
 * process (no TypeScript loader), best of COLD_RUNS (default 5), for the main languages.
 */
async function table(names: string[]): Promise<void> {
  const { execFileSync } = await import("node:child_process");
  const { corpus } = await import("../../test/parity/corpus");
  const MAIN = names.length
    ? names
    : "javascript typescript tsx python go rust java c cpp css html yaml markdown php ruby bash sql".split(
        " ",
      );
  const PRISM: Record<string, string> = { html: "markup" };
  const SHIKI: Record<string, string> = { bash: "shellscript" };
  const url = (p: string) => JSON.stringify(pathToFileURL(path.join(root, p)).href);
  const dist = url("dist/index.js");
  const prismDist = url("dist/prism.js");
  const SCRIPTS = {
    prism: (lang: string) => `const t0 = performance.now(); const o = await import(${prismDist});
      const t1 = performance.now(); o.tokenizerFor(${JSON.stringify(lang)})(code);
      out({ import: t1 - t0, load: 0, first: performance.now() - t1 });`,
    textmate: (lang: string) => `const t0 = performance.now(); const o = await import(${dist});
      const t1 = performance.now(); await o.loadLanguages([${JSON.stringify(lang)}]);
      const t2 = performance.now(); o.scopeTokenizerFor(${JSON.stringify(lang)})(code);
      out({ import: t1 - t0, load: t2 - t1, first: performance.now() - t2 });`,
    shiki: (lang: string) => `const t0 = performance.now();
      const { createHighlighterCore } = await import(${url("node_modules/shiki/dist/core.mjs")});
      const { createOnigurumaEngine } = await import(${url("node_modules/@shikijs/engine-oniguruma/dist/index.mjs")});
      const t1 = performance.now();
      const hl = await createHighlighterCore({
        engine: createOnigurumaEngine(import(${url("node_modules/shiki/dist/wasm.mjs")})),
        langs: [import(${url("node_modules/@shikijs/langs/dist/")} + ${JSON.stringify(lang)} + ".mjs")],
        themes: [import(${url("node_modules/@shikijs/themes/dist/github-dark.mjs")})],
      });
      const t2 = performance.now();
      hl.codeToTokensBase(code, { lang: ${JSON.stringify(lang)}, theme: "github-dark", tokenizeTimeLimit: 0 });
      out({ import: t1 - t0, load: t2 - t1, first: performance.now() - t2 });`,
  };
  const run = (which: keyof typeof SCRIPTS, lang: string, code: string) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const code = ${JSON.stringify(code)}; const out = (r) => console.log(JSON.stringify(r));\n` +
            SCRIPTS[which](lang),
        ],
        { encoding: "utf8", timeout: 120_000, cwd: root },
      )
        .trim()
        .split("\n")
        .pop()!,
    );
  const best = (which: keyof typeof SCRIPTS, lang: string, code: string) =>
    Array.from({ length: Number(process.env.COLD_RUNS ?? 5) }, () => run(which, lang, code)).reduce(
      (a, b) => (b.import + b.load + b.first < a.import + a.load + a.first ? b : a),
    );
  const f = (x: number) => x.toFixed(1).padStart(6);
  console.log(
    "ms (best of runs)    |  prism: import  first | textmate: import load  first |  shiki: import   load  first",
  );
  for (const lang of MAIN) {
    const prism = PRISM[lang] ?? lang;
    const code = corpus(prism)
      .map((p) => fs.readFileSync(p, "utf8"))
      .join("\n")
      .slice(0, 4000);
    const pr = best("prism", prism, code);
    const tm = best("textmate", lang, code);
    const sh = best("shiki", SHIKI[lang] ?? lang, code);
    console.log(
      `${lang.padEnd(12)} ${String(code.length).padStart(6)} |        ${f(pr.import)} ${f(pr.first)} |        ${f(tm.import)} ${f(tm.load)} ${f(tm.first)} |        ${f(sh.import)} ${f(sh.load)} ${f(sh.first)}`,
    );
  }
}
