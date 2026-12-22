// The TextMate engine (src/textmate/engine.ts) on generated grammars (src/textmate/grammars/): what
// Shiki 4.7 gives (its scopes per non-space character, copied from it) where the grammars use the
// engine's harder parts: begin/while, embedded grammars and includes of grammars not loaded, end back
// references, injections, case-insensitive and Unicode regexes, atomic groups; and linear time.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import {
  engineStats,
  type GrammarData,
  precompile,
  Registry,
  tokenize,
} from "../../src/textmate/engine";
import { shiki } from "../../scripts/textmate/shiki";
import { linear } from "./linear";

const dir = path.join(import.meta.dirname, "../../src/textmate/grammars");
const manifest: Record<string, { scope: string; embedded?: string[] }> = JSON.parse(
  fs.readFileSync(path.join(dir, "manifest.json"), "utf8"),
);
const loaded = new Map<string, GrammarData>();
async function load(name: string): Promise<GrammarData> {
  let g = loaded.get(name);
  if (!g) loaded.set(name, (g = (await import(`../../src/textmate/grammars/${name}.ts`)).default));
  return g!;
}
/** A registry with these languages and those they embed (as Shiki loads a language). */
async function registry(...names: string[]): Promise<Registry> {
  const reg = new Registry();
  const add = async (n: string) => {
    for (const e of manifest[n]!.embedded ?? []) await add(e);
    reg.add(await load(n));
  };
  for (const n of names) await add(n);
  return reg;
}
/** Each character's scopes, the root left out. */
function scopes(reg: Registry, name: string, code: string): string[] {
  const scope = manifest[name]!.scope;
  const out = new Emitter(scope);
  tokenize(reg, scope, code, out);
  const at: string[] = [];
  for (const t of out.tokens)
    for (let i = 0; i < t.content.length; i++) at.push(t.scopes.split(" ").slice(1).join(" "));
  return at;
}
/** Our scopes for Shiki's tokens (theirs: its non-space tokens, in order). */
function compare(at: string[], code: string, theirs: Array<[string, string]>) {
  const ours: Array<[string, string]> = [];
  let from = 0;
  for (const [text] of theirs) {
    const k = code.indexOf(text, from);
    expect(k, text).toBeGreaterThanOrEqual(0);
    const s = new Set(at.slice(k, k + text.length).filter((_, i) => text[i]!.trim()));
    ours.push([text, [...s].join(" | ")]);
    from = k + text.length;
  }
  expect(ours).toEqual(theirs);
}

