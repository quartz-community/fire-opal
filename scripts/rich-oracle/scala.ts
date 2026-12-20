// Scala, labelled by tree-sitter-scala's syntax tree (a pinned release): each identifier's row is
// what the tree says it is, and the colour it should have the one Opal gives that kind in
// TypeScript: types, calls and member access the function colour (`class-name`, `function`,
// `property-access`), parameters, named arguments, lambda parameters, members (`val`/`var` in a
// class, object or trait body) and enum cases the property colour. Case patterns' bindings are
// `other`; their types (`case x: T`, `case Some(x)`) type uses. nvim-treesitter's highlight query
// over the same tree is scored too, for comparison with an editor.
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  releaseWasm,
  type Step,
} from "./lib";

const TAG = "v0.26.15";
const SHA256 = "25c4c27e5bf60ccfae0b4dc7a986b3f18de59ebfb809259583f9fb7ca348669d";
const wasm = () => releaseWasm("scala", TAG, SHA256);

const F = ["function"];
const P = ["property"];
const OTHER: [string, Array<string | null>] = ["other", [null, "property"]];
const IDS = new Set(["identifier", "type_identifier"]);
const TYPE_DECLS = new Set([
  "class_definition",
  "object_definition",
  "trait_definition",
  "enum_definition",
  "type_definition",
]);
const CALLS = new Set(["call_expression", "generic_function"]);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "import_declaration" || t === "package_clause" || t === "export_declaration")
      return ["import", [null, "function"]];
  }
  if (id.field === "name" && TYPE_DECLS.has(p.type)) return ["type decl", F];
  // `java.util.List`: a qualified type's qualifiers (packages, objects)
  if (p.type === "stable_type_identifier" && id.type !== "type_identifier")
    return ["type qualifier", [null, "function", "property"]];
  if (p.type === "covariant_type_parameter" || p.type === "contravariant_type_parameter")
    return ["type decl", F];
  if (id.type === "type_identifier" || (id.field === "name" && p.type === "type_parameters"))
    return p.type === "type_parameters" ? ["type decl", F] : ["type use", F];
  if (
    id.field === "name" &&
    (p.type === "function_definition" || p.type === "function_declaration")
  )
    return ["function decl", F];
  if ((p.type === "parameter" || p.type === "class_parameter") && id.field === "name")
    return ["parameter decl", P];
  if (
    (p.type === "lambda_expression" && id.field === "parameters") ||
    (p.type === "binding" && id.field === "name")
  )
    return ["lambda parameter", P];
  if (
    (p.type === "val_definition" ||
      p.type === "var_definition" ||
      p.type === "val_declaration" ||
      p.type === "var_declaration") &&
    (id.field === "pattern" || id.field === "name")
  )
    return g?.type === "template_body" ? ["member", P] : OTHER;
  if (p.type === "simple_enum_case" || p.type === "full_enum_case") return ["enum case", P];
  if (
    p.type === "assignment_expression" &&
    id.field === "left" &&
    path[k - 2]?.type === "arguments" &&
    path[k - 3] &&
    CALLS.has(path[k - 3]!.type)
  )
    return ["named argument", P];
  if (CALLS.has(p.type) && id.field === "function") return ["call", F];
  if (p.type === "field_expression" && id.field === "field") {
    // `a.f(x)`, `a.f[T]`: a call
    if (g && CALLS.has(g.type) && path[k - 1]!.field === "function") return ["call", F];
    return ["member access", ["property", "function"]];
  }
  if (p.type === "interpolated_string_expression") return ["call", F];
  // `case E.A =>`, `a.b.C`: a qualified name's later parts are member access too
  if (p.type === "stable_identifier" && id.node.previousSibling?.type === ".")
    return ["member access", ["property", "function"]];
  return OTHER;
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Scala",
  reference: `tree-sitter-scala ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("scala")).map((file) => ({ file, language: "scala" })),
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
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "scala") };
  },
  rows: [
    "type decl",
    "type use",
    "type qualifier",
    "function decl",
    "call",
    "member access",
    "member",
    "parameter decl",
    "lambda parameter",
    "named argument",
    "enum case",
    "import",
    "other",
  ],
  // Prism has no Scala types or calls beyond the basic types: the refiner finds them all (`enum
  // case` has too few to judge; imports are left alone)
  thresholds: {
    "type decl": 0.95,
    "type use": 0.95,
    "function decl": 0.95,
    call: 0.95,
    "member access": 0.95,
    member: 0.95,
    "parameter decl": 0.95,
    "lambda parameter": 0.95,
    "named argument": 0.95,
    other: 0.99,
  },
};

export default language;
