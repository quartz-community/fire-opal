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
  antlr4: {
    opener: "tokens channels @ :alpha: :: fragment :upper: :alnum: _ -> :lower: /* ",
    expect: [
      ["// parser rules", 0, "comment.line.double-slash.antlr"],
      ["+", 0, "meta.rule.parser.antlr string.regexp.antlr"],
      ["grammar", 0, "keyword.other.antlr"],
      ["prog", 0, "meta.rule.parser.antlr entity.name.function.parser.antlr"],
    ],
  },
  armasm: {
    opener: "$ A-Za-z_ . | bin get incbin include lnk ; ' \" ",
    expect: [
      ["; add two numbers", 0, "comment.line.semicolon.armasm"],
      ["AREA", 0, "keyword.control.directive.armasm"],
      ["add", 2, "entity.name.label.armasm"],
      ["0x1000", 0, "constant.numeric.hex.armasm"],
    ],
  },
  autoit: {
    opener: "func \" ' #c omments-start s ",
    expect: [
      ["~ say hello", 0, "comment.line.semicolon.autoit"],
      ["MsgBoxConstants.au3", 0, "keyword.control.import.autoit string.parameter.import.autoit"],
      ["=", 0, "keyword.operator.assignment.autoit"],
      ["Global", 0, "storage.modifier.autoit"],
    ],
  },
  cooklang: {
    opener: "- 3 > -- [- @ internal ",
    expect: [
      [">>", 0, "keyword.cooklang.punctuation.section.mapping.begin.cooklang"],
      [
        "servings",
        0,
        "meta.embedded.block.frontmatter string.unquoted.plain.out.yaml entity.name.tag.yaml",
      ],
      ["2", 0, "meta.embedded.block.frontmatter constant.numeric.integer.yaml"],
      ["3", 0, "meta.number.integer.decimal.cooklang constant.numeric.value.cooklang"],
    ],
  },
  "dns-zone-file": {
    opener: "A-Za-z0-9_ - 0-9A-Za-z I i N n A-Za-z0-9 ( ",
    expect: [
      ["; zone for example.com", 0, "comment.line.semicolon.zone_file"],
      [
        "ns1.example.com.",
        1,
        "string.quoted.single.address.zone_file string.quoted.single.resource.address.zone_file",
      ],
      ["@", 0, "keyword.directive.zone_file"],
      ["example.com.", 0, "keyword.directive.zone_file variable.other.directive.zone_file"],
    ],
  },
  dot: {
    opener: '" // # /* ',
    expect: [
      ["#336699", 0, "string.quoted.double.dot"],
      ["->", 0, "keyword.operator.dot"],
      ["digraph", 0, "storage.type.dot"],
      ["rankdir", 0, "support.constant.attribute.graph.dot"],
    ],
  },
  ejs: {
    opener: "<%= ",
    expect: [
      [
        "users",
        0,
        "meta.tag.structure.ul.start.html meta.attribute.class.html string.quoted.double.html",
      ],
      [
        "%",
        1,
        "source.js.embedded.html meta.function.expression.js meta.block.js keyword.operator.arithmetic.js",
      ],
      [
        "function",
        0,
        "source.js.embedded.html meta.function.expression.js storage.type.function.js",
      ],
      ["ul", 0, "meta.tag.structure.ul.start.html entity.name.tag.html"],
    ],
  },
  "excel-formula": {
    opener: '" ',
    expect: [
      ["High", 0, "string.quoted.double.excel"],
      ["=", 0, "keyword.operator.excel"],
      ["IF", 0, "support.function.excel"],
      ["100", 0, "constant.numeric.excel"],
    ],
  },
  "firestore-security-rules": {
    opener: "service cloud firebase . firestore storage match / { function ( ) ",
    expect: [
      ["rules_version = '2';", 0, "comment.block.documentation.fs"],
      ["service", 0, "meta.root.fs keyword.control.fs"],
      ["firestore", 0, "meta.root.fs storage.type.class.fs"],
      [
        "read",
        1,
        "meta.root.fs meta.matcher.fs meta.matcher.fs meta.allow.fs meta.allow.head.fs meta.allow.scope.fs support.type.builtin.fs support.type.builtin.fs",
      ],
    ],
  },
  gcode: {
    opener: "; < ",
    expect: [
      ["; part: bracket", 0, "comment.gcode"],
      ["X0", 0, "string.gcode"],
      ["M3", 0, "keyword.operator.quantifier.regexp.gcode"],
      ["S12000", 0, "constant.language.gcode"],
    ],
  },
  "go-module": {
    opener: '( // " ` [ ',
    expect: [
      ["example.com/hello", 0, "string.unquoted.go.mod"],
      ["module", 0, "keyword.go.mod"],
      ["v1.6.0", 0, "constant.language.go.mod"],
      ["//", 0, "comment.line.double-slash.go.mod punctuation.definition.comment.go.mod"],
    ],
  },
  "icu-message-format": {
    opener: "' # { 0-9 A-Za-z_ A-Za-z0-9_ , plural selectordinal = select ",
    expect: [
      [
        "plural",
        0,
        "meta.placeholder.icu meta.argument.plural.icu keyword.other.argument-type.icu",
      ],
      [
        "=0",
        0,
        "meta.placeholder.icu meta.argument.plural.icu constant.other.language.selector.icu",
      ],
      ["count", 0, "meta.placeholder.icu variable.other.argument.icu"],
      ["{", 0, "meta.placeholder.icu punctuation.definition.placeholder.begin.icu"],
    ],
  },
  iecst: {
    opener: "a-zA-Z_0-9 ( VAR _ INPUT OUTPUT IN_OUT TEMP GLOBAL ACCESS EXTERNAL INST ",
    expect: [
      ["(* motor control *)", 0, "comment.block.st"],
      [":=", 0, "keyword.operator.assignment.st"],
      ["TON", 0, "storage.type.class.st"],
      ["FB_Motor", 0, "storage.type.class.st entity.name.function.st"],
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
  lilypond: {
    opener: '% " << < hordmode :alpha: igure mode s aper \\= # ',
    expect: [
      ["2.24.0", 0, "string.lilypond"],
      ["\\version", 0, "keyword.other.lilypond"],
      ["\\relative", 0, "support.function.lilypond"],
      ["4", 0, "meta.expression-block.lilypond constant.numeric.integer.lilypond"],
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
  processing: {
    opener: "@ ( new [ assert class interface enum extends implements /* * ",
    expect: [
      ["=", 0, "keyword.operator.assignment.processing"],
      ["float", 0, "storage.type.primitive.processing"],
      [
        "setup",
        0,
        "meta.method.processing meta.method.identifier.processing entity.name.function.processing",
      ],
      ["size", 0, "meta.method.processing meta.method.body.processing support.function.processing"],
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
  q: {
    opener: 'x feature / \\ " ',
    expect: [
      ["/ trades table", 0, "comment.line.q"],
      ['"a string"', 0, "string.quoted.q"],
      ["select", 0, "keyword.other.q"],
      ["`IBM`MSFT`IBM", 0, "support.type.symbol.q"],
    ],
  },
  qsharp: {
    opener: "// / /// CCNOT CNOT CX CY CZ SWAP SX H S ",
    expect: [
      ["namespace", 0, "keyword.other.namespace.qsharp"],
      ["Result", 0, "storage.type.qsharp"],
      ["Demo", 0, "entity.name.type.namespace.qsharp"],
      ["H", 0, "support.function.quantum.qsharp"],
    ],
  },
  reason: {
    opener: "[ @ 1,3 :space: :alpha: : ? inherit method // /* /** ",
    expect: [
      ["/* a module */", 0, "comment.block"],
      ["string", 0, "support.type string.regexp"],
      ["=", 0, "keyword.control.less"],
      ["let", 0, "storage.type"],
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
  renpy: {
    opener: "# class a-zA-Z_ a-zA-Z_0-9 : ( A-Za-z_ A-Za-z0-9_ , def lambda @ ",
    expect: [
      [
        "Eileen",
        0,
        "meta.function-call.python.renpy meta.function-call.arguments.python.renpy string.quoted.double.single-line.python.renpy",
      ],
      ["define", 0, "keyword.python.renpy"],
      ["start", 0, "entity.name.section.python.renpy.label.renpy"],
      ["1", 0, "constant.numeric.integer.decimal.python.renpy"],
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
  smarty: {
    opener: "{ literal } {% * ' \" ",
    expect: [
      ["* the user list *}", 0, "comment.block.smarty"],
      [
        "on",
        0,
        "meta.tag.structure.li.start.html meta.attribute.class.html string.quoted.double.html",
      ],
      ["foreach", 0, "meta.embedded.line.tag.smarty source.smarty keyword.control.smarty"],
      ["h1", 0, "meta.tag.structure.h1.start.html entity.name.tag.html"],
    ],
  },
  xquery: {
    opener: "jsoniq version (# (:~ <? (: \" ' < -_a-zA-Z0-9 -._a-zA-Z0-9 : ",
    expect: [
      ["(: books under 30 :)", 0, "comment.xquery"],
      ['"3.1"', 0, "string.xquery"],
      ["xquery", 0, "keyword.xquery"],
      ["year", 0, "punctuation.definition.tag.xquery entity.other.attribute-name.xquery"],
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