describe("textmate engine: Shiki's scopes", () => {
  it("\\K: the match starts where it is (BQN's `‿\\K_c`), as vscode-textmate scopes it", async () => {
    const code = "a‿_b‿_c x\n";
    const at = scopes(await registry("bqn"), "bqn", code);
    // (Shiki: `‿_` unscoped, `b` a class, `‿` unscoped, `_c ` a 1-modifier)
    expect(at[code.indexOf("‿_c")]).toBe("");
    expect(at[code.indexOf("_c")]).toBe("keyword.operator.modifier1.bqn");
    expect(at[code.indexOf("c x")]).toBe("keyword.operator.modifier1.bqn");
  });
  it("begin/while (a quote), an embedded grammar only when loaded (a fence)", async () => {
    const code = "> quote\nstill\n\n```js\nlet a = 1\n```\n";
    compare(scopes(await registry("markdown"), "markdown", code), code, [
      [">", "markup.quote.markdown punctuation.definition.quote.begin.markdown"],
      ["quote", "markup.quote.markdown meta.paragraph.markdown"],
      ["still", "meta.paragraph.markdown"],
      ["```", "markup.fenced_code.block.markdown punctuation.definition.markdown"],
      ["js", "markup.fenced_code.block.markdown fenced_code.block.language"],
      ["let a = 1", "markup.fenced_code.block.markdown"],
      ["```", "markup.fenced_code.block.markdown punctuation.definition.markdown"],
    ]);
    const js = "markup.fenced_code.block.markdown meta.embedded.block.javascript meta.var.expr.js";
    compare(scopes(await registry("markdown", "javascript"), "markdown", code), code, [
      [">", "markup.quote.markdown punctuation.definition.quote.begin.markdown"],
      ["quote", "markup.quote.markdown meta.paragraph.markdown"],
      ["still", "meta.paragraph.markdown"],
      ["```", "markup.fenced_code.block.markdown punctuation.definition.markdown"],
      ["js", "markup.fenced_code.block.markdown fenced_code.block.language.markdown"],
      ["let", `${js} storage.type.js`],
      [
        "a",
        `${js} meta.var-single-variable.expr.js meta.definition.variable.js variable.other.readwrite.js`,
      ],
      ["=", `${js} keyword.operator.assignment.js`],
      ["1", `${js} constant.numeric.decimal.js`],
      ["```", "markup.fenced_code.block.markdown punctuation.definition.markdown"],
    ]);
  });

  it("an end with the begin's capture in it (a heredoc), the capture in a scope name", async () => {
    const code = "cat <<EOF\nhi $x\nEOF\necho ok";
    const arg = "meta.statement.shell meta.statement.command.shell meta.argument.shell";
    const doc = `${arg} string.unquoted.heredoc.no-indent.EOF`;
    compare(scopes(await registry("shellscript"), "shellscript", code), code, [
      [
        "cat",
        "meta.statement.shell meta.statement.command.shell meta.statement.command.name.shell entity.name.function.call.shell entity.name.command.shell",
      ],
      ["<<", `${arg} keyword.operator.heredoc.shell`],
      ["EOF", `${arg} punctuation.definition.string.heredoc.delimiter.shell`],
      ["hi", doc],
      ["$", `${doc} punctuation.definition.variable.shell variable.other.normal.shell`],
      ["x", `${doc} variable.other.normal.shell`],
      ["EOF", `${arg} punctuation.definition.string.heredoc.delimiter.shell`],
      [
        "echo",
        "meta.statement.shell meta.statement.command.shell meta.statement.command.name.shell entity.name.function.call.shell entity.name.command.shell support.function.builtin.shell",
      ],
      ["ok", `${arg} string.unquoted.argument.shell`],
    ]);
  });

  it("case-insensitive regexes, ASCII and Cyrillic", async () => {
    const sql = "SeLeCt a FrOm t WHERE b = 1";
    compare(scopes(await registry("sql"), "sql", sql), sql, [
      ["SeLeCt", "keyword.other.DML.sql"],
      ["FrOm", "keyword.other.DML.sql"],
      ["WHERE", "keyword.other.DML.sql"],
      ["=", "keyword.operator.comparison.sql"],
      ["1", "constant.numeric.sql"],
    ]);
    const bsl = "Процедура Тест()\n  Пока Истина Цикл\n  КонецЦикла;\nКонецПроцедуры";
    compare(scopes(await registry("bsl"), "bsl", bsl), bsl, [
      ["Процедура", "storage.type.bsl"],
      ["Тест", "entity.name.function.bsl"],
      ["(", "punctuation.bracket.begin.bsl"],
      [")", "punctuation.bracket.end.bsl"],
      ["Пока", "keyword.control.repeat.bsl"],
      ["Истина", "constant.language.bsl"],
      ["Цикл", "keyword.control.repeat.bsl"],
      ["КонецЦикла", "keyword.control.repeat.bsl"],
      [";", "keyword.operator.bsl"],
      ["КонецПроцедуры", "storage.type.bsl"],
    ]);
  });

  it("atomic groups (CSS's attribute names)", async () => {
    const code = "p:not([class]) { max-width: 65ch; }";
    const pc = "meta.selector.css entity.other.attribute-name.pseudo-class.css";
    const list = "meta.property-list.css";
    compare(scopes(await registry("css"), "css", code), code, [
      ["p", "meta.selector.css entity.name.tag.css"],
      [":", `${pc} punctuation.definition.entity.css`],
      ["not", pc],
      ["(", "meta.selector.css punctuation.section.function.begin.bracket.round.css"],
      [
        "[",
        "meta.selector.css meta.attribute-selector.css punctuation.definition.entity.begin.bracket.square.css",
      ],
      ["class", "meta.selector.css meta.attribute-selector.css entity.other.attribute-name.css"],
      [
        "]",
        "meta.selector.css meta.attribute-selector.css punctuation.definition.entity.end.bracket.square.css",
      ],
      [")", "meta.selector.css punctuation.section.function.end.bracket.round.css"],
      ["{", `${list} punctuation.section.property-list.begin.bracket.curly.css`],
      ["max-width", `${list} meta.property-name.css support.type.property-name.css`],
      [":", `${list} punctuation.separator.key-value.css`],
      ["65", `${list} meta.property-value.css constant.numeric.css`],
      ["ch", `${list} meta.property-value.css constant.numeric.css keyword.other.unit.ch.css`],
      [";", `${list} punctuation.terminator.rule.css`],
      ["}", `${list} punctuation.section.property-list.end.bracket.curly.css`],
    ]);
  });

  it("embedded grammars (HTML's style and script) and injections (Vue's directives)", async () => {
    const html = "<style>a { color: red }</style><script>let x = 1</script>";
    const at = scopes(await registry("html"), "html", html);
    const css = "meta.embedded.block.html source.css meta.property-list.css";
    const js = "meta.embedded.block.html source.js meta.var.expr.js";
    compare(at, html, [
      [
        "<",
        "meta.embedded.block.html meta.tag.metadata.style.start.html punctuation.definition.tag.begin.html",
      ],
      ["style", "meta.embedded.block.html meta.tag.metadata.style.start.html entity.name.tag.html"],
      [
        ">",
        "meta.embedded.block.html meta.tag.metadata.style.start.html punctuation.definition.tag.end.html",
      ],
      ["a", "meta.embedded.block.html source.css"],
      ["{", `${css} punctuation.section.property-list.begin.bracket.curly.css`],
      ["color", `${css} meta.property-name.css support.type.property-name.css`],
      [":", `${css} punctuation.separator.key-value.css`],
      ["red", `${css} meta.property-value.css support.constant.color.w3c-standard-color-name.css`],
      ["}", `${css} punctuation.section.property-list.end.bracket.curly.css`],
      [
        "<",
        "meta.embedded.block.html meta.tag.metadata.style.end.html punctuation.definition.tag.begin.html source.css-ignored-vscode",
      ],
      [
        "/",
        "meta.embedded.block.html meta.tag.metadata.style.end.html punctuation.definition.tag.begin.html",
      ],
      ["style", "meta.embedded.block.html meta.tag.metadata.style.end.html entity.name.tag.html"],
      [
        ">",
        "meta.embedded.block.html meta.tag.metadata.style.end.html punctuation.definition.tag.end.html",
      ],
      [
        "<",
        "meta.embedded.block.html meta.tag.metadata.script.start.html punctuation.definition.tag.begin.html",
      ],
      [
        "script",
        "meta.embedded.block.html meta.tag.metadata.script.start.html entity.name.tag.html",
      ],
      [
        ">",
        "meta.embedded.block.html meta.tag.metadata.script.start.html punctuation.definition.tag.end.html",
      ],
      ["let", `${js} storage.type.js`],
      [
        "x",
        `${js} meta.var-single-variable.expr.js meta.definition.variable.js variable.other.readwrite.js`,
      ],
      ["=", `${js} keyword.operator.assignment.js`],
      ["1", `${js} constant.numeric.decimal.js`],
      ["<", `${js} keyword.operator.relational.js`],
      ["/", `${js} keyword.operator.arithmetic.js`],
      ["script", `${js} variable.other.readwrite.js`],
      [">", `${js} keyword.operator.relational.js`],
    ]);
    const vue = '<template><div v-if="ok">{{ msg }}</div></template>';
    const t = "meta.template.html.vue text.html.derivative";
    const dir = `${t} meta.tag.html meta.attribute.directive.control.vue`;
    compare(scopes(await registry("vue"), "vue", vue), vue, [
      ["<", "meta.template.html.vue punctuation.definition.tag.begin.html.vue"],
      ["template", "meta.template.html.vue entity.name.tag.template.html.vue"],
      [">", "meta.template.html.vue punctuation.definition.tag.end.html.vue"],
      ["<", `${t} meta.tag.html punctuation.definition.tag.begin.html`],
      ["div", `${t} meta.tag.html entity.name.tag.html`],
      ["v-if", `${dir} keyword.control.conditional.vue`],
      ["=", `${dir} punctuation.separator.key-value.html.vue`],
      ['"', `${dir} punctuation.definition.string.begin.html.vue`],
      ["ok", `${dir} source.ts.embedded.html.vue variable.other.readwrite.ts`],
      ['"', `${dir} punctuation.definition.string.end.html.vue`],
      [">", `${t} meta.tag.html punctuation.definition.tag.end.html`],
      ["{{", `${t} expression.embedded.vue punctuation.definition.interpolation.begin.html.vue`],
      [
        "msg",
        `${t} expression.embedded.vue source.ts.embedded.html.vue variable.other.readwrite.ts`,
      ],
      ["}}", `${t} expression.embedded.vue punctuation.definition.interpolation.end.html.vue`],
      ["<", `${t} meta.tag.html punctuation.definition.tag.begin.html`],
      ["/", `${t} meta.tag.html punctuation.definition.tag.begin.html`],
      ["div", `${t} meta.tag.html entity.name.tag.html`],
      [">", `${t} meta.tag.html punctuation.definition.tag.end.html`],
      ["<", "meta.tag.html.vue punctuation.definition.tag.begin.html.vue"],
      ["/", "meta.tag.html.vue punctuation.definition.tag.begin.html.vue"],
      ["template", "meta.tag.html.vue entity.name.tag.template.html.vue"],
      [">", "meta.tag.html.vue punctuation.definition.tag.end.html.vue"],
    ]);
  });

  it("covers every character, `\\r\\n` line breaks included", async () => {
    const reg = await registry("python");
    const code = 'x = "a"\r\n\r\ndef f():\r\n    return 1\r\n';
    expect(scopes(reg, "python", code)).toHaveLength(code.length);
    expect(scopes(reg, "python", code)).toEqual(scopes(reg, "python", code.replace(/\r/g, " ")));
  });
});

