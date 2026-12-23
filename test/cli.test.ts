// `fire-opal compile`, built (dist/cli.js; CI builds before testing; locally: npm run build first):
// the module it writes loads with the built package, TypeScript output, the checks it runs and what
// it says for files it can't compile.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");
const cli = path.join(root, "dist/cli.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fire-opal-cli-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function run(...args: string[]) {
  if (!fs.existsSync(cli)) throw new Error(`${cli} isn't built: npm run build first`);
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 60_000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** A file in the temporary directory. */
function file(name: string, content: unknown): string {
  const f = path.join(tmp, name);
  fs.writeFileSync(f, typeof content === "string" ? content : JSON.stringify(content));
  return f;
}

const GRAMMAR = {
  scopeName: "source.mylang",
  displayName: "MyLang",
  patterns: [
    { match: "\\b(let|in)\\b", name: "keyword.control.mylang" },
    { match: '"[^"]*"', name: "string.quoted.double.mylang" },
    { begin: "<css>", end: "</css>", patterns: [{ include: "source.css" }] },
  ],
};
const THEME = {
  name: "t",
  settings: [
    { settings: { foreground: "#111111", background: "#ffffff" } },
    { scope: "keyword", settings: { foreground: "#aa0000" } },
  ],
};

describe("fire-opal compile", () => {
  it("writes a module the package loads", async () => {
    const input = file("mylang.tmLanguage.json", GRAMMAR);
    const out = path.join(tmp, "out/mylang.js");
    const r = run("compile", input, "--out", out, "--alias", "ml");
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(
      /^mylang \(source\.mylang\): \d+ rules, \d+ regexes → .*; loads css with it\n$/,
    );
    const src = fs.readFileSync(out, "utf8");
    expect(src).toMatch(
      /^\/\/ Compiled by fire-opal \d+\.\d+\.\d+ \(npx fire-opal compile\) from mylang\.tmLanguage\.json/,
    );
    expect(src).toMatch(/^[\x20-\x7e\n]*$/);
    const lang = (await import(pathToFileURL(out).href)).default;
    const core = await import(pathToFileURL(path.join(root, "dist/core.js")).href);
    const hl = await core.createHighlighter({ langs: [lang], themes: [THEME] });
    expect(hl.getLoadedLanguages()).toEqual(expect.arrayContaining(["mylang", "ml", "css"]));
    expect(hl.codeToHtml("let", { lang: "ml", theme: "t" })).toContain(
      '<span style="color:#aa0000">let</span>',
    );
  });

  it("writes TypeScript typed by fire-opal's CompiledLanguage", () => {
    const out = path.join(tmp, "mylang.ts");
    expect(run("compile", file("g.json", GRAMMAR), "--out", out, "--id", "mylang").code).toBe(0);
    const src = fs.readFileSync(out, "utf8");
    expect(src).toContain('import type { CompiledLanguage } from "fire-opal/core";');
    expect(src).toContain("const language: CompiledLanguage = {");
    expect(src).toMatch(/export default language;\n$/);
  });

  it("checks the scopes against Shiki's", () => {
    const sample = file("sample.mylang", 'let a = "x" in a\n<css>a { color: red }</css>\n');
    const r = run(
      "compile",
      file("mylang.json", GRAMMAR),
      "--out",
      path.join(tmp, "c.js"),
      "--check",
      sample,
    );
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/scopes: the same as Shiki's on (\d+) of \1 characters \(\d+ texts\)/);
  });

  it("warns about includes that match nothing and time that grows too fast", () => {
    const r = run(
      "compile",
      file("warn.json", {
        scopeName: "source.warn",
        patterns: [
          { include: "source.nothing" },
          // PureScript's grammar before Fire Opal patched it (scripts/textmate/regex-patches.ts):
          // on an unclosed `"(` it backtracks
          {
            match: String.raw`\((.*?)("(?:[ -\[\]-~]|(\\(?:NUL|SOH|STX|ETX|EOT|ENQ|ACK|BEL|BS|HT|LF|VT|FF|CR|SO|SI|DLE|DC1|DC2|DC3|DC4|NAK|SYN|ETB|CAN|EM|SUB|ESC|FS|GS|RS|US|SP|DEL|["\&'\\abfnrtv]))|(\\o[0-7]+)|(\\x\h+)|(\^[@-_]))*(::|∷)([ -\[\]-~]|(\\(?:NUL|SOH|STX|ETX|EOT|ENQ|ACK|BEL|BS|HT|LF|VT|FF|CR|SO|SI|DLE|DC1|DC2|DC3|DC4|NAK|SYN|ETB|CAN|EM|SUB|ESC|FS|GS|RS|US|SP|DEL|["\&'\\abfnrtv]))|(\\o[0-7]+)|(\\x\h+)|(\^[@-_]))*")`,
            name: "x.warn",
          },
        ],
      }),
      "--out",
      path.join(tmp, "warn.js"),
    );
    expect(r.code).toBe(0);
    expect(r.err).toMatch(
      /^warning: includes source\.nothing, which Fire Opal has no grammar for/m,
    );
    expect(r.err).toMatch(
      /^warning: highlighting time grows faster than the text on "\\"\(" repeated \(nested\): \d+ .*ms for 4,000/m,
    );
    expect(fs.existsSync(path.join(tmp, "warn.js"))).toBe(true);
  }, 120_000);

  it("writes nothing when a regex can't be translated", () => {
    const out = path.join(tmp, "bad.js");
    const r = run(
      "compile",
      file("bad.json", { scopeName: "source.bad", patterns: [{ match: "(?(1)a|b)" }] }),
      "--out",
      out,
    );
    expect(r.code).toBe(1);
    expect(r.err).toMatch(
      /^error: 1 regex of .* couldn't be translated to JavaScript, so nothing was written/,
    );
    expect(fs.existsSync(out)).toBe(false);
  });

  it("says what to do with files that aren't TextMate JSON", () => {
    const out = path.join(tmp, "x.js");
    const sublime = run("compile", file("x.sublime-syntax", "%YAML 1.2\n"), "--out", out);
    expect(sublime.code).toBe(1);
    expect(sublime.err).toMatch(/is a Sublime Text syntax, not a TextMate grammar/);
    for (const name of ["x.tmLanguage", "x.tmLanguage.yaml", "x.cson"]) {
      const r = run("compile", file(name, "x"), "--out", out);
      expect(r.code, name).toBe(1);
      expect(r.err, name).toMatch(/Fire Opal reads grammars as JSON\. Convert it first/);
    }
    const broken = run("compile", file("broken.json", "{"), "--out", out);
    expect(broken.err).toMatch(/isn't JSON/);
    expect(run("compile", file("n.json", { patterns: [] }), "--out", out).err).toMatch(
      /no "scopeName"/,
    );
  });

  it("explains its usage", () => {
    expect(run("--help").out).toMatch(/^Usage: fire-opal compile/);
    expect(run("--version").out.trim()).toBe(
      JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version,
    );
    const r = run("compile", file("g2.json", GRAMMAR));
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^error: --out <file> is required/);
    expect(run("compile", file("g3.json", GRAMMAR), "--out", path.join(tmp, "g.txt")).err).toMatch(
      /ends in \.js, \.mjs, \.ts or \.mts/,
    );
    expect(run("build").code).toBe(2);
  });
});
