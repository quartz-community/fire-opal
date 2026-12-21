// Solidity, labelled by tree-sitter-solidity's syntax tree (the npm release's wasm): each
// identifier's row is what the tree says it is, and the colour it should have the one Opal gives
// that kind in TypeScript (as Java's oracle): types, calls and member access the function colour,
// parameters, struct members, state variables and struct arguments the property colour. Inline
// assembly (Yul) is left out. nvim-treesitter's highlight query over the same tree is scored too.
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  pinned,
  type Step,
} from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const VERSION = "1.2.13";
const SHA256 = "07420813d7668445152a5d5d2017e0fb84cb27342257e1add3cc7462eec7f811";
const wasm = () =>
  pinned(
    `https://unpkg.com/tree-sitter-solidity@${VERSION}/tree-sitter-solidity.wasm`,
    `tree-sitter/tree-sitter-solidity-${VERSION}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier", "enum_value"]);
const TYPE_DECLS = new Set([
  "contract_declaration",
  "interface_declaration",
  "library_declaration",
  "struct_declaration",
  "enum_declaration",
  "event_definition",
  "error_declaration",
  "user_defined_type_definition",
]);
const PARAMETERS = new Set(["parameter", "event_parameter", "error_parameter", "return_parameter"]);

/** The node is the call's callee: `f(`, `a.f(`. */
const callee = (call: Step, expr: Step) => call.node.firstNamedChild?.id === expr.node.id;

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "assembly_statement" || t === "import_directive" || t === "pragma_directive")
      return undefined;
  }
  if (id.type === "enum_value") return ["enum value", P];
  // `mapping(address owner => uint balance)`: a key's or a value's name
  if (id.field === "key_identifier" || id.field === "value_identifier")
    return ["other", [null, "property"]];
  if (p.type === "user_defined_type" || p.type === "type_name") return ["type use", F];
  if (id.field === "name" && TYPE_DECLS.has(p.type)) return ["type decl", F];
  if (id.field === "name" && (p.type === "function_definition" || p.type === "modifier_definition"))
    return ["function decl", F];
  if (p.type === "modifier_invocation") return ["call", F];
  if (p.type === "expression" && g?.type === "call_expression" && callee(g, p)) return ["call", F];
  if (p.type === "expression" && g?.type === "emit_statement") return ["call", F];
  if (p.type === "member_expression" && id.field === "property") {
    const call = path[k - 3];
    if (g?.type === "expression" && call?.type === "call_expression" && callee(call, g))
      return ["call", F];
    return ["member access", ["property", "function"]];
  }
  if (PARAMETERS.has(p.type) && id.field === "name") return ["parameter decl", P];
  if (p.type === "struct_member" && id.field === "name") return ["struct member", P];
  if (p.type === "state_variable_declaration" && id.field === "name") return ["state variable", P];
  if (p.type === "constant_variable_declaration" && id.field === "name")
    return ["other", [null, "property"]];
  if (
    (p.type === "call_struct_argument" || p.type === "struct_field_assignment") &&
    id.field === "name"
  )
    return ["named argument", P];
  // a local variable, a state variable's use, `msg`, `_`: no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- Solidity's scopes, for the parameters' uses: functions, modifiers, constructors (their
// parameters and named returns), blocks and loops. A local is visible after its statement.

const FUNCTIONS = new Set([
  "function_definition",
  "modifier_definition",
  "constructor_definition",
  "fallback_receive_definition",
]);
const BLOCKS = new Set(["block_statement", "function_body", "for_statement", "catch_clause"]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (BLOCKS.has(node.type)) return "block";
    // (an event's or an error's parameters: no code)
    if (node.type === "event_definition" || node.type === "error_declaration") return "block";
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "variable_declaration" && id.field === "name") {
      for (let a = path.length - 2; a >= 0; a--)
        if (path[a]!.type === "variable_declaration_statement") return { after: path[a]!.node };
      return true;
    }
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Solidity",
  reference: `tree-sitter-solidity ${VERSION}'s syntax tree`,
  inputs: (only) => (only ?? corpus("solidity")).map((file) => ({ file, language: "solidity" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "solidity") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "member access",
    "parameter decl",
    "parameter use",
    "struct member",
    "state variable",
    "named argument",
    "enum value",
    "other",
  ],
  thresholds: {
    "type use": 0.97,
    "member access": 0.98,
    "parameter decl": 0.98,
    "parameter use": 0.98,
    "struct member": 0.97,
    "state variable": 0.97,
    "named argument": 0.97,
    other: 0.99,
  },
};

export default language;
