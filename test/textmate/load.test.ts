// loadLanguages: grammars load on demand (any of a language's names), with the languages they
// embed; tokenizing an unloaded language is an error, an unknown one undefined.
import { describe, expect, it } from "vitest";
import {
  fenceLanguages,
  hasScopes,
  highlightWithTheme,
  isLoaded,
  loadLanguages,
  scopeTokenizerFor,
} from "../../src/index";

describe("loadLanguages", () => {
  it("unknown languages: undefined, never an error", async () => {
    expect(hasScopes("no-such-language")).toBe(false);
    expect(scopeTokenizerFor("no-such-language")).toBeUndefined();
    expect(await loadLanguages(["no-such-language"])).toEqual([]);
  });
  it("a language not loaded: an error that says so", () => {
    expect(hasScopes("Python")).toBe(true);
    expect(isLoaded("python")).toBe(false);
    expect(() => scopeTokenizerFor("py")).toThrow(/loadLanguages/);
    expect(() => highlightWithTheme("x", "py", { settings: [] })).toThrow(/loadLanguages/);
  });
  it("loads by any name, once, with the languages it embeds", async () => {
    const [a, b] = await Promise.all([loadLanguages(["py", "HTML"]), loadLanguages(["python"])]);
    expect(a).toEqual(["python", "html"]);
    expect(b).toEqual(["python"]);
    expect(isLoaded("python")).toBe(true);
    // HTML embeds JavaScript and CSS; CSS's hand-written scanner, though, loads only with CSS
    expect(isLoaded("javascript")).toBe(true);
    expect(isLoaded("css")).toBe(false);
    const code = "<p>a</p>\n<script>let x = 1;</script>\n<style>a { color: red }</style>\n";
    const tokens = scopeTokenizerFor("html")!(code);
    expect(tokens.map((t) => t.content).join("")).toBe(code);
    expect(tokens.some((t) => t.scopes.includes("source.css"))).toBe(true);
    expect(tokens.some((t) => t.scopes.includes("source.js"))).toBe(true);
  });
  it("hand-written scanners load with their grammar", async () => {
    await loadLanguages(["kt", "yml"]);
    expect(isLoaded("kotlin")).toBe(true);
    expect(scopeTokenizerFor("yaml")!("a: 1\n")[0]!.scopes).toMatch(/^source\.yaml /);
  });
  it("Prism's names and Shiki's aliases", async () => {
    const names: Record<string, string> = {
      apacheconf: "apache",
      django: "jinja",
      jinja2: "jinja",
      fortran: "fortran-free-form",
      gradle: "groovy",
      nasm: "asm",
      rest: "rst",
      vbnet: "vb",
      "splunk-spl": "splunk",
      arduino: "cpp",
      ino: "cpp",
      editorconfig: "ini",
      jsonp: "javascript",
      mata: "stata",
      mongodb: "javascript",
      flow: "typescript",
      n4js: "typescript",
      opencl: "c",
      markup: "html",
      sh: "shellscript",
      "c#": "csharp",
      yml: "yaml",
      svg: "xml",
      mathml: "xml",
      ssml: "xml",
      atom: "xml",
      rss: "xml",
      autohotkey: "ahk",
      gawk: "awk",
      oscript: "bsl",
      dotnet: "csharp",
      cilkc: "c",
      cilk: "cpp",
      gettext: "po",
      gni: "gn",
      mustache: "handlebars",
      jsdoc: "javascript",
      webmanifest: "json",
      context: "latex",
      emacs: "emacs-lisp",
      objectivec: "objective-c",
      objectpascal: "pascal",
      pq: "powerquery",
      purs: "purescript",
      rkt: "racket",
      cshtml: "razor",
      "shell-session": "shellsession",
      "sh-session": "shellsession",
      sol: "solidity",
      rq: "sparql",
      trig: "turtle",
      "visual-basic": "vb",
      vba: "vb",
      mathematica: "wolfram",
      nb: "wolfram",
    };
    expect(await loadLanguages(Object.keys(names))).toEqual([...new Set(Object.values(names))]);
    for (const name of Object.keys(names)) expect(isLoaded(name)).toBe(true);
  });
});

describe("fenceLanguages", () => {
  it("the languages a host's fence rules embed, by the host's names", async () => {
    expect(() => fenceLanguages("mdc", "py")).toThrow(/loadLanguages/);
    await loadLanguages(["markdown", "mdx", "asciidoc"]);
    expect(fenceLanguages("markdown", "rpy")).toEqual(["python"]);
    expect(fenceLanguages("md", "pl")).toEqual(["perl"]);
    // a fence of the host itself (its contents are Markdown again, fences and all)
    expect(fenceLanguages("markdown", "md")).toEqual(["markdown"]);
    expect(fenceLanguages("markdown", "Markdown")).toEqual(["markdown"]);
    expect(fenceLanguages("markdown", "PY title=x")).toEqual(["python"]);
    expect(fenceLanguages("markdown", "py{.x}")).toEqual(["python"]);
    expect(fenceLanguages("markdown", "php")).toEqual(["html", "php"]);
    expect(fenceLanguages("markdown", "patch")).toEqual(["diff"]);
    expect(fenceLanguages("markdown", "nix")).toEqual(["nix"]);
    expect(fenceLanguages("mdx", "golang")).toEqual(["go"]);
    expect(fenceLanguages("asciidoc", "haskell")).toEqual(["haskell"]);
    expect(fenceLanguages("markdown", "no-such-language")).toEqual([]);
    expect(fenceLanguages("markdown", "")).toEqual([]);
    expect(fenceLanguages("python", "js")).toEqual([]);
  });
  it("loading them highlights the fence as the host's grammar does", async () => {
    for (const [name, code, suffix] of [
      ["rpy", "x = 1", ".python"],
      ["pl", "my $x = 1;", ".perl"],
      ["es6", "let x = 1;", ".js"],
    ] as const) {
      await loadLanguages(["markdown", ...fenceLanguages("markdown", name)]);
      const tokens = scopeTokenizerFor("markdown")!("```" + name + "\n" + code + "\n```\n");
      const own = tokens.some((t) =>
        t.scopes.split(" ").some((s) => s.endsWith(suffix) && !s.startsWith("meta.embedded")),
      );
      expect(own, name).toBe(true);
    }
  });
});
