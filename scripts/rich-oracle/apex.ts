// Apex, labelled by tree-sitter-sfapex's Apex grammar (built from the revision nvim-treesitter
// pins: scripts/rich-oracle/new-clike/build.ts): each identifier's row is what the tree says it is,
// and the colour it should have the one Opal gives that kind in TypeScript (as Java's oracle):
// types, calls and field access the function colour, parameters, fields and annotation arguments
// the property colour. SOQL and SOSL queries (Prism's `sql`) are left out. nvim-treesitter's
// highlight query over the same tree is scored too.
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  type Step,
} from "./lib";
import { sourceWasm } from "./new-clike/build";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REV = "06b8d2dc9258066df4139592c876bf5c37ce9fe5";
const SHA256 = "e12245b87757f8a1273bfff25b92dd8568187d3d5cc11cfe2d62a1c609d704d4";
const wasm = async () =>
  sourceWasm("apex", "https://github.com/aheber/tree-sitter-sfapex", REV, SHA256, "apex");

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier", "type_identifier"]);
const TYPE_DECLS = new Set([
  "class_declaration",
  "interface_declaration",
  "enum_declaration",
  "trigger_declaration",
]);
const FUNCTION_DECLS = new Set(["method_declaration", "constructor_declaration"]);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "query_expression") return undefined;
  }
  if (id.type === "type_identifier") return ["type use", F];
  if (id.field === "name" && TYPE_DECLS.has(p.type)) return ["type decl", F];
  if (p.type === "trigger_declaration" && id.field === "object") return ["type use", F];
  if (id.field === "name" && FUNCTION_DECLS.has(p.type)) return ["function decl", F];
  if (p.type === "method_invocation" && id.field === "name") return ["call", F];
  if (p.type === "field_access" && id.field === "field")
    return ["field access", ["property", "function"]];
  if (
    (p.type === "formal_parameter" && id.field === "name") ||
    (p.type === "catch_formal_parameter" && id.field === "name")
  )
    return ["parameter decl", P];
  if (
    p.type === "variable_declarator" &&
    id.field === "name" &&
    (g?.type === "field_declaration" || g?.type === "constant_declaration")
  )
    return ["field decl", P];
  if (p.type === "annotation_key_value" && id.field === "key") return ["annotation argument", P];
  if (p.type === "enum_constant") return ["enum constant", P];
  // a local variable, a variable's or a field's use: no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- Apex's scopes (as Java's): methods and constructors (their parameters), blocks, loops,
// `catch` and `when` arms. A local is visible after its declarator.

const FUNCTIONS = new Set(["method_declaration", "constructor_declaration"]);
const BLOCKS = new Set([
  "block",
  "constructor_body",
  "for_statement",
  "enhanced_for_statement",
  "catch_clause",
  "switch_rule",
]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (BLOCKS.has(node.type)) return "block";
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "variable_declarator" && id.field === "name") {
      const decl = up(path, 1)!.type;
      return decl === "local_variable_declaration" ? { after: p.node } : undefined;
    }
    if (p.type === "enhanced_for_statement" && id.field === "name") return true;
    // `when Account a {`
    if (p.type === "when_sobject_type" && id.type === "identifier") return true;
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Apex",
  reference: `tree-sitter-sfapex @ ${REV.slice(0, 8)}'s syntax tree (apex)`,
  inputs: (only) => (only ?? corpus("apex")).map((file) => ({ file, language: "apex" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = withParameterUses(tree, labelTree(tree, IDS, kind), SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "apex") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "field access",
    "field decl",
    "parameter decl",
    "parameter use",
    "annotation argument",
    "enum constant",
    "other",
  ],
  thresholds: {
    "type use": 0.85,
    "field access": 0.98,
    "field decl": 0.97,
    "parameter decl": 0.98,
    "parameter use": 0.98,
    "annotation argument": 0.9,
    other: 0.99,
  },
};

export default language;