/** CPU time of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("textmate engine: linear time", () => {
  const CASES: Array<[string, string, string]> = [
    ["markdown", "quotes and lists", "> - a *b* `c`\n"],
    ["markdown", "unclosed emphasis", "*a _b [c "],
    ["html", "nesting", "<div><span a='b'>"],
    ["html", "unclosed attributes", '<a href="x '],
    ["css", "selectors", "a > b:not(.c) + d[e] "],
    ["ruby", "blocks", "x.each do |a| { b: [c, "],
    ["sql", "a long line", "SELECT a, b FROM t WHERE c = 1 AND "],
    ["cpp", "templates", "std::vector<std::map<int, "],
    ["yaml", "nesting", "- a: [b, {c: "],
    ["latex", "groups", "\\begin{x}{\\textbf{a "],
    ["shellscript", "substitutions", 'echo "$(a "${b'],
    ["php", "unclosed strings", '<?php $a = "{$b '],
    // one long line: a rule's patterns aren't searched to the line's end again per token
    ["html", "text with a stray <", "a < b "],
    // a run of spaces, a run longer than any keyword, a line that isn't ASCII (captures' scans)
    ["common-lisp", "spaces", " "],
    ["rust", "a run of operator characters", "="],
    ["fortran-free-form", "CJK text", "中 "],
    // a regex of the whole line (`^…$`) at its start; a regex needing one of a few characters
    ["plant-uml", "dots", "."],
    ["shellsession", "no prompt", "sh"],
  ];
  for (const [name, what, unit] of CASES)
    it(`${name}: ${what}`, async () => {
      const reg = await registry(name);
      const scope = manifest[name]!.scope;
      const run = (code: string) => tokenize(reg, scope, code, new Emitter(scope));
      const small = unit.repeat(Math.ceil(20_000 / unit.length));
      const large = unit.repeat(Math.ceil(80_000 / unit.length));
      run(small);
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 5; i++) {
        a = Math.min(
          a,
          cpu(() => run(small)),
        );
        b = Math.min(
          b,
          cpu(() => run(large)),
        );
      }
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    });
});

/** A grammar of rule and regex rows, as gen-grammar.ts writes them (regexes: translated sources). */
function synthetic(rules: unknown[], regexes: string[][]): GrammarData {
  return { name: "t", scope: "source.t", body: JSON.stringify([rules, regexes]) };
}
/** Each token's text and its scopes (the root left out). */
function tokens(reg: Registry, code: string): Array<[string, string]> {
  const out = new Emitter("source.t");
  tokenize(reg, "source.t", code, out);
  return out.tokens.map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);
}

