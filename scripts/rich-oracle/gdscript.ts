// GDScript, labelled by tree-sitter-gdscript's syntax tree (PrestonKnopp's grammar, built from the
// revision nvim-treesitter pins): each identifier's row is what the tree says it is (a parameter,
// a type, a member read, a call, …), and the colour it should have is the one Opal gives that kind
// in Python and JavaScript: types, calls and member reads the function colour (`class-name`,
// `function`, `property-access`), parameters the property colour. A capitalised name (`Vector2`,
// `Input`) is a class, as nvim-treesitter's query and Godot's style guide have it. Node paths
// (`$Path/To`, `%Unique`) have no identifiers in the tree. nvim-treesitter's highlight query over
// the same tree is scored too, for comparison with an editor.
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REV = "9686853b696db07118ad110e440d6de0ca6498b4";
const SHA256 = "361fba8e4e3aef69120c2d0f68b156814dc98decaf205dc660758b0f7e058ded";
const wasm = () =>
  sourceWasm("gdscript", "https://github.com/PrestonKnopp/tree-sitter-gdscript", REV, SHA256);

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier", "name"]);
const FUNCTIONS = new Set(["function_definition", "lambda", "constructor_definition"]);
const PARAMS = new Set(["typed_parameter", "default_parameter", "typed_default_parameter"]);
const VARIABLES = new Set([
  "variable_statement",
  "export_variable_statement",
  "onready_variable_statement",
]);

/** `Vector2`, `Input`: a capital, then a small letter somewhere (`MAX_SPEED` is a constant). */
const capitalised = (s: string) => /^[A-Z]/.test(s) && /[a-z]/.test(s);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const text = id.node.text;
  if (id.type === "name") {
    if (FUNCTIONS.has(p.type)) return ["function decl", F];
    if (p.type === "class_definition" || p.type === "class_name_statement") return ["type decl", F];
    if (p.type === "signal_statement") return ["signal decl", [null, "function"]];
    if (VARIABLES.has(p.type)) return ["variable decl", [null, "property"]];
    return ["other decl", [null, "property", "tag", "function"]];
  }
  if (p.type === "annotation") return ["annotation", [null, "function"]];
  if (p.type === "enumerator") return ["enum member", [null, "tag", "property"]];
  if (p.type === "parameters" || (PARAMS.has(p.type) && id.node.id === p.node.namedChild(0)?.id))
    return ["parameter decl", P];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "type") return ["type use", F];
    if (t !== "attribute" && t !== "subscript" && t !== "subscript_arguments") break;
  }
  if (p.type === "call" && id.node.id === p.node.namedChild(0)?.id) return ["call", F];
  if (p.type === "attribute_call" || p.type === "base_call") return ["call", F];
  if (p.type === "attribute_subscript") return ["member read", ["function", "property"]];
  if (p.type === "attribute" && id.node.id !== p.node.namedChild(0)?.id)
    return ["member read", ["function", "property"]];
  if (capitalised(text)) return ["class reference", F];
  // a variable, a constant, an enum member: no colour, or the property colour (Prism colours
  // `ALL_CAPS` names as constants)
  return ["other", [null, "property", "tag"]];
}

// ---- GDScript's scopes, for the parameters' uses: functions and lambdas (their parameters; a
// lambda sees the names around it), blocks (`body`), `for` and match arms. A local `var` is
// visible after its statement; a `for`'s variable and a pattern's `var x` in their own scope.

const SCOPES: ScopeRules = {
  names: IDS,
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type) || node.type === "set_body") return "function";
    if (node.type === "body" || node.type === "for_statement" || node.type === "pattern_section")
      return "block";
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (id.type === "name") {
      if (VARIABLES.has(p.type) || p.type === "const_statement") return { after: p.node };
      return undefined;
    }
    if (p.type === "for_statement" && id.field === "left") return true;
    if (p.type === "pattern_binding") return true;
    return undefined;
  },
  ignore(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (id.type === "name") return true;
    if (p.type === "attribute" && id.node.id !== p.node.namedChild(0)?.id) return true;
    return (
      p.type === "attribute_call" ||
      p.type === "attribute_subscript" ||
      p.type === "base_call" ||
      p.type === "annotation"
    );
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "GDScript",
  reference: `tree-sitter-gdscript @ ${REV.slice(0, 8)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("gdscript")).map((file) => ({ file, language: "gdscript" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "gdscript") };
  },
  rows: [
    "type decl",
    "type use",
    "class reference",
    "function decl",
    "call",
    "member read",
    "parameter decl",
    "parameter use",
    "signal decl",
    "variable decl",
    "other decl",
    "annotation",
    "enum member",
    "other",
  ],
  thresholds: {
    "type use": 0.98,
    "class reference": 0.98,
    "member read": 0.98,
    "parameter decl": 0.99,
    "parameter use": 0.97,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "variable decl": 0.99,
    "enum member": 0.99,
    annotation: 0.95,
    other: 0.99,
  },
};

export default language;
