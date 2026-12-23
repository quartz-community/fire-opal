// Runs the documentation's code snippets against the build, as a reader would: each code block
// marked `test` in docs/**/*.md and README.md, in a project that installs the packed package and
// the consumers they import (scripts/docs/consumers.json, pinned). Plain Node, no tsx.
//
// Usage: node scripts/docs/check-snippets.mjs [--project dir] [--only text] [--list]
//   --project  reuse (or create) this project directory instead of a temporary one: faster reruns
//   --only     run the snippets whose file:line contains this text
//   --list     list the snippets and their kinds, run nothing
//   --require  fail a snippet whose runtime (Deno, Bun) isn't installed, rather than skip it
//
// A block is marked in its info string, after the language: ```js title="marked.mjs" test
//   test             a module run with Node (`ts`: type-stripped). It may use `source` (a Markdown
//                    document with code blocks) and `code` (TypeScript), which a preload defines. If it
//                    declares `html`, that must hold Shiki's markup (`<pre class="shiki`).
//   test=eleventy    eleventy.config.js of a site with a Markdown page; the page must be highlighted
//   test=astro       astro.config.mjs of a site with a Markdown page; the page must be highlighted
//   test=astro-page  an .astro page in a site; the page must be highlighted
//   test=server      a server on port 3000; a POST of TypeScript (?lang=ts) must return highlighted code
//   test=bundle      bundled for the browser by esbuild, with code splitting; it must bundle
//   test=deno        run with Deno (DENO, else deno), `npm:pkg@range/x` imports taken from the
//                    project's node_modules; it must print Shiki's markup. Skipped without Deno
//                    unless --require
//   test=bun         run with Bun (BUN, else bun); it must print Shiki's markup. As Deno
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TIMEOUT = 180_000;
const SHIKI = '<pre class="shiki';

const args = process.argv.slice(2);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

/** Every .md file under a directory. */
function markdownFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? markdownFiles(p) : e.name.endsWith(".md") ? [p] : [];
  });
}

/** The marked code blocks of a Markdown file: { file, line, lang, kind, title, code }. */
function snippets(file) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^(\s*)(`{3,}|~{3,})(\S*)(.*)$/);
    if (!open) continue;
    const [, indent, fence, lang, meta] = open;
    let j = i + 1;
    while (j < lines.length && !lines[j].startsWith(indent + fence)) j++;
    const test = meta.match(/(?:^|\s)test(?:=(\S+))?(?=\s|$)/);
    if (test) {
      found.push({
        file: path.relative(root, file),
        line: i + 1,
        lang,
        kind: test[1] ?? "node",
        title: meta.match(/title="([^"]+)"/)?.[1],
        code: lines
          .slice(i + 1, j)
          .map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l))
          .join("\n"),
      });
    }
    i = j;
  }
  return found;
}

/** Runs a command; resolves to { code, out } (out: stdout and stderr). */
function run(exe, argv, cwd, { timeout = TIMEOUT, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(exe, argv, { cwd, timeout, env: { ...process.env, ...env } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => resolve({ code: -1, out: out + String(e) }));
    child.on("close", (code, signal) => resolve({ code: code ?? signal, out }));
  });
}

const all = [path.join(root, "README.md"), ...markdownFiles(path.join(root, "docs"))].flatMap(
  snippets,
);
const only = value("--only");
const chosen = only ? all.filter((s) => `${s.file}:${s.line}`.includes(only)) : all;
if (args.includes("--list")) {
  for (const s of chosen) console.log(`${s.file}:${s.line}\t${s.kind}\t${s.lang}`);
  process.exit(0);
}
if (chosen.length === 0) {
  console.error("no snippets marked `test`" + (only ? ` matching ${only}` : ""));
  process.exit(1);
}

// The project: the packed build and the consumers, installed once.
if (!fs.existsSync(path.join(root, "dist/core.js"))) {
  console.error("dist/ isn't built: npm run build first");
  process.exit(1);
}
const given = value("--project");
const project = given
  ? path.resolve(given)
  : fs.mkdtempSync(path.join(os.tmpdir(), "fire-opal-snippets-"));
fs.mkdirSync(project, { recursive: true });
const packed = spawnSync("npm", ["pack", "--silent", "--pack-destination", project], {
  cwd: root,
  timeout: TIMEOUT,
  encoding: "utf8",
});
if (packed.status !== 0) {
  console.error("npm pack failed:\n" + packed.stderr);
  process.exit(1);
}
const tarball = packed.stdout.trim().split("\n").pop();
const { dependencies } = JSON.parse(
  fs.readFileSync(path.join(root, "scripts/docs/consumers.json"), "utf8"),
);
fs.writeFileSync(
  path.join(project, "package.json"),
  JSON.stringify(
    {
      name: "fire-opal-snippets",
      private: true,
      type: "module",
      dependencies: { ...dependencies, "fire-opal": `file:./${tarball}` },
    },
    null,
    2,
  ),
);
console.log(
  `installing ${Object.keys(dependencies).length} consumers and ${tarball} in ${project}`,
);
const installed = await run(
  "npm",
  ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock"],
  project,
  { timeout: 600_000 },
);
if (installed.code !== 0) {
  console.error("npm install failed:\n" + installed.out.slice(-3000));
  process.exit(1);
}
// esbuild's binary comes from its platform package; install skipped scripts, so check it runs
spawnSync(process.execPath, [path.join(project, "node_modules/esbuild/install.js")], {
  cwd: path.join(project, "node_modules/esbuild"),
  timeout: 60_000,
});

const SOURCE = [
  "# A document",
  "",
  "```ts",
  "const greeting: string = `hello ${1 + 1}`;",
  "```",
  "",
  "```python",
  "def f(x):",
  "    return x * 2",
  "```",
  "",
  "```",
  "no language",
  "```",
  "",
].join("\n");
const CODE = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
fs.writeFileSync(
  path.join(project, "prelude.mjs"),
  `globalThis.source = ${JSON.stringify(SOURCE)};\nglobalThis.code = ${JSON.stringify(CODE)};\n`,
);