describe("textmate engine: as Oniguruma, on edge cases", () => {
  it("captures' indices when a rule that needs them is read after its regex ran without", () => {
    // (rule 1 matches `x+` without captures, rule 3 the same regex with one: compiled first without)
    const g = synthetic(
      [
        [3, [1, 2]],
        [0, 0, "a", 0],
        [1, 1, "b", 0, 2, 0, [3]],
        [0, 0, "", [[0, "c", "", -1]]],
      ],
      [
        ["x+", ""],
        ["\\[", ""],
        ["\\]", ""],
      ],
    );
    precompile(g);
    const reg = new Registry([g]);
    expect(tokens(reg, "xx [xx]")).toEqual([
      ["xx", "a"],
      [" ", ""],
      ["[", "b"],
      ["xx", "b c"],
      ["]", "b"],
    ]);
  });

  it("an end with a back reference in one of its alternatives only (`\\1x|y`)", () => {
    // begin `(a)`, end `\1x|y`: `y` ends it although it doesn't start with the captured `a`
    const g = synthetic(
      [
        [3, [1]],
        [1, 0, "b", 0, 1, 0, []],
      ],
      [
        ["(a)", ""],
        ["\uE101x|y", ""],
      ],
    );
    const reg = new Registry([g]);
    expect(tokens(reg, "a b y z")).toEqual([
      ["a b y", "b"],
      [" z", ""],
    ]);
  });

  it("word characters as Oniguruma's: ² ½ ⓐ are, ① isn't", () => {
    // `\bx` (U+E005: `\b` in both readings)
    const g = synthetic(
      [
        [3, [1]],
        [0, 0, "k", 0],
      ],
      [["\uE005x", "<1"]],
    );
    const reg = new Registry([g]);
    const at = tokens(reg, "①x ⓐx ²x ½x _x");
    expect(at.filter(([, s]) => s === "k").length, JSON.stringify(at)).toBe(1);
    expect(at[0]).toEqual(["①", ""]);
    expect(at[1]).toEqual(["x", "k"]);
  });
});

