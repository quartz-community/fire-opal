// Dev-only: one cold run, in a fresh process (scripts/textmate/check-grammars.ts runs it): the
// import, then the first highlight of a sample (its regexes compiled on the way), for Opal's engine
// with a generated grammar (and those it embeds) or for Shiki (Oniguruma). Prints JSON.
//   tsx scripts/textmate/cold.ts ours|shiki <name> <sample file>
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const [which, name, file] = process.argv.slice(2) as [string, string, string];
const code = fs.readFileSync(file, "utf8");
const root = path.join(import.meta.dirname, "../..");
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
