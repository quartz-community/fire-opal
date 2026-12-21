// Java, labelled by tree-sitter-java's syntax tree (a pinned release): each identifier's row is
// what the tree says it is (a type, a parameter, a field, a call, a field access, …), and the
// colour it should have is the one Opal gives that kind in TypeScript: types, calls and field
// access the function colour (`class-name`, `function`, `property-access`), parameters, fields
// and annotation arguments the property colour. nvim-treesitter's highlight query over the same
// tree is scored too, for comparison with an editor.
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

const TAG = "v0.23.5";
const SHA256 = "4fdeac4ca6ca089f06c6f7e562abcac1733cd465728cc7031ebb73c2019122c4";
const wasm = () =>
  pinned(
    `https://github.com/tree-sitter/tree-sitter-java/releases/download/${TAG}/tree-sitter-java.wasm`,
    `tree-sitter/tree-sitter-java-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier", "type_identifier"]);
const TYPE_DECLS = new Set([
  "class_declaration",
  "interface_declaration",
  "enum_declaration",
  "record_declaration",
  "annotation_type_declaration",
]);
const FUNCTION_DECLS = new Set([
  "method_declaration",
  "constructor_declaration",
  "compact_constructor_declaration",
  "annotation_type_element_declaration",
]);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "import_declaration" || t === "package_declaration" || t === "module_declaration")
      return ["import", [null, "function"]];
  }
  if (id.type === "type_identifier") return id.node.text === "var" ? undefined : ["type use", F];
  if (id.field === "name" && TYPE_DECLS.has(p.type)) return ["type decl", F];
  if (id.field === "name" && FUNCTION_DECLS.has(p.type)) return ["function decl", F];
  if (p.type === "method_invocation" && id.field === "name") return ["call", F];
  if (p.type === "method_reference" && id.node.previousSibling?.type === "::")
    return ["method reference", F];
  if (p.type === "field_access" && id.field === "field")
    return ["field access", ["property", "function"]];
  if (
    (p.type === "formal_parameter" && id.field === "name") ||
    (p.type === "catch_formal_parameter" && id.field === "name") ||
    (p.type === "variable_declarator" && g?.type === "spread_parameter") ||
    (p.type === "lambda_expression" && id.field === "parameters") ||
    p.type === "inferred_parameters"
  )
    return ["parameter decl", P];
  if (
    p.type === "variable_declarator" &&
    id.field === "name" &&
    (g?.type === "field_declaration" || g?.type === "constant_declaration")
  )
    return ["field decl", P];
  if (p.type === "element_value_pair" && id.field === "key") return ["annotation argument", P];
  if (p.type === "enum_constant" && id.field === "name") return ["enum constant", P];
  // a local variable, a variable's or a field's use, a label: no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- Java's scopes, for the parameters' uses: methods, constructors and lambdas (their
// parameters), blocks, loops, `catch`, `try (…)` and switch cases. A local is visible after its
// declarator; pattern variables (`o instanceof Foo f`, `case P(var x)`) bind in the scope around
// them. A record's components are the parameters of its compact constructor (`record P(int x)
// { P { … x … } }`) and fields elsewhere (a `class` scope: not seen from methods). Fields aren't
// tracked: a parameter hides a field anyway.

const FUNCTIONS = new Set([
  "method_declaration",
  "constructor_declaration",
  "compact_constructor_declaration",
  "lambda_expression",
]);
const BLOCKS = new Set([
  "block",
  "for_statement",
  "enhanced_for_statement",
  "catch_clause",
  "try_with_resources_statement",
  "switch_block_statement_group",
  "switch_rule",
]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (BLOCKS.has(node.type)) return "block";
    if (node.type === "record_declaration") return "class";
    return undefined;
  },
  implicit(scope) {
    if (scope.type !== "compact_constructor_declaration") return [];
    const record = scope.parent?.parent;
    const params =
      record?.type === "record_declaration" ? record.childForFieldName("parameters") : null;
    return (params?.namedChildren ?? []).flatMap((c) => c?.childForFieldName("name")?.text ?? []);
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "variable_declarator" && id.field === "name") {
      const decl = up(path, 1)!.type;
      return decl === "local_variable_declaration" ? { after: p.node } : undefined;
    }
    if ((p.type === "enhanced_for_statement" || p.type === "resource") && id.field === "name")
      return true;
    if (
      p.type === "type_pattern" ||
      p.type === "record_pattern_component" ||
      (p.type === "instanceof_expression" && id.field === "name")
    )
      return true;
    return undefined;
  },
  ignore(path) {
    const p = up(path)!.type;
    return p === "labeled_statement" || p === "break_statement" || p === "continue_statement";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Java",
  reference: `tree-sitter-java ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("java")).map((file) => ({ file, language: "java" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "java") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "method reference",
    "field access",
    "field decl",
    "parameter decl",
    "parameter use",
    "annotation argument",
    "enum constant",
    "import",
    "other",
  ],
  thresholds: {
    "field access": 0.95,
    "field decl": 0.95,
    "parameter decl": 0.95,
    "parameter use": 0.99,
    other: 0.99,
  },
};

export default language;
