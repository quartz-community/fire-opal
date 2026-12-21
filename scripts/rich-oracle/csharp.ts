// C#, labelled by tree-sitter-c-sharp's syntax tree (a pinned release): each identifier's row is
// what the tree says it is, and the colour it should have the one Opal gives that kind in
// TypeScript: types, calls and member access the function colour (`class-name`, `function`,
// `property-access`), parameters, fields, properties, enum members, tuple element names and
// object initializers' members the property colour. nvim-treesitter's highlight query over the
// same tree is scored too, for comparison with an editor.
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

const TAG = "v0.25.0";
const SHA256 = "4be20411b807f72245e339ffafb8cfb9ffcc1e870221ed83f15bd1402c93b2b5";
const wasm = () =>
  pinned(
    `https://github.com/tree-sitter/tree-sitter-c-sharp/releases/download/${TAG}/tree-sitter-c_sharp.wasm`,
    `tree-sitter/tree-sitter-c_sharp-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier", "implicit_parameter"]);
const TYPE_DECLS = new Set([
  "class_declaration",
  "struct_declaration",
  "interface_declaration",
  "enum_declaration",
  "record_declaration",
  "delegate_declaration",
]);
const FUNCTION_DECLS = new Set([
  "method_declaration",
  "local_function_statement",
  "constructor_declaration",
  "destructor_declaration",
]);
/** Nodes that are part of a type around a name (`A.B`, `A<B>`, `A?`, `A[]`). */
const TYPE_PARTS = new Set([
  "qualified_name",
  "generic_name",
  "nullable_type",
  "array_type",
  "pointer_type",
  "alias_qualified_name",
  "ref_type",
  "scoped_type",
  "type_argument_list",
]);
/** Nodes whose children are types. */
const TYPE_HOLDERS = new Set([
  "base_list",
  "type_argument_list",
  "type_parameter_constraint",
  "type_constraint",
  "typeof_expression",
  "sizeof_expression",
  "default_expression",
]);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  if (id.node.text === "var" || id.node.text === "nameof" || id.node.text === "value")
    return undefined;
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "using_directive" || t === "extern_alias_directive")
      return ["using", [null, "function"]];
    if (
      (t === "namespace_declaration" || t === "file_scoped_namespace_declaration") &&
      path[a + 1]!.field === "name"
    )
      return ["using", [null, "function"]];
    if (t === "attribute") return ["attribute", [null, "function", "property", "punctuation"]];
    if (t === "type_parameter_constraints_clause") return ["type use", F];
  }
  if (p.type === "type_parameter") return ["type decl", F];
  if (id.field === "name" && TYPE_DECLS.has(p.type)) return ["type decl", F];
  if (id.field === "name" && FUNCTION_DECLS.has(p.type)) return ["function decl", F];
  // a type: up through its parts to a `type` field or a holder of types
  for (let a = k; a > 0; a--) {
    const step = path[a]!;
    const up = path[a - 1]!;
    if (step.field === "type" || step.field === "returns") {
      if (
        up.type === "tuple_element" ||
        up.type === "declaration_expression" ||
        TYPE_PARTS.has(up.type) ||
        true
      )
        return ["type use", F];
    }
    if (TYPE_HOLDERS.has(up.type)) return ["type use", F];
    if (up.type === "as_expression" && step.field === "right") return ["type use", F];
    if (up.type === "is_expression" && step.field === "right") return ["type use", F];
    if (!TYPE_PARTS.has(up.type)) break;
    if (up.type === "generic_name" && path[a - 2]?.field === "function") break;
  }
  // a call: `f(`, `o.f(`, `f<T>(`
  let callee = k;
  if (p.type === "generic_name") callee = k - 1;
  const c = path[callee]!;
  const cp = path[callee - 1]!;
  if (cp.type === "invocation_expression" && c.field === "function") return ["call", F];
  if (
    (cp.type === "member_access_expression" || cp.type === "member_binding_expression") &&
    c.field === "name"
  ) {
    const call = path[callee - 2];
    if (call?.type === "invocation_expression" && path[callee - 1]!.field === "function")
      return ["call", F];
    if (
      cp.type === "member_binding_expression" &&
      call?.type === "conditional_access_expression" &&
      path[callee - 3]?.type === "invocation_expression"
    )
      return ["call", F];
    return ["member access", ["property", "function"]];
  }
  if (
    (p.type === "parameter" && id.field === "name") ||
    // `params int[] xs`: tree-sitter-c-sharp leaves out its `parameter` node
    (p.type === "parameter_list" && id.field === "name") ||
    id.type === "implicit_parameter" ||
    (p.type === "catch_declaration" && id.field === "name")
  )
    return ["parameter decl", P];
  if (p.type === "variable_declarator" && id.field === "name") {
    const decl = path[k - 3];
    if (decl?.type === "field_declaration" || decl?.type === "event_field_declaration")
      return ["field decl", P];
    return ["other", [null, "property"]];
  }
  if ((p.type === "property_declaration" || p.type === "event_declaration") && id.field === "name")
    return ["field decl", P];
  if (p.type === "enum_member_declaration") return ["enum member", P];
  if (p.type === "tuple_element" && id.field === "name") return ["tuple element", P];
  if (p.type === "argument" && id.field === "name") return ["named argument", ["punctuation"]];
  if (
    p.type === "assignment_expression" &&
    id.field === "left" &&
    g?.type === "initializer_expression"
  )
    return ["initializer member", P];
  return ["other", [null, "property"]];
}

// ---- C#'s scopes, for the parameters' uses: methods, constructors, operators, local functions,
// lambdas, anonymous methods, accessors and indexers (their parameters; a `set`, `init`, `add` or
// `remove` accessor has `value`), blocks, loops, `catch`, `using`, `fixed`, switch sections and
// arms, and LINQ queries. A type's primary constructor parameters (`class C(int x)`) are visible
// in all its members (C# 12). A local is visible after its declarator; pattern and `out var`
// variables bind in the scope around them. Fields aren't tracked: a parameter hides a field anyway.

const FUNCTIONS = new Set([
  "method_declaration",
  "constructor_declaration",
  "destructor_declaration",
  "operator_declaration",
  "conversion_operator_declaration",
  "local_function_statement",
  "lambda_expression",
  "anonymous_method_expression",
  "accessor_declaration",
  "indexer_declaration",
  // (parameters of no code)
  "delegate_declaration",
  "function_pointer_type",
]);
const BLOCKS = new Set([
  "block",
  "for_statement",
  "foreach_statement",
  "catch_clause",
  "using_statement",
  "fixed_statement",
  "switch_section",
  "switch_expression_arm",
  "query_expression",
  "class_declaration",
  "struct_declaration",
  "record_declaration",
]);
/** Accessors with an implicit `value`. */
const SETTERS = new Set(["set", "init", "add", "remove"]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier", "implicit_parameter"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (BLOCKS.has(node.type)) return "block";
    return undefined;
  },
  implicit: (scope) =>
    scope.type === "accessor_declaration" &&
    SETTERS.has(scope.childForFieldName("name")?.text ?? "")
      ? ["value"]
      : [],
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (
      id.field !== "name" &&
      id.field !== "left" &&
      p.type !== "parenthesized_variable_designation"
    )
      return undefined;
    if (p.type === "variable_declarator") {
      const decl = up(path, 2)?.type;
      if (decl === "field_declaration" || decl === "event_field_declaration") return undefined;
      return { after: p.node };
    }
    if (
      (p.type === "foreach_statement" && id.field === "left") ||
      p.type === "declaration_expression" ||
      p.type === "parenthesized_variable_designation" ||
      p.type === "declaration_pattern" ||
      p.type === "var_pattern" ||
      p.type === "from_clause" ||
      p.type === "let_clause" ||
      p.type === "join_clause" ||
      p.type === "join_into_clause" ||
      p.type === "query_continuation"
    )
      return true;
    return undefined;
  },
  ignore(path) {
    const p = up(path)!.type;
    return p === "labeled_statement" || p === "goto_statement";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "C#",
  reference: `tree-sitter-c-sharp ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("csharp")).map((file) => ({ file, language: "csharp" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "c_sharp") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "member access",
    "field decl",
    "enum member",
    "tuple element",
    "initializer member",
    "parameter decl",
    "parameter use",
    "named argument",
    "attribute",
    "using",
    "other",
  ],
  thresholds: {
    "member access": 0.95,
    "field decl": 0.95,
    "parameter decl": 0.95,
    "parameter use": 0.99,
    other: 0.99,
  },
};

export default language;
