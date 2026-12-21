// V, labelled by tree-sitter-v's syntax tree (v-analyzer's grammar, built from source at the
// revision nvim-treesitter pins): each identifier's row is what the tree says it is (a type, a
// member read, a parameter, a struct's field, an initializer's key, …), and the colour it should
// have is the one Opal gives that kind in JavaScript and Go: types, calls and member reads the
// function colour (`class-name`, `function`, `property-access`), parameters, fields and keys the
// property colour. V has no shadowing, so a parameter's uses are every name the scopes resolve to
// it. The grammar trails V's syntax (a third of the corpus has parse errors): names inside an
// `ERROR` are left out. nvim-treesitter's highlight query over the same tree is scored too, for
// comparison with an editor.
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REPO = "https://github.com/vlang/v-analyzer";
const REV = "1edcc6f0a634c6943cbd9df748fb3c6d5b94c467";
const SHA256 = "7e3d4d6f65fcb7c940ac8b2a689b348f3dca030f988d8331c49e58951a2c8d0a";
const wasm = () => sourceWasm("v", REPO, REV, SHA256, "tree_sitter_v");

const F = ["function"];
const P = ["property"];
/** A member read: Opal's `property-access` (the function colour), or a field's. */
const M = ["function", "property"];

const IDS = new Set(["identifier"]);

const TYPE_DECLS = new Set([
  "struct_declaration",
  "enum_declaration",
  "interface_declaration",
  "type_declaration",
]);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const me = path.at(-1)!;
  // (a name tree-sitter made up for a missing one)
  if (me.node.startIndex === me.node.endIndex) return undefined;
  const p = up(path)!;
  const t = p.type;
  for (let i = path.length - 2; i >= 0; i--) {
    const a = path[i]!.type;
    if (a === "import_declaration" || a === "module_clause") return ["import", [null, ...F]];
    if (a === "attribute") return ["attribute", [null, ...F]];
    if (a === "block" || a === "source_file") break;
  }
  if (t === "label_reference" || t === "label_definition") return ["label", [null]];
  if (TYPE_DECLS.has(t) && me.field === "name") return ["type decl", F];
  if (t === "function_declaration" && me.field === "name") return ["function decl", F];
  if (t === "interface_method_definition" && me.field === "name") return ["function decl", F];
  if ((t === "parameter_declaration" || t === "receiver") && me.field === "name")
    return ["parameter decl", P];
  if (t === "generic_parameter") return ["type parameter", F];
  if (t === "struct_field_declaration" && me.field === "name") return ["field decl", P];
  if (t === "enum_field_definition") return ["enum field", P];
  if (t === "const_definition") return ["constant decl", [null]];
  if (t === "var_definition") return ["variable decl", [null]];
  if (t === "type_reference_expression") return ["type use", F];
  if (t !== "reference_expression") return ["other", [null]];
  // a reference: what it is in its parent
  const g = up(path, 1)!;
  const gg = up(path, 2);
  if (g.type === "qualified_type") return ["package in a type", [null, ...F]];
  if (g.type === "field_name") return ["literal key", P];
  if (g.type === "enum_fetch") return ["enum literal", M];
  if (g.type === "selector_expression" && p.field === "field") {
    if (gg?.type === "call_expression" && g.field === "name") return ["call", F];
    return ["member", M];
  }
  if (g.type === "call_expression" && p.field === "name") return ["call", F];
  if (g.type === "expression_list" && gg?.type === "var_declaration" && g.field === "var_list")
    return ["variable decl", [null]];
  if (g.type === "mutable_expression") {
    const v = up(path, 3);
    if (gg?.type === "expression_list" && gg.field === "var_list" && v?.type === "var_declaration")
      return ["variable decl", [null]];
  }
  return ["other", [null]];
}

// ---- V's scopes, for the parameters' uses: a function's receiver and parameters are visible in
// its body (a closure's in its own: it sees an outer name only through its capture list, which
// code that compiles has, so lexical scopes resolve the same). V forbids shadowing.
const SCOPES: ScopeRules = {
  names: IDS,
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (node.type === "function_declaration" || node.type === "function_literal") return "function";
    if (node.type === "block") return "block";
    // `fn (x int) int` as a type: its parameters name nothing
    if (node.type === "function_type") return "block";
    return undefined;
  },
  declares(path) {
    const p = up(path)!;
    if (p.type === "var_definition") return true;
    if (p.type === "const_definition") return true;
    const g = up(path, 1);
    if (
      p.type === "reference_expression" &&
      g?.type === "expression_list" &&
      g.field === "var_list"
    )
      return { after: up(path, 2)!.node };
    return undefined;
  },
  ignore(path) {
    const p = up(path)!;
    const g = up(path, 1);
    if (p.type !== "reference_expression") return true;
    return (
      (g?.type === "selector_expression" && p.field === "field") ||
      g?.type === "field_name" ||
      g?.type === "enum_fetch" ||
      g?.type === "qualified_type"
    );
  },
};

let parse: ((code: string) => ReturnType<typeof labelTree>) | undefined;

const language: OracleLanguage = {
  name: "V",
  reference: `tree-sitter-v ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("v")).map((file) => ({ file, language: "v" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "v") };
  },
  rows: [
    "type decl",
    "type use",
    "package in a type",
    "type parameter",
    "function decl",
    "call",
    "member",
    "enum literal",
    "field decl",
    "enum field",
    "literal key",
    "parameter decl",
    "parameter use",
    "variable decl",
    "constant decl",
    "attribute",
    "label",
    "import",
    "other",
  ],
  thresholds: {
    "type use": 0.97,
    "type parameter": 0.95,
    member: 0.99,
    "enum literal": 0.99,
    "field decl": 0.97,
    "enum field": 0.95,
    "literal key": 0.98,
    "parameter decl": 0.98,
    "parameter use": 0.98,
    // names that aren't any of these keep Obsidian's colour (none): precision (the misses: struct
    // initializers the grammar reads as something else, `return Match{ next: j }`)
    "variable decl": 0.99,
    "constant decl": 0.99,
    attribute: 0.99,
    import: 0.99,
    other: 0.99,
  },
};

export default language;
