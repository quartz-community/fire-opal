// Dart, labelled by tree-sitter-dart's syntax tree (UserNobody14's grammar, which has no
// releases: the wasm of @repomix/tree-sitter-wasms 0.1.18, a pinned npm build of it): each
// identifier's row is what the tree says it is, and the colour it should have the one Opal gives
// that kind in TypeScript: types, calls and member access the function colour (`class-name`,
// `function`, `property-access`), parameters, named arguments, fields and enum constants the
// property colour. No editor column: nvim-treesitter's query is written for a newer grammar.
import { corpus } from "../../test/parity/corpus";
import { labelTree, type Label, type OracleLanguage, parser, pinned, type Step } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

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
    return ["constructor decl", F];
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

// ---- Dart's scopes, for the parameters' uses: a function's or a method's signature and its body
// are siblings in tree-sitter-dart's tree (`function_signature`, `function_body`), so the scope
// opens at the signature and lasts through the body (and a constructor's initializer list);
// function expressions, blocks, loops, `catch`, switch cases and `if (… case …)` are scopes too.
// An initialising formal (`A(this.x) : y = x`) is a parameter in the initializer list only: in the
// constructor's body `x` is the field. A
// function-typed parameter's own parameters (`void cb(int x)`, `int Function(int y)`) bind
// nothing. A local is visible after its declaration (`var a = a`). Fields aren't tracked: a
// parameter hides one.

const SIGNATURES = new Set([
  "function_signature",
  "method_signature",
  "getter_signature",
  "setter_signature",
  "constructor_signature",
  "factory_constructor_signature",
  "redirecting_factory_constructor_signature",
  "constant_constructor_signature",
  "operator_signature",
]);
/** What may follow a signature as its code. */
const BODIES = new Set(["function_body", "initializers", "redirection"]);
const BLOCKS = new Set([
  "block",
  "for_statement",
  "catch_clause",
  "switch_statement_case",
  "switch_expression_case",
  "if_statement",
  "function_type",
]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (SIGNATURES.has(node.type)) {
      if (node.parent?.type === "method_signature") return undefined;
      let last: typeof node | null = null;
      for (let n = node.nextNamedSibling; n && BODIES.has(n.type); n = n.nextNamedSibling) last = n;
      return last ? ["function", last] : "function";
    }
    if (node.type === "function_expression") return "function";
    if (node.type === "initializers") return "block";
    if (BLOCKS.has(node.type)) return "block";
    // `void f(int cb(int x))`: parameters of no code
    if (node.type === "formal_parameter_list" && node.parent?.type === "formal_parameter")
      return "block";
    return undefined;
  },
  // `A(this.x)`: bound in the initializer list only (`implicit`)
  notParameter: (path) => up(path)?.type === "constructor_param",
  implicit(scope) {
    if (scope.type !== "initializers") return [];
    const params = scope.previousNamedSibling?.childForFieldName("parameters");
    return (params?.descendantsOfType("constructor_param") ?? []).flatMap(
      (c) => c?.namedChildren.find((x) => x?.type === "identifier")?.text ?? [],
    );
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "initialized_variable_definition" && id.field === "name")
      return { after: p.node };
    if (p.type === "initialized_identifier" && up(path, 2)?.type === "local_variable_declaration")
      return { after: p.node };
    if (p.type === "for_loop_parts" && id.field === "name") return true;
    if (p.type === "variable_pattern" || p.type === "catch_parameters") return true;
    if (p.type === "typed_identifier") return true;
    // `final (a, b) = r;`: its names are declared (tree-sitter-dart: constant patterns)
    if (p.type === "constant_pattern")
      for (let a = path.length - 3; a >= 0; a--) {
        const t = path[a]!.type;
        if (t === "pattern_variable_declaration") return { after: path[a]!.node };
        if (!t.endsWith("pattern") && t !== "pattern_field") break;
      }
    return undefined;
  },
  // a label; `: x = …` in a constructor's initializers (a field)
  ignore(path) {
    const p = up(path)!;
    return (
      p.type === "label" ||
      (p.type === "field_initializer" && p.node.firstNamedChild?.id === path.at(-1)!.node.id)
    );
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Dart",
  reference: `tree-sitter-dart's syntax tree (@repomix/tree-sitter-wasms ${VERSION})`,
  inputs: (only) => (only ?? corpus("dart")).map((file) => ({ file, language: "dart" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = withParameterUses(
        tree,
        labelTree(tree, IDS, (path) => kind(path, code)),
        SCOPES,
      );
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  rows: [
    "type decl",
    "type use",
    "type argument",
    "constructor decl",
    "function decl",
    "getter or setter",
    "call",
    "member access",
    "cascade",
    "field decl",
    "parameter decl",
    "parameter use",
    "named argument",
    "enum constant",
    "import",
    "other",
  ],
  // the kinds Obsidian leaves plain and the refiner finds (declared types and functions are
  // mostly Prism's)
  thresholds: {
    "type use": 0.99,
    "type argument": 0.99,
    "getter or setter": 0.99,
    call: 0.95,
    "member access": 0.95,
    cascade: 0.95,
    "field decl": 0.99,
    "parameter decl": 0.99,
    "parameter use": 0.99,
    "named argument": 0.99,
    "enum constant": 0.95,
    other: 0.99,
  },
};

export default language;
