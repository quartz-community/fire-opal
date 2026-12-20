// Kotlin, labelled by tree-sitter-kotlin's syntax tree (fwcd's, a pinned release: the grammar
// nvim-treesitter's queries are written for): each identifier's row is what the tree says it is, and the colour
// it should have the one Opal gives that kind in TypeScript: types, calls and member access the
// function colour (`class-name`, `function`, `property-access`), parameters, named arguments,
// class properties and enum entries the property colour. No editor column: nvim-treesitter's
// query needs node types newer than fwcd's last release (`null_literal`).
import { corpus } from "../../test/parity/corpus";
import { labelTree, type Label, type OracleLanguage, parser, pinned, type Step } from "./lib";

const TAG = "0.3.8";
const SHA256 = "c624e7443b371c28adc5d81674e73067564c12555ebe3ed96a6c8db814b7602d";
const wasm = () =>
  pinned(
    `https://github.com/fwcd/tree-sitter-kotlin/releases/download/${TAG}/tree-sitter-kotlin.wasm`,
    `tree-sitter/tree-sitter-kotlin-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
const IDS = new Set(["simple_identifier", "type_identifier"]);

/** The node's first named child (after `val`/`var`) is this one. */
const first = (step: Step, child: Step) => {
  let c = step.node.firstNamedChild;
  while (
    c &&
    (c.type === "binding_pattern_kind" ||
      c.type === "modifiers" ||
      c.type === "parameter_modifiers")
  )
    c = c.nextNamedSibling;
  return c?.id === child.node.id;
};

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "import_header" || t === "package_header") return ["import", [null]];
  }
  if (id.type === "type_identifier") {
    if (p.type === "user_type" || p.type === "callable_reference") return ["type use", F];
    return ["type decl", F];
  }
  if (p.type === "function_declaration") return ["function decl", F];
  if ((p.type === "parameter" || p.type === "class_parameter") && first(p, id))
    return ["parameter decl", P];
  if (p.type === "variable_declaration") {
    if (
      g?.type === "lambda_parameters" ||
      (g?.type === "multi_variable_declaration" && path[k - 3]?.type === "lambda_parameters")
    )
      return ["parameter decl", P];
    if (g?.type === "property_declaration") {
      const body = path[k - 3]?.type;
      if (body === "class_body" || body === "enum_class_body") return ["class property", P];
    }
    return ["other", [null, "property"]];
  }
  if (p.type === "value_argument" && first(p, id) && id.node.nextSibling?.type === "=")
    return ["named argument", P];
  if (p.type === "enum_entry") return ["enum entry", P];
  // a call: `f(`, `o.f(`, `f {`
  if (p.type === "call_expression" && first(p, id)) return ["call", F];
  if (p.type === "navigation_suffix") {
    const nav = path[k - 2]!;
    const call = path[k - 3];
    if (call?.type === "call_expression" && first(call, nav)) return ["call", F];
    return ["member access", ["property", "function"]];
  }
  if (p.type === "callable_reference") return ["callable reference", F];
  // `it`, `field`, labels: none of the above
  if (id.node.text === "it" || id.node.text === "field") return undefined;
  return ["other", [null, "property"]];
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Kotlin",
  reference: `tree-sitter-kotlin ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("kotlin")).map((file) => ({ file, language: "kotlin" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = labelTree(tree, IDS, kind);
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
    "callable reference",
    "member access",
    "class property",
    "parameter decl",
    "named argument",
    "enum entry",
    "import",
    "other",
  ],
  thresholds: {
    "type use": 0.95,
    "member access": 0.95,
    "class property": 0.95,
    "parameter decl": 0.95,
    "named argument": 0.95,
    other: 0.99,
  },
};

export default language;
