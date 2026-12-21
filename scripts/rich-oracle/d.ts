// D, labelled by tree-sitter-d's syntax tree (gdamore's v0.9.1, built from source:
// scripts/rich-oracle/new-clike/build.ts): each identifier's row is what the tree says it is, and
// the colour it should have the one Opal gives that kind in TypeScript (as Java's oracle): types,
// calls and member access the function colour, parameters, fields and enum members the property
// colour. nvim-treesitter's highlight query over the same tree is scored too.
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

const REV = "64f27931b4e6fdd75af1102c79bacbca68a8dacc"; // v0.9.1
const SHA256 = "d57ad7f2022b52e7d54e0a7578aa9b4a249e5c23989d9052ab135aae6ddd70ed";
const wasm = () =>
  Promise.resolve(sourceWasm("d", "https://github.com/gdamore/tree-sitter-d", REV, SHA256));

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier"]);
const TYPE_DECLS = new Set([
  "struct_declaration",
  "class_declaration",
  "interface_declaration",
  "union_declaration",
  "enum_declaration",
  "template_declaration",
  "mixin_template_declaration",
]);

/** The node is its parent's first named child. */
const first = (parent: Step, child: Step) => parent.node.firstNamedChild?.id === child.node.id;

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "import_declaration" || t === "module_declaration") return undefined;
  }
  if (p.type === "type") {
    // (the grammar takes `a.b.f (x)`'s callee and some statements for types)
    const holder = g?.type;
    if (holder === "call_expression" || holder === "alias_reassign") {
      if (holder === "call_expression" && !id.node.nextNamedSibling) return ["call", F];
      return id.node.previousNamedSibling
        ? ["member access", ["property", "function"]]
        : ["other", [null, "property"]];
    }
    return ["type use", F];
  }
  if (TYPE_DECLS.has(p.type)) return ["type decl", F];
  if (p.type === "template_parameter") return ["type decl", F];
  if (p.type === "function_declaration") return ["function decl", F];
  if (p.type === "call_expression" && first(p, id)) return ["call", F];
  if (p.type === "template_instance" && first(p, id)) {
    // `map!(f)(xs)`, `to!string(x)`: a template's instance, called or not
    return ["call", F];
  }
  if (p.type === "property_expression" && !first(p, id)) {
    if (g?.type === "call_expression" && first(g, p)) return ["call", F];
    return ["member access", ["property", "function"]];
  }
  if (p.type === "parameter") return ["parameter decl", P];
  if (p.type === "function_literal" && id.node.nextNamedSibling) return ["parameter decl", P];
  if (p.type === "catch_parameter" || (p.type === "catch_statement" && id.node.nextNamedSibling))
    return ["parameter decl", P];
  if (p.type === "declarator" && first(p, id) && g?.type === "variable_declaration") {
    if (path[k - 3]?.type === "aggregate_body") return ["field decl", P];
    return ["other", [null, "property"]];
  }
  if (p.type === "enum_member" || p.type === "anonymous_enum_member") return ["enum member", P];
  // a local variable, a field's use, a label: no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- D's scopes, for the parameters' uses: functions, constructors and function literals (their
// parameters), blocks and loops. A local is visible after its declarator.

const FUNCTIONS = new Set(["function_declaration", "constructor", "function_literal"]);
const BLOCKS = new Set([
  "block_statement",
  "scope_statement",
  "for_statement",
  "foreach_statement",
  "catch_statement",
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
    if (p.type === "declarator" && first(p, id)) return { after: p.node };
    if (p.type === "auto_declaration" && id.field === "variable") return { after: p.node };
    if (p.type === "foreach_type") return true;
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "D",
  reference: `tree-sitter-d v0.9.1's syntax tree`,
  inputs: (only) => (only ?? corpus("d")).map((file) => ({ file, language: "d" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "d") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "member access",
    "parameter decl",
    "parameter use",
    "field decl",
    "enum member",
    "other",
  ],
  // (the grammar takes some names in expressions for types: `type use` and `other` have noise;
  // 15% of the corpus's files have parse errors)
  thresholds: {
    "type use": 0.7,
    "member access": 0.97,
    "parameter decl": 0.93,
    "parameter use": 0.9,
    "field decl": 0.85,
    "enum member": 0.95,
    other: 0.97,
  },
};

export default language;
