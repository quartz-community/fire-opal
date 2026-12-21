// The vendored TextMate grammars (src/textmate/grammars-vendor/, third-party grammars for languages
// Prism has and Shiki hasn't, compiled by scripts/textmate/gen-local.ts) through scopeTokenizerFor:
// a few scopes per language on its sample (test/textmate/fixtures/<id>/, written for Opal), each the
// scope stack vscode-textmate with Oniguruma gives that token (scripts/textmate/check-vendor.ts
// compares every character of the samples, Opal's corpus and fuzz input with it), and linear time.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasScopes, scopeTokenizerFor } from "../../src/textmate";
import { VENDOR_LANGUAGES, VENDOR_NAMES } from "../../src/textmate/grammars/vendor";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const sample = (id: string) => {
  const dir = path.join(FIXTURES, id);
  return fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]!), "utf8");
};

/**
 * Per language: its begin delimiters (for nesting), and tokens of its sample with their scopes
 * (root left out) as vscode-textmate gives them: text, which occurrence (whole words), scopes.
 * (BQN's 1-modifier glyphs are left out: that regex uses `\K`, which scripts/textmate/onig-to-js.ts
 * doesn't translate, so they get no scope here.)
 */
const LANGUAGES: Record<string, { opener: string; expect: Array<[string, number, string]> }> = {
  dot: {
    opener: '" // # /* ',
    expect: [
      ["#336699", 0, "string.quoted.double.dot"],
      ["->", 0, "keyword.operator.dot"],
      ["digraph", 0, "storage.type.dot"],
      ["rankdir", 0, "support.constant.attribute.graph.dot"],
    ],
  },
  ignore: {
    opener: "# : ( ) , attr [ ",
    expect: [
      ["*", 0, "meta.pattern.gitignore keyword.operator.glob.wildcard.gitignore"],
      ["dist", 0, "meta.pattern.gitignore entity.other.file.name.gitignore"],
      ["#", 0, "comment.line.number-sign.gitignore punctuation.definition.comment.gitignore"],
    ],
  },
  "plant-uml": {
    opener: "@start a-z : \" ' /' skinparam << >> { title note ",
    expect: [
      ["' a comment", 0, "diagram.source.wsd comment.line.comment.source.wsd"],
      ['"Web Server"', 0, "diagram.source.wsd string.quoted.double.source.wsd"],
      ["@startuml", 0, "diagram.source.wsd keyword.control.diagram.source.wsd"],
      ["User", 0, "diagram.source.wsd support.variable.source.wsd"],
    ],
  },
  promql: {
    opener: "` ",
    expect: [
      ["# error ratio", 0, "comment.line.number-sign.promql"],
      ['"5.."', 0, "string.quoted.double.promql"],
      ["sum", 0, "keyword.operator.aggregator.promql'"],
      ["rate", 0, "support.function.promql"],
    ],
  },
  rego: {
    opener: '$ " ` \\ { ',
    expect: [
      ["admin", 0, "string.quoted.double.rego"],
      ["package", 0, "keyword.other.rego"],
      ["count", 0, "meta.function-call.rego support.function.any-method.rego"],
      ["0", 0, "constant.numeric.rego"],
    ],
  },
  robotframework: {
    opener: "2 [ @& { * variables proměnné variabelen varijable muuttujat variablen variáveis ",
    expect: [
      [
        "SeleniumLibrary",
        0,
        "meta.section.settings.robotframework meta.setting.other.robotframework string.unquoted.argument.robotframework",
      ],
      [
        "*** Settings ***",
        0,
        "meta.section.settings.robotframework keyword.other.header.settings.robotframework",
      ],
      [
        "Valid Login",
        0,
        "meta.section.testcases.robotframework entity.name.function.testcase.name.robotframework",
      ],
      [
        "URL",
        0,
        "meta.section.variables.robotframework meta.variables.setting.robotframework meta.variable.assign.robotframework variable.name.readwrite.robotframework",
      ],
    ],
  },
};

/** The scopes (root left out) of the `nth` occurrence of `text` in `code`, which must be one token. */
function scopeOf(id: string, code: string, text: string, nth: number): string {
  const word = (i: number) => i >= 0 && i < code.length && /\w/.test(code[i]!);
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    do at = code.indexOf(text, at + 1);
    while (
      at >= 0 &&
      ((/^\w/.test(text) && word(at - 1)) || (/\w$/.test(text) && word(at + text.length)))
    );
    if (at < 0) throw new Error(`no ${text}`);
  }
  let pos = 0;
  for (const t of scopeTokenizerFor(id)!(code)) {
    if (pos <= at && at < pos + t.content.length) {
      expect(t.content.trim(), `token at ${JSON.stringify(text)}`).toBe(text);
      return t.scopes.split(" ").slice(1).join(" ");
    }
    pos += t.content.length;
  }
  throw new Error("not covered");
}

describe("vendored grammars: languages and names", () => {
  it("every vendored language has a sample and expectations", () => {
    expect(Object.keys(LANGUAGES).sort()).toEqual(Object.keys(VENDOR_LANGUAGES).sort());
  });
  it("every fence name gives a tokenizer", () => {
    for (const name of Object.keys(VENDOR_NAMES)) {
      expect(hasScopes(name), name).toBe(true);
      expect(scopeTokenizerFor(name.toUpperCase()), name).toBeDefined();
    }
  });
});

describe("vendored grammars: scopes (vscode-textmate's)", () => {
  for (const [id, { expect: tokens }] of Object.entries(LANGUAGES))
    it(id, () => {
      const code = sample(id);
      const [root] = VENDOR_LANGUAGES[id]!;
      const toks = scopeTokenizerFor(id)!(code);
      expect(toks.map((t) => t.content).join("")).toBe(code);
      for (const t of toks) expect(t.scopes.split(" ")[0]).toBe(root);
      for (const [text, nth, scopes] of tokens)
        expect(scopeOf(id, code, text, nth), `${id}: ${JSON.stringify(text)}`).toBe(scopes);
    });
});

const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

/**
 * Languages whose begin delimiters nested on one line aren't linear: those embedding Shiki's HTML
 * grammar, which is superlinear on long lines of tags on the engine itself (`a < b ` repeated).
 */
const ONE_LINE_NESTING_SLOW = new Set(["etlua", "smarty"]);

describe("vendored grammars: linear time", () => {
  for (const [id, { opener }] of Object.entries(LANGUAGES))
    it(id, () => {
      const run = scopeTokenizerFor(id)!;
      const flat = sample(id).replace(/\s+/g, " ").trim() + " ";
      const texts = (n: number): Record<string, string> => {
        const fill = (unit: string) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
        return {
          "a long line": fill(flat),
          ...(ONE_LINE_NESTING_SLOW.has(id) ? {} : { "nested on one line": fill(opener) }),
          "nested over lines": fill(opener + "\n"),
          unclosed: (opener + fill(flat + "\n")).slice(0, n),
        };
      };
      const small = texts(10_000);
      const large = texts(40_000);
      for (const kind of Object.keys(small)) {
        run(small[kind]!);
        let a = Infinity;
        let b = Infinity;
        for (let i = 0; i < 3; i++) {
          a = Math.min(
            a,
            cpu(() => run(small[kind]!)),
          );
          b = Math.min(
            b,
            cpu(() => run(large[kind]!)),
          );
        }
        expect(
          b / Math.max(a, 0.5),
          `${kind}: ${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`,
        ).toBeLessThan(10);
      }
    });
});
