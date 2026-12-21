// Zig, labelled by tree-sitter-zig's syntax tree (a pinned release of tree-sitter-grammars'
// grammar): each identifier's row is what the tree says it is (a member read, a parameter, a
// capture, a container field, an initializer's key, a type, …), and the colour it should have is
// the one Opal gives that kind in JavaScript and Go: calls, types and member reads the function
// colour (`function`, `class-name`, `property-access`), parameters, captures (`|x|`, nvim's
// parameters), fields and keys the property colour. Zig has no shadowing (a name can't hide one
// in scope), so a parameter's uses are every name the scopes resolve to it. nvim-treesitter's
// highlight query over the same tree is scored too, for comparison with an editor.
import { corpus } from "../../test/parity/corpus";
import { labelTree, nvimHighlighter, type OracleLanguage, parser, pinned, type Step } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v1.1.2";
const SHA256 = "54b3b83dd9c62da5815f06132bc3fc914d9dcc780370b32416446a0b7969e8c6";
const wasm = () =>
  pinned(
    `https://github.com/tree-sitter-grammars/tree-sitter-zig/releases/download/${TAG}/tree-sitter-zig.wasm`,
    `tree-sitter/tree-sitter-zig-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
/** A member read: Opal's `property-access` (the function colour), or a field's. */
const M = ["function", "property"];

const IDS = new Set(["identifier"]);

/** Nodes a type is made of: `*T`, `?T`, `[]T`, `E!T`, `pkg.T`. */
const TYPE_PARTS = new Set([
  "pointer_type",
  "nullable_type",
  "array_type",
  "slice_type",
  "error_union_type",
  "field_expression",
]);
/** Nodes with a `type:` field that is a type. */
const TYPED = new Set([
  "parameter",
  "variable_declaration",
  "function_declaration",
  "function_signature",
  "container_field",
]);
const CONTAINERS = new Set([
  "struct_declaration",
  "enum_declaration",
  "union_declaration",
  "opaque_declaration",
  "error_set_declaration",
]);

/** Whether the name at the end of the path is (part of) a type: a `type:` field's, through `TYPE_PARTS`. */
function inType(path: Step[]): boolean {
  for (let i = path.length - 1; i > 0; i--) {
    const s = path[i]!;
    const p = path[i - 1]!;
    if (s.field === "type" && TYPED.has(p.type)) return true;
    if (p.type === "error_union_type" || p.type === "pointer_type" || p.type === "nullable_type")
      continue;
    if (!TYPE_PARTS.has(p.type)) return false;
  }
  return false;
}

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const me = path.at(-1)!;
  // (a name tree-sitter made up for a missing one)
  if (me.node.startIndex === me.node.endIndex) return undefined;
  const p = up(path)!;
  const g = up(path, 1);
  const t = p.type;
  if (t === "block_label" || t === "break_label") return ["label", [null]];
  if (t === "function_declaration" && me.field === "name") return ["function decl", F];
  if (t === "parameter" && me.field === "name") return ["parameter decl", P];
  if (t === "payload") return ["capture", P];
  if (t === "container_field" && me.field === "name")
    return g?.type === "enum_declaration" ? ["enum field", P] : ["field decl", P];
  if (inType(path)) {
    if (t === "field_expression" && me.field === "object")
      return ["package in a type", [null, ...F]];
    return ["type use", F];
  }
  if (t === "struct_initializer" && p.node.namedChild(0)?.id === me.node.id) return ["type use", F];
  if (t === "variable_declaration" && p.node.namedChild(0)?.id === me.node.id) {
    const value = p.node.namedChild(p.node.namedChildCount - 1);
    if (value && CONTAINERS.has(value.type)) return ["type decl", F];
    return ["variable decl", [null]];
  }
  if (t === "call_expression" && me.field === "function") return ["call", F];
  if (t === "field_expression" && me.field === "member") {
    if (g?.type === "call_expression" && p.field === "function") return ["call", F];
    // `.{ .x = 1 }`, `T{ .x = 1 }`: an initializer's key
    if (
      g?.type === "assignment_expression" &&
      p.field === "left" &&
      up(path, 2)?.type === "initializer_list"
    )
      return ["init key", P];
    // `.red`: an enum literal (a member of the type the context gives)
    if (!p.node.childForFieldName("object")) return ["enum literal", M];
    return ["member", M];
  }
  if (t === "error_type") return ["error name", M];
  if (t === "error_set_declaration") return ["error set", [null, "property"]];
  return ["other", [null]];
}

// ---- Zig's scopes, for the parameters' uses: a function's parameters are visible in its body
// (and in the containers and functions nested in it: a generic's `T`); a capture (`|x|`) in its
// statement's body; a function type's parameters (`fn (x: i32) void`) name nothing. Zig forbids
// shadowing, so no declaration hides a parameter.
const BLOCKS = new Set([
  "block",
  "for_statement",
  "while_statement",
  "if_statement",
  "if_expression",
  "for_expression",
  "while_expression",
  "switch_case",
  "catch_expression",
  "else_clause",
  "function_signature",
]);

const SCOPES: ScopeRules = {
  names: IDS,
  parameterRows: new Set(["parameter decl", "capture"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (node.type === "function_declaration") return "function";
    if (BLOCKS.has(node.type)) return "block";
    return undefined;
  },
  declares(path) {
    const p = up(path)!;
    if (p.type === "variable_declaration" && p.node.namedChild(0)?.id === path.at(-1)!.node.id)
      return true;
    return undefined;
  },
  ignore(path) {
    const p = up(path)!;
    return (
      (p.type === "field_expression" && path.at(-1)!.field === "member") ||
      p.type === "block_label" ||
      p.type === "break_label" ||
      p.type === "container_field" ||
      p.type === "error_type" ||
      p.type === "error_set_declaration"
    );
  },
};

let parse: ((code: string) => ReturnType<typeof labelTree>) | undefined;

const language: OracleLanguage = {
  name: "Zig",
  reference: `tree-sitter-zig ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("zig")).map((file) => ({ file, language: "zig" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "zig") };
  },
  rows: [
    "type decl",
    "type use",
    "package in a type",
    "function decl",
    "call",
    "member",
    "enum literal",
    "error name",
    "init key",
    "field decl",
    "enum field",
    "parameter decl",
    "capture",
    "parameter use",
    "variable decl",
    "error set",
    "label",
    "other",
  ],
  thresholds: {
    member: 0.99,
    "enum literal": 0.99,
    "error name": 0.99,
    "init key": 0.99,
    "field decl": 0.99,
    // (the misses: `@"1d"`, which Prism doesn't read as a name)
    "enum field": 0.95,
    "parameter decl": 0.99,
    capture: 0.99,
    // (the misses: code after a `@"name"`, which Prism reads as the start of a string)
    "parameter use": 0.98,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "variable decl": 0.99,
    "error set": 0.99,
    label: 0.99,
    other: 0.99,
  },
};

export default language;