/** A fresh directory in the project for one snippet, its node_modules the project's. */
function site(name) {
  const dir = path.join(project, "sites", name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(path.join(project, "node_modules"), path.join(dir, "node_modules"), "dir");
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name, private: true, type: "module" }),
  );
  return dir;
}
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const bin = (pkg, file) => path.join(project, "node_modules", pkg, file);
const highlighted = (file) => {
  if (!fs.existsSync(file)) throw new Error(`${path.basename(file)} wasn't written`);
  if (!fs.readFileSync(file, "utf8").includes(SHIKI)) throw new Error(`no ${SHIKI} in the page`);
};
const ok = (r, what) => {
  if (r.code !== 0) throw new Error(`${what} exited ${r.code}:\n${r.out.slice(-2500)}`);
};

class Skip extends Error {}
/** A runtime's executable, if it runs; else a skip (or, with --require, a failure). */
function runtime(name, given) {
  for (const exe of [given, name].filter(Boolean)) {
    const r = spawnSync(exe, ["--version"], { timeout: 30_000 });
    if (r.status === 0) return exe;
  }
  if (args.includes("--require")) throw new Error(`${name} isn't installed`);
  throw new Skip(`${name} isn't installed`);
}

const KINDS = {
  async node(s, name) {
    const ext = s.lang === "ts" ? ".mts" : ".mjs";
    let text = s.code;
    if (/^\s*(?:const|let)\s+html\b/m.test(text))
      text += `\nif (!String(html).includes(${JSON.stringify(SHIKI)})) throw new Error(${JSON.stringify("html has no " + SHIKI)});\n`;
    const file = path.join(project, "snippets", name + ext);
    write(file, text);
    ok(await run(process.execPath, ["--import", "./prelude.mjs", file], project), "node");
  },
  async eleventy(s, name) {
    const dir = site(name);
    write(path.join(dir, s.title ?? "eleventy.config.js"), s.code);
    write(path.join(dir, "index.md"), SOURCE);
    ok(await run(process.execPath, [bin("@11ty/eleventy", "cmd.cjs"), "--quiet"], dir), "eleventy");
    highlighted(path.join(dir, "_site/index.html"));
  },
  async astro(s, name) {
    const dir = site(name);
    write(path.join(dir, s.title ?? "astro.config.mjs"), s.code);
    write(path.join(dir, "src/pages/index.md"), "---\ntitle: Test\n---\n\n" + SOURCE);
    ok(
      await run(process.execPath, [bin("astro", "bin/astro.mjs"), "build", "--silent"], dir),
      "astro",
    );
    highlighted(path.join(dir, "dist/index.html"));
  },
  async "astro-page"(s, name) {
    const dir = site(name);
    write(
      path.join(dir, "astro.config.mjs"),
      'import { defineConfig } from "astro/config";\nexport default defineConfig({});\n',
    );
    write(path.join(dir, "src/pages/page.astro"), s.code);
    ok(
      await run(process.execPath, [bin("astro", "bin/astro.mjs"), "build", "--silent"], dir),
      "astro",
    );
    highlighted(path.join(dir, "dist/page/index.html"));
  },
  async server(s, name) {
    const file = path.join(project, "snippets", name + ".mjs");
    write(file, s.code);
    const child = spawn(process.execPath, [file], { cwd: project, timeout: TIMEOUT });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    try {
      const deadline = Date.now() + 60_000;
      for (;;) {
        if (child.exitCode !== null)
          throw new Error(`the server exited ${child.exitCode}:\n${out}`);
        try {
          const res = await fetch("http://localhost:3000/?lang=ts", { method: "POST", body: CODE });
          const body = await res.text();
          if (res.status !== 200 || !body.includes(SHIKI))
            throw new Error(`the server answered ${res.status}: ${body.slice(0, 300)}`);
          return;
        } catch (e) {
          if (!(e.cause?.code === "ECONNREFUSED") || Date.now() > deadline) throw e;
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    } finally {
      child.kill();
    }
  },
  async deno(s, name) {
    const exe = runtime("deno", process.env.DENO);
    // the build, not the registry's: npm:fire-opal@2/core → fire-opal/core, from node_modules
    const text = s.code.replace(/(["'])npm:((?:@[^/@"']+\/)?[^/@"']+)(?:@[^/"']*)?/g, "$1$2");
    const file = path.join(project, "snippets", name + ".ts");
    write(file, text);
    const r = await run(
      exe,
      ["run", "--allow-read", "--allow-env", "--node-modules-dir=manual", file],
      project,
    );
    ok(r, "deno");
    if (!r.out.includes(SHIKI)) throw new Error(`it printed no ${SHIKI}:\n${r.out.slice(-500)}`);
  },
  async bun(s, name) {
    const exe = runtime("bun", process.env.BUN);
    const file = path.join(project, "snippets", name + ".ts");
    write(file, s.code);
    const r = await run(exe, [file], project);
    ok(r, "bun");
    if (!r.out.includes(SHIKI)) throw new Error(`it printed no ${SHIKI}:\n${r.out.slice(-500)}`);
  },
  async bundle(s, name) {
    const { build } = await import(bin("esbuild", "lib/main.js"));
    const dir = site(name);
    write(path.join(dir, "main.js"), s.code);
    await build({
      entryPoints: [path.join(dir, "main.js")],
      bundle: true,
      splitting: true,
      format: "esm",
      platform: "browser",
      outdir: path.join(dir, "out"),
      logLevel: "silent",
      absWorkingDir: dir,
    });
  },
};

let failed = 0;
for (const [i, s] of chosen.entries()) {
  const where = `${s.file}:${s.line}`;
  const name = `s${i}-` + path.basename(s.file, ".md").replace(/[^a-z0-9]+/gi, "-");
  const kind = KINDS[s.kind];
  const started = Date.now();
  try {
    if (!kind) throw new Error(`unknown kind test=${s.kind} (${Object.keys(KINDS).join(", ")})`);
    await kind(s, name);
    console.log(`ok   ${where} (${s.kind}, ${Date.now() - started} ms)`);
  } catch (e) {
    if (e instanceof Skip) {
      console.log(`skip ${where} (${s.kind}): ${e.message}`);
      continue;
    }
    failed++;
    console.error(`FAIL ${where} (${s.kind}): ${e.message ?? e}`);
  }
}
console.log(`${chosen.length - failed} of ${chosen.length} snippets passed`);
if (!given) fs.rmSync(project, { recursive: true, force: true, maxRetries: 3 });
process.exit(failed ? 1 : 0);
