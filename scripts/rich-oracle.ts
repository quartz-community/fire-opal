// How well the rich tokens (`tokens: "rich"`) colour TypeScript identifiers by what they are, with
// the TypeScript compiler as the reference: `npm run oracle:rich` (dev only, not shipped).
//
// Each file is labelled by the compiler's semantic classification (TypeScript's language
// service, the 2020 format: class, interface, type parameter, parameter, property, …), one file
// per language service so files don't see each other. Identifiers the compiler can't resolve
// (a missing import) are left out. Each identifier then counts as coloured consistently if the
// colour Opal gives it (`category()`) is the one its kind should have:
//
//   class, interface, enum, type, type parameter, namespace -> function (Obsidian's class-name)
//   function, method -> function;  property -> property;  parameter -> property (Prism's
//   `parameter`);  variable -> none or property (Prism's `variable`)
//
// tree-sitter with nvim-treesitter's highlight queries (fetched at a pinned commit into
// .corpus/nvim-treesitter) is scored the same way for comparison: an editor-grade highlighter.
// Exits 1 when a rich score, on the identifiers Obsidian leaves plain (the only ones the rich mode
// may colour), falls under its threshold (THRESHOLDS).
//
// Usage: tsx scripts/rich-oracle.ts [--no-tree-sitter] [--files a.ts,b.tsx] [--misses "type use"]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { category, tokenizerFor, type TokenStream } from "../src/index";
import { corpus } from "../test/parity/corpus";

const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, "..");

/** The lowest share (of identifiers of each kind) the rich tokens must colour consistently. */
const THRESHOLDS: Record<string, number> = {
  "type use": 0.95,
  "property decl": 0.95,
  "parameter decl": 0.85,
};

/** nvim-treesitter's queries: this commit (2026-12-19). */
const NVIM_COMMIT = "ac130d8d0b6bbcd7e1bb77c350790739557b224b";

const TYPES = [
  "class",
  "enum",
  "interface",
  "namespace",
  "typeParameter",
  "type",
  "parameter",
  "variable",
  "enumMember",
  "property",
  "function",
  "member",
];
const TYPEISH = new Set(["class", "enum", "interface", "namespace", "typeParameter", "type"]);

interface Label {
  from: number;
  to: number;
  row: string;
  expect: Array<string | null>;
}

const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.Preserve,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
};
const registry = ts.createDocumentRegistry();

/** Whether a node is inside a type (an annotation, a type argument, a heritage clause). */
function inType(node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if (ts.isTypeNode(n) || ts.isHeritageClause(n)) return true;
    if (ts.isStatement(n) || ts.isBlock(n) || ts.isSourceFile(n)) return false;
  }
  return false;
}

