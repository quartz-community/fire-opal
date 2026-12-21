// TypeScript and TSX, labelled by the TypeScript compiler's semantic classification (TypeScript's
// language service, the 2020 format: class, interface, type parameter, parameter, property, …),
// one file per language service so files don't see each other. Identifiers the compiler can't
// resolve (a missing import) are left out. Each identifier then counts as coloured consistently
// if the colour Opal gives it (`category()`) is the one its kind should have:
//
//   class, interface, enum, type, type parameter, namespace -> function (Obsidian's class-name)
//   function, method -> function;  property -> property;  parameter -> property (Prism's
//   `parameter`);  variable -> none or property (Prism's `variable`)
//
// tree-sitter with nvim-treesitter's highlight queries is scored the same way for comparison.
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { corpus } from "../../test/parity/corpus";
import { type Engine, type Label, nvimHighlighter, type OracleLanguage } from "./lib";

const require = createRequire(import.meta.url);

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

const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.Preserve,
  // (JavaScript's oracle, javascript.ts, labels .js and .jsx files with it)
  allowJs: true,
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

/** The identifiers of a file (`.ts`, `.tsx`, `.js`, `.jsx`), labelled. */
export function labels(fileName: string, code: string): Label[] {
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

const language: OracleLanguage = {
  name: "TypeScript",
  reference: "the TypeScript compiler's classification",
  inputs: (only) =>
    only
      ? only.map((file) => ({ file, language: file.endsWith(".tsx") ? "tsx" : "typescript" }))
      : [
          ...corpus("typescript").map((file) => ({ file, language: "typescript" })),
          ...corpus("tsx").map((file) => ({ file, language: "tsx" })),
        ],
  labels: (code, lang, index) => labels(`/virtual/${index}.${lang === "tsx" ? "tsx" : "ts"}`, code),
  async engines() {
    const dir = path.dirname(require.resolve("tree-sitter-typescript/package.json"));
    const engines: Record<string, Engine> = {
      typescript: await nvimHighlighter(
        path.join(dir, "tree-sitter-typescript.wasm"),
        "typescript",
      ),
      tsx: await nvimHighlighter(path.join(dir, "tree-sitter-tsx.wasm"), "tsx"),
    };
    return { "tree-sitter": (code, lang) => engines[lang]!(code, lang) };
  },
  rows: [
    "type decl",
    "type use",
    "class as value",
    "function decl",
    "call",
    // a function's name as a value (`xs.map(f)`), not called
    "function ref",
    "property decl",
    "property use",
    "parameter decl",
    "parameter use",
    "variable decl",
    "variable use",
    "enum member",
  ],
  thresholds: {
    "type use": 0.95,
    "property decl": 0.98,
    "parameter decl": 0.85,
    // (a function-typed parameter is a function to TypeScript: its uses are "function ref")
    "parameter use": 0.99,
  },
};

export default language;