describe("textmate engine: memory stays bounded across calls", () => {
  it("scope stacks: many distinct deeply nested texts", async () => {
    const reg = await registry("clojure");
    for (let k = 0; k < 30; k++) {
      const d = 400 + k * 37;
      const code = "(".repeat(d) + "x" + k + " " + ")".repeat(d) + "\n" + "[{".repeat(d);
      tokenize(reg, "source.clojure", code, new Emitter("source.clojure"));
      expect(engineStats().scopeChars).toBeLessThanOrEqual(16_000_000);
    }
  });

  it("ends with back references: many distinct heredoc delimiters", async () => {
    const reg = await registry("shellscript");
    const scope = manifest.shellscript!.scope;
    const run = (i: number) => {
      const out = new Emitter(scope);
      tokenize(reg, scope, `cat <<EOF_${i}\nhello\nEOF_${i}\nx\n`, out);
      return out.tokens;
    };
    run(0);
    const before = engineStats().regexes;
    for (let i = 0; i < 3000; i++) run(i);
    expect(engineStats().regexes - before).toBeLessThan(100);
    const linked = reg.linkedFor(scope)!;
    expect(linked.ends.size).toBeLessThanOrEqual(256);
    // (still ends there)
    expect(run(7).find((t) => t.content === "x")!.scopes).not.toContain("heredoc");
  });
});