function labels(fileName: string, code: string): Label[] {
  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => [fileName],
    getScriptVersion: () => "1",
    getScriptSnapshot: (f) =>
      f === fileName
        ? ts.ScriptSnapshot.fromString(code)
        : ts.sys.fileExists(f)
          ? ts.ScriptSnapshot.fromString(ts.sys.readFile(f)!)
          : undefined,
    getCurrentDirectory: () => "/",
    getCompilationSettings: () => options,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: (f) => f === fileName || ts.sys.fileExists(f),
    readFile: (f) => (f === fileName ? code : ts.sys.readFile(f)),
  };
  const ls = ts.createLanguageService(host, registry);
  const spans = ls.getEncodedSemanticClassifications(
    fileName,
    { start: 0, length: code.length },
    ts.SemanticClassificationFormat.TwentyTwenty,
  ).spans;
  const byStart = new Map<string, { type: string; decl: boolean }>();
  for (let i = 0; i < spans.length; i += 3) {
    const enc = spans[i + 2]!;
    byStart.set(`${spans[i]}:${spans[i + 1]}`, {
      type: TYPES[(enc >> 8) - 1]!,
      decl: (enc & 1) === 1,
    });
  }
  const sf = ls.getProgram()!.getSourceFile(fileName)!;
  const out: Label[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      const from = node.getStart(sf);
      const to = node.getEnd();
      const s = byStart.get(`${from}:${to - from}`);
      if (s) {
        const p = node.parent;
        const callee =
          (ts.isCallExpression(p) && p.expression === node) ||
          (ts.isPropertyAccessExpression(p) &&
            p.name === node &&
            ts.isCallExpression(p.parent) &&
            p.parent.expression === p);
        let row: string;
        let expect: Array<string | null>;
        if (TYPEISH.has(s.type))
          [row, expect] = s.decl
            ? ["type decl", ["function"]]
            : inType(node)
              ? ["type use", ["function"]]
              : // a class or namespace as a value (`String.fromCharCode`): uncoloured, as Obsidian's
                // JavaScript leaves it (`maybe-class-name`), or the function colour
                ["class as value", [null, "function"]];
        else if (s.type === "function" || s.type === "member")
          [row, expect] = [
            s.decl ? "function decl" : callee ? "call" : "function ref",
            ["function"],
          ];
        else if (s.type === "property")
          // a property read (`a.b`) may have the function colour: Obsidian's own JavaScript gives
          // it `property-access`, and the rich mode keeps TypeScript alike
          [row, expect] = s.decl
            ? ["property decl", ["property"]]
            : ["property use", ["property", "function"]];
        else if (s.type === "parameter")
          [row, expect] = [s.decl ? "parameter decl" : "parameter use", ["property"]];
        else if (s.type === "variable")
          [row, expect] = [s.decl ? "variable decl" : "variable use", [null, "property"]];
        else [row, expect] = ["enum member", ["tag", "value", "property"]];
        out.push({ from, to, row, expect });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  ls.dispose();
  return out;
}

/** The colour of each character, from a token stream. */
function colours(code: string, stream: TokenStream, inCss = false): Array<string | null> {
  const out: Array<string | null> = new Array(code.length).fill(null);
  let pos = 0;
  const walk = (items: TokenStream, inherited: string | null) => {
    for (const t of items) {
      if (typeof t === "string") {
        out.fill(inherited, pos, pos + t.length);
        pos += t.length;
        continue;
      }
      const classes = [t.type, ...(t.alias === undefined ? [] : [t.alias].flat())];
      const c = category(classes, inCss) ?? inherited;
      if (typeof t.content === "string") {
        out.fill(c, pos, pos + t.content.length);
        pos += t.content.length;
      } else walk(t.content, c);
    }
  };
  walk(stream, null);
  return out;
}

// ---- tree-sitter with nvim-treesitter's queries (later patterns win, as tree-sitter-highlight)
const CAPTURES: Array<[string, string | null]> = [
  ["comment", "comment"],
  ["string.regexp", "important"],
  ["string.escape", "string"],
  ["string", "string"],
  ["character", "string"],
  ["number", "value"],
  ["boolean", "value"],
  ["constant.builtin", "value"],
  ["constant", "tag"],
  ["keyword", "keyword"],
  ["variable.builtin", "keyword"],
  ["operator", "operator"],
  ["punctuation", "punctuation"],
  ["tag.attribute", "string"],
  ["tag.delimiter", "punctuation"],
  ["tag", "tag"],
  ["type", "function"],
  ["constructor", "function"],
  ["module", "function"],
  ["function", "function"],
  ["attribute", "function"],
  ["property", "property"],
  ["variable.member", "property"],
  ["variable.parameter", "property"],
  ["variable", null],
  ["label", null],
];
function captureColour(name: string): string | null {
  let best: string | null = null;
  let len = -1;
  for (const [p, c] of CAPTURES)
    if ((name === p || name.startsWith(p + ".")) && p.length > len) [best, len] = [c, p.length];
  return best;
}

async function nvimQuery(language: "typescript" | "tsx"): Promise<string> {
  const dir = path.join(root, ".corpus/nvim-treesitter", NVIM_COMMIT);
  fs.mkdirSync(dir, { recursive: true });
  const get = async (name: string): Promise<string> => {
    const file = path.join(dir, `${name}.scm`);
    if (!fs.existsSync(file)) {
      const url = `https://raw.githubusercontent.com/nvim-treesitter/nvim-treesitter/${NVIM_COMMIT}/runtime/queries/${name}/highlights.scm`;
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      fs.writeFileSync(file, await res.text());
    }
    const src = fs.readFileSync(file, "utf8");
    const inherits = /^; inherits: *([\w,]+)/m.exec(src);
    const parents = inherits
      ? await Promise.all(inherits[1]!.split(",").map((p) => get(p.trim())))
      : [];
    return [...parents, src].join("\n");
  };
  const lua = (p: string) =>
    p.replace(
      /%([udlwsapx.%_\-[\]()*+?^$])/g,
      (_, c: string) =>
        ({
          u: "[A-Z]",
          d: "[0-9]",
          l: "[a-z]",
          w: "[A-Za-z0-9]",
          s: "\\s",
          a: "[A-Za-z]",
          p: "[!-/:-@\\[-`{-~]",
          x: "[0-9A-Fa-f]",
        })[c] ?? "\\" + c,
    );
  return (await get(language))
    .replace(/\(#set! @\w+ [\w.]+ "[^"]*"\)/g, "")
    .replace(
      /#(not-)?lua-match\? (@[\w.]+) "((?:[^"\\]|\\.)*)"/g,
      (_, not: string | undefined, cap: string, pat: string) =>
        `#${not ?? ""}match? ${cap} "${lua(pat).replace(/\\/g, "\\\\")}"`,
    );
}

async function treeSitter(): Promise<
  ((code: string, language: string) => Array<string | null>) | undefined
> {
  const { Parser, Language, Query } = await import("web-tree-sitter");
  await Parser.init();
  const parser = new Parser();
  const dir = path.dirname(require.resolve("tree-sitter-typescript/package.json"));
  const setups: Record<
    string,
    { language: InstanceType<typeof Language>; query: InstanceType<typeof Query> }
  > = {};
  for (const [name, wasm] of [
    ["typescript", "tree-sitter-typescript.wasm"],
    ["tsx", "tree-sitter-tsx.wasm"],
  ] as const) {
    const language = await Language.load(path.join(dir, wasm));
    setups[name] = { language, query: new Query(language, await nvimQuery(name)) };
  }
  return (code, name) => {
    const { language, query } = setups[name]!;
    parser.setLanguage(language);
    const tree = parser.parse(code)!;
    const best = new Map<
      string,
      { from: number; to: number; name: string; pr: number; pi: number }
    >();
    for (const c of query.captures(tree.rootNode)) {
      if (/^(spell|nospell|conceal|none|_)/.test(c.name)) continue;
      const key = `${c.node.startIndex}:${c.node.endIndex}`;
      const pr = Number(
        c.setProperties?.priority ?? query.setProperties[c.patternIndex]?.priority ?? 100,
      );
      const b = best.get(key);
      if (!b || pr > b.pr || (pr === b.pr && c.patternIndex >= b.pi))
        best.set(key, {
          from: c.node.startIndex,
          to: c.node.endIndex,
          name: c.name,
          pr,
          pi: c.patternIndex,
        });
    }
    tree.delete();
    const out: Array<string | null> = new Array(code.length).fill(null);
    for (const s of [...best.values()].sort((a, b) => b.to - b.from - (a.to - a.from)))
      out.fill(captureColour(s.name), s.from, s.to);
    return out;
  };
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.includes("--files") ? args[args.indexOf("--files") + 1]!.split(",") : undefined;
  const inputs: Array<{ file: string; language: "typescript" | "tsx" }> = only
    ? only.map((file) => ({ file, language: file.endsWith(".tsx") ? "tsx" : "typescript" }))
    : [
        ...corpus("typescript").map((file) => ({ file, language: "typescript" as const })),
        ...corpus("tsx").map((file) => ({ file, language: "tsx" as const })),
      ];
  if (!inputs.length)
    throw new Error("no TypeScript corpus: run `npx tsx scripts/fetch-corpus.ts typescript tsx`");
  let ts_: Awaited<ReturnType<typeof treeSitter>>;
  if (!args.includes("--no-tree-sitter")) ts_ = await treeSitter();

  const engines: Record<string, (code: string, language: string) => Array<string | null>> = {
    obsidian: (code, language) => colours(code, tokenizerFor(language)!(code)),
    rich: (code, language) => colours(code, tokenizerFor(language, { tokens: "rich" })!(code)),
    ...(ts_ ? { "tree-sitter": ts_ } : {}),
  };
  const misses = args.includes("--misses") ? args[args.indexOf("--misses") + 1] : undefined;
  const shown: string[] = [];
  const score: Record<string, Record<string, [number, number]>> = {};
  // the identifiers Obsidian leaves plain: the only ones the rich mode may colour (it never
  // changes an exact token, so a type parameter `T`, Prism's `constant`, keeps its colour)
  const reachable: Record<string, [number, number]> = {};
  let total = 0;
  inputs.forEach(({ file, language }, i) => {
    const code = fs.readFileSync(file, "utf8");
    const virtual = `/virtual/${i}.${language === "tsx" ? "tsx" : "ts"}`;
    const ls = labels(virtual, code);
    total += ls.length;
    const exact = engines.obsidian!(code, language);
    const rich = engines.rich!(code, language);
    for (const l of ls) {
      if (exact.slice(l.from, l.to).some((c) => c !== null)) continue;
      const seen = new Set(rich.slice(l.from, l.to));
      const r = (reachable[l.row] ??= [0, 0]);
      r[1]++;
      if (seen.size === 1 && l.expect.includes([...seen][0]!)) r[0]++;
    }
    for (const [name, run] of Object.entries(engines)) {
      const c = run(code, language);
      const rows = (score[name] ??= {});
      for (const l of ls) {
        const seen = new Set(c.slice(l.from, l.to));
        const colour = seen.size === 1 ? [...seen][0]! : "mixed";
        const r = (rows[l.row] ??= [0, 0]);
        r[1]++;
        if (l.expect.includes(colour)) r[0]++;
        else if (
          name === "rich" &&
          l.row === misses &&
          shown.length < 40 &&
          exact.slice(l.from, l.to).every((x) => x === null)
        ) {
          const line = code
            .slice(code.lastIndexOf("\n", l.from) + 1, code.indexOf("\n", l.to) >>> 0)
            .trim();
          shown.push(`${code.slice(l.from, l.to)} (${colour}): ${line.slice(0, 110)}`);
        }
      }
    }
  });

  if (shown.length) console.log(shown.join("\n") + "\n");
  const rows = [
    "type decl",
    "type use",
    "class as value",
    "function decl",
    "call",
    "property decl",
    "property use",
    "parameter decl",
    "parameter use",
    "variable decl",
    "variable use",
    "enum member",
  ];
  const names = Object.keys(engines);
  console.log(`${inputs.length} files, ${total} identifiers the compiler classifies\n`);
  console.log(`| kind (n) | ${names.join(" | ")} |\n|---|${names.map(() => "---").join("|")}|`);
  for (const row of rows) {
    const n = score.rich![row]?.[1];
    if (!n) continue;
    console.log(
      `| ${row} (${n}) | ${names.map((e) => `${Math.round((score[e]![row]![0] / n) * 100)}%`).join(" | ")} |`,
    );
  }
  const all = (e: string) => {
    let a = 0;
    let b = 0;
    for (const [x, y] of Object.values(score[e]!)) [a, b] = [a + x, b + y];
    return `${Math.round((a / b) * 100)}%`;
  };
  console.log(`| **all** | ${names.map(all).join(" | ")} |`);

  console.log(`\nrich, on the identifiers Obsidian leaves plain:\n`);
  console.log("| kind (n) | rich |\n|---|---|");
  for (const row of rows) {
    const r = reachable[row];
    if (r?.[1]) console.log(`| ${row} (${r[1]}) | ${Math.round((r[0] / r[1]) * 100)}% |`);
  }
  const failed = Object.entries(THRESHOLDS).filter(([row, min]) => {
    const r = reachable[row];
    return r && r[0] / r[1] < min;
  });
  for (const [row, min] of failed) {
    const r = reachable[row]!;
    console.error(`FAIL ${row}: ${((r[0] / r[1]) * 100).toFixed(1)}% < ${min * 100}%`);
  }
  if (failed.length) process.exit(1);
  console.log(
    "\nthresholds met:",
    Object.entries(THRESHOLDS)
      .map(([r, m]) => `${r} >= ${m * 100}%`)
      .join(", "),
  );
}

await main();
