// Dart, labelled by tree-sitter-dart's syntax tree (UserNobody14's grammar, which has no
// releases: the wasm of @repomix/tree-sitter-wasms 0.1.18, a pinned npm build of it): each
// identifier's row is what the tree says it is, and the colour it should have the one Opal gives
// that kind in TypeScript: types, calls and member access the function colour (`class-name`,
// `function`, `property-access`), parameters, named arguments, fields and enum constants the
// property colour. No editor column: nvim-treesitter's query is written for a newer grammar.
import { corpus } from "../../test/parity/corpus";
import { labelTree, type Label, type OracleLanguage, parser, pinned, type Step } from "./lib";

const VERSION = "0.1.18";
const SHA256 = "2346f891b73e741b35d33be6cc450ec6b471cf42e80515182f8fa89dc479fd69";
const wasm = () =>
  pinned(
    `https://unpkg.com/@repomix/tree-sitter-wasms@${VERSION}/out/tree-sitter-dart.wasm`,
    `tree-sitter/tree-sitter-dart-repomix-${VERSION}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
const OTHER: [string, Array<string | null>] = ["other", [null, "property"]];
const IDS = new Set(["identifier", "type_identifier"]);
const SELECTORS = new Set(["unconditional_assignable_selector", "conditional_assignable_selector"]);

/** A `selector` node whose argument part calls what comes before it. */
const calls = (n: import("web-tree-sitter").Node | null) =>
  n?.type === "selector" && n.firstNamedChild?.type === "argument_part";

function kind(path: Step[], code: string): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--)
    if (
      path[a]!.type === "import_or_export" ||
      path[a]!.type === "library_name" ||
      path[a]!.type === "part_of_directive" ||
      path[a]!.type === "part_directive"
    )
      return ["import", [null, "function"]];
  if (id.type === "type_identifier") {
    if (p.type === "type_parameter") return ["type decl", F];
    // `List<int>`: inside Prism's `generics` token, out of the rich tokens' reach
    for (let a = k - 1; a >= 0 && a > k - 6; a--)
      if (path[a]!.type === "type_arguments") return ["type argument", F];
    return ["type use", F];
  }
  if (
    id.field === "name" &&
    (p.type === "class_definition" ||
      p.type === "enum_declaration" ||
      p.type === "mixin_declaration" ||
      p.type === "extension_declaration" ||
      p.type === "type_alias")
  )
    return ["type decl", F];
  if (p.type === "constructor_signature" || p.type === "factory_constructor_signature")
    return ["constructor", F];
  if (p.type === "function_signature") return ["function decl", F];
  if (p.type === "getter_signature" || p.type === "setter_signature")
    return ["getter or setter", ["function", "property"]];
  if (p.type === "formal_parameter" || p.type === "constructor_param") return ["parameter decl", P];
  if (p.type === "label" && g?.type === "named_argument") return ["named argument", P];
  if (p.type === "enum_constant") return ["enum constant", P];
  if (p.type === "initialized_identifier" || p.type === "static_final_declaration") {
    // a field: in a class body's declaration
    const list = p.type === "initialized_identifier" ? path[k - 3] : g;
    if (
      list?.type === "declaration" &&
      path[k - (p.type === "initialized_identifier" ? 4 : 3)]?.type === "class_body"
    )
      return ["field decl", P];
    return OTHER;
  }
  if (p.type === "cascade_selector") return ["cascade", ["property", "function"]];
  if (SELECTORS.has(p.type)) {
    // `.x` in `a.x`, `a?.x`: a call when the next selector has arguments
    return calls(g!.node.nextNamedSibling)
      ? ["call", F]
      : ["member access", ["property", "function"]];
  }
  if (calls(id.node.nextNamedSibling)) return ["call", F];
  // `case E.a:`, `@a.b`: a qualified name, member access too
  if (code[id.node.startIndex - 1] === "." && code[id.node.startIndex - 2] !== ".")
    return ["member access", ["property", "function"]];
  return OTHER;
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Dart",
  reference: `tree-sitter-dart's syntax tree (@repomix/tree-sitter-wasms ${VERSION})`,
  inputs: (only) => (only ?? corpus("dart")).map((file) => ({ file, language: "dart" })),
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
    "type argument",
    "constructor",
    "function decl",
    "getter or setter",
    "call",
    "member access",
    "cascade",
    "field decl",
    "parameter decl",
    "named argument",
    "enum constant",
    "import",
    "other",
  ],
  // the kinds Obsidian leaves plain and the refiner finds (type arguments are inside Prism's
  // `generics` tokens, out of reach; declared types and functions are mostly Prism's)
  thresholds: {
    "type use": 0.95,
    "getter or setter": 0.95,
    call: 0.95,
    "member access": 0.95,
    cascade: 0.95,
    "field decl": 0.95,
    "parameter decl": 0.95,
    "named argument": 0.95,
    "enum constant": 0.95,
    other: 0.99,
  },
};

export default language;
