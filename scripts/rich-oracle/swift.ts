// Swift, labelled by tree-sitter-swift's syntax tree (alex-pinkus's, a pinned release): each
// identifier's row is what the tree says it is, and the colour it should have the one Opal gives
// that kind in TypeScript: types, calls and member access the function colour (`class-name`,
// `function`, `property-access`), parameters (both their argument label and their name),
// argument labels in calls, closure parameters, type members (`let`/`var` in a type's body) and
// enum cases the property colour. No editor column: nvim-treesitter's query needs node types newer
// than the grammar's last release (`nil_literal`).
import { corpus } from "../../test/parity/corpus";
import { labelTree, type Label, type OracleLanguage, parser, pinned, type Step } from "./lib";

const TAG = "0.7.3";
const SHA256 = "0258a7ef17303a8079ffe0748b3583d59656b5c3e8653fca7b6451b3e6689eb2";
const wasm = () =>
  pinned(
    `https://github.com/alex-pinkus/tree-sitter-swift/releases/download/${TAG}/tree-sitter-swift.wasm`,
    `tree-sitter/tree-sitter-swift-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
const IDS = new Set(["simple_identifier", "type_identifier"]);
const OTHER: [string, Array<string | null>] = ["other", [null, "property"]];
const BODIES = new Set(["class_body", "protocol_body", "enum_class_body"]);

/** The node's first named child is this one. */
const first = (step: Step, child: Step) => step.node.firstNamedChild?.id === child.node.id;

function kind(path: Step[], code: string): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--)
    if (path[a]!.type === "import_declaration") return ["import", [null, "function"]];
  if (id.type === "type_identifier")
    return p.type === "user_type" ? ["type use", F] : ["type decl", F];
  if (p.type === "function_declaration" || p.type === "protocol_function_declaration")
    return ["function decl", F];
  if (p.type === "parameter" && (id.field === "name" || id.field === "external_name"))
    return ["parameter decl", P];
  if (p.type === "lambda_parameter") return ["closure parameter", P];
  if (p.type === "value_argument_label") return ["argument label", P];
  if (p.type === "enum_entry") return ["enum case", P];
  if (
    p.type === "pattern" &&
    id.field === "bound_identifier" &&
    g?.type === "property_declaration"
  ) {
    const body = path[k - 3]?.type;
    if (body && BODIES.has(body)) return ["type member", P];
    return ["other", [null, "property"]];
  }
  // (tree-sitter-swift's subscripts `a[i]` are calls too: theirs are `other`)
  const subscript = code[id.node.endIndex] === "[";
  if (p.type === "call_expression" && first(p, id)) return subscript ? OTHER : ["call", F];
  if (p.type === "navigation_suffix") {
    const nav = path[k - 2]!;
    const call = path[k - 3];
    if (call?.type === "call_expression" && first(call, nav) && !subscript) return ["call", F];
    return ["member access", ["property", "function"]];
  }
  // `.red`, `case .some(x)`: an implicit member (Opal: member access, or plain in a pattern)
  if (code[id.node.startIndex - 1] === ".")
    return ["implicit member", [null, "property", "function"]];
  return ["other", [null, "property"]];
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Swift",
  reference: `tree-sitter-swift ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("swift")).map((file) => ({ file, language: "swift" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = labelTree(tree, IDS, (path) => kind(path, code));
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "member access",
    "implicit member",
    "type member",
    "parameter decl",
    "closure parameter",
    "argument label",
    "enum case",
    "import",
    "other",
  ],
  // the kinds Obsidian leaves plain and the refiner finds (types, calls and implicit members are
  // mostly Prism's: their few plain ones are lowercase types, `>` operator functions, patterns)
  thresholds: {
    call: 0.95,
    "member access": 0.95,
    "type member": 0.95,
    "parameter decl": 0.95,
    "closure parameter": 0.95,
    "argument label": 0.95,
    "enum case": 0.95,
    other: 0.99,
  },
};

export default language;