const LINEAR_CASES: Record<string, Record<string, string>> = {
  "ts-tags": { "{{ nested": "{{", "{ nested": "{" },
  clojure: { "(* nested": "(*" },
  slim: { "a long line of text": "a b " },
};
const linearRegs = await Promise.all(
  Object.keys(LINEAR_CASES).map(async (n) => [n, await registry(n)] as const),
);

/** CPU time of `f`, best of five, in milliseconds. */
function best(f: () => unknown): number {
  f();
  let t = Infinity;
  for (let i = 0; i < 5; i++) t = Math.min(t, cpu(f));
  return t;
}

describe("textmate engine: injections under deep nesting, long lines' windows", () => {
  it("ts-tags: which injections apply is found per scope stack from its parent's (not per stack's depth)", async () => {
    // (TypeScript alone: with ts-tags' grammars loaded, their injections apply to it too)
    const reg = await registry("ts-tags");
    const plain = await registry("typescript");
    const code = "{{".repeat(2000);
    const run = (r: Registry, name: string) => () => {
      const scope = manifest[name]!.scope;
      tokenize(r, scope, code, new Emitter(scope));
    };
    // (it was ~250x TypeScript's time: each new stack tested every injection against all its scopes)
    const ours = best(run(reg, "ts-tags"));
    const ts = best(run(plain, "typescript"));
    expect(ours, `${ours.toFixed(1)} ms, TypeScript ${ts.toFixed(1)} ms`).toBeLessThan(
      20 * ts + 10,
    );
    // an injection deep in the nesting still applies (a tagged template's HTML)
    const deep = "{".repeat(600) + " html`<b>x</b>`";
    const at = scopes(reg, "ts-tags", deep);
    expect(at[deep.indexOf("<b>") + 1]).toContain("entity.name.tag");
  });

  for (const [name, unit] of [
    ["clojure", "(*"],
    ["slim", "a b "],
  ] as const)
    it(`${name} ${JSON.stringify(unit)}: a regex that needs the line break isn't run where the window ends before it`, async () => {
      const reg = await registry(name);
      const scope = manifest[name]!.scope;
      const code = unit.repeat(32_000);
      const ours = best(() => tokenize(reg, scope, code, new Emitter(scope)));
      const hl = await shiki.createHighlighter({ themes: ["github-dark"], langs: [name] });
      const theirs = best(() =>
        hl.codeToTokensBase(code, { lang: name, theme: "github-dark", tokenizeTimeLimit: 0 }),
      );
      hl.dispose();
      // (it was ~20x Shiki's time: the regex read to the window's end from each position)
      expect(ours, `${ours.toFixed(1)} ms, Shiki ${theirs.toFixed(1)} ms`).toBeLessThan(
        8 * theirs + 5,
      );
    });

  describe("linear time", () => {
    for (const [name, reg] of linearRegs) {
      const scope = manifest[name]!.scope;
      linear((code) => tokenize(reg, scope, code, new Emitter(scope)), LINEAR_CASES[name]!);
    }
  });
});
