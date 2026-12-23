// Runs the smoke test (scripts/runtimes/smoke.mjs) against the build on other runtimes and checks
// that each gives Node's output byte for byte: Node (another process), Bun, Deno and Chromium
// (bundled by esbuild, served locally, its result posted back). Plain Node, no tsx.
//
// Usage: node scripts/runtimes/check.mjs [--runtimes node,bun,deno,chromium] [--require]
//   --runtimes  which to run (default: all); one not found is skipped, or with --require fails
//   BUN, DENO, CHROME_BIN: the executables (default: bun, deno, and chromium / google-chrome)
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUN = "scripts/runtimes/run.mjs";
const TIMEOUT = 120_000;

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const wanted = (value("--runtimes") ?? "node,bun,deno,chromium").split(",");
const required = flag("--require");

if (!fs.existsSync(path.join(root, "dist/core.js"))) {
  console.error("dist/ isn't built: npm run build first");
  process.exit(1);
}

/** The first executable of `names` that runs `--version`, if any. */
function find(...names) {
  for (const name of names.filter(Boolean)) {
    const r = spawnSync(name, ["--version"], { timeout: 30_000, encoding: "utf8" });
    if (r.status === 0) return { exe: name, version: r.stdout.trim().split("\n")[0] };
  }
  return undefined;
}

/** Runs a command; resolves to its stdout (rejects on failure or timeout). */
function run(exe, argv) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, argv, { cwd: root, timeout: TIMEOUT });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code, signal) =>
      code === 0
        ? resolve(out)
        : reject(new Error(`${exe} exited ${code ?? signal}:\n${err.slice(-2000)}`)),
    );
  });
}

const lastLine = (s) => JSON.parse(s.trim().split("\n").pop());

/** The smoke test in Chromium: bundled with the build's chunks, served, the result posted back. */
async function inChromium(exe) {
  const { build } = await import("esbuild");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fire-opal-runtimes-"));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "fire-opal-chromium-"));
  let server;
  let child;
  try {
    await build({
      entryPoints: [path.join(root, "scripts/runtimes/browser.mjs")],
      bundle: true,
      splitting: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      outdir: dir,
      logLevel: "silent",
    });
    fs.writeFileSync(
      path.join(dir, "index.html"),
      '<!doctype html><meta charset="utf-8"><script type="module" src="./browser.js"></script>',
    );
    let settle;
    const result = new Promise((resolve, reject) => (settle = { resolve, reject }));
    server = http.createServer((req, res) => {
      if (req.method === "POST" && req.url === "/result") {
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (d) => (body += d));
        req.on("end", () => {
          res.end("ok");
          settle.resolve(JSON.parse(body));
        });
        return;
      }
      const file = path.join(dir, path.normalize(req.url === "/" ? "/index.html" : req.url));
      if (!file.startsWith(dir) || !fs.existsSync(file)) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader("content-type", file.endsWith(".html") ? "text/html" : "text/javascript");
      res.end(fs.readFileSync(file));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${server.address().port}/`;
    child = spawn(
      exe,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${profile}`,
        ...(process.env.CI ? ["--no-sandbox"] : []),
        url,
      ],
      { stdio: "ignore" },
    );
    child.on("exit", (code) => settle.reject(new Error(`${exe} exited ${code} before a result`)));
    const timer = setTimeout(() => settle.reject(new Error("no result in time")), TIMEOUT);
    try {
      const r = await result;
      if (r.error) throw new Error("in the page: " + r.error);
      return r;
    } finally {
      clearTimeout(timer);
    }
  } finally {
    if (child) {
      child.removeAllListeners("exit");
      // wait for Chrome to exit (it writes to its profile until then), then remove its files
      const exited =
        child.exitCode !== null || child.signalCode !== null
          ? Promise.resolve()
          : new Promise((r) => child.once("exit", r));
      child.kill();
      const kill = setTimeout(() => child.kill("SIGKILL"), 10_000);
      await exited;
      clearTimeout(kill);
    }
    server?.close();
    removeQuietly(dir);
    removeQuietly(profile);
  }
}

/** Removes a temporary directory; one left behind is no failure of the check. */
function removeQuietly(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    console.warn(`(couldn't remove ${dir}: ${e.code ?? e})`);
  }
}

/** Where two outputs first differ, with some context. */
function difference(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at ${i}:\n  node: ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 60))}\n  this: ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))}`;
}

const core = await import(path.join(root, "dist/core.js"));
const { smoke } = await import(path.join(root, "scripts/runtimes/smoke.mjs"));
const reference = await smoke(core);
console.log(`node ${process.version} (this process): ${reference.length} characters`);

const RUNTIMES = {
  node: () => ({ exe: process.execPath, version: process.version }),
  bun: () => find(process.env.BUN, "bun"),
  deno: () => find(process.env.DENO, "deno"),
  chromium: () =>
    find(
      process.env.CHROME_BIN,
      "chromium",
      "chromium-browser",
      "google-chrome",
      "google-chrome-stable",
    ),
};

let failed = false;
for (const name of wanted) {
  const found = RUNTIMES[name]?.();
  if (!RUNTIMES[name]) {
    console.error(`${name}: not a runtime this checks (${Object.keys(RUNTIMES).join(", ")})`);
    failed = true;
    continue;
  }
  if (!found) {
    console.log(`${name}: not found${required ? "" : ", skipped"}`);
    if (required) failed = true;
    continue;
  }
  try {
    let output;
    let version = found.version;
    if (name === "chromium") {
      const r = await inChromium(found.exe);
      output = r.ok;
      version = r.ua;
    } else {
      const argv = name === "deno" ? ["run", "--allow-read", RUN] : [RUN];
      output = lastLine(await run(found.exe, argv));
    }
    if (output === reference) console.log(`${name} (${version}): the same`);
    else {
      failed = true;
      console.error(`${name} (${version}): DIFFERENT ${difference(reference, output)}`);
    }
  } catch (e) {
    failed = true;
    console.error(`${name} (${found.version}): FAILED ${e.stack ?? e}`);
  }
}
process.exit(failed ? 1 : 0);
