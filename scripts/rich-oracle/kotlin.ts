// Kotlin, labelled by tree-sitter-kotlin's syntax tree (fwcd's, a pinned release: the grammar
// nvim-treesitter's queries are written for): each identifier's row is what the tree says it is, and the colour
// it should have the one Opal gives that kind in TypeScript: types, calls and member access the
// function colour (`class-name`, `function`, `property-access`), parameters, named arguments,
// class properties and enum entries the property colour. No editor column: nvim-treesitter's
// query needs node types newer than fwcd's last release (`null_literal`).
import { corpus } from "../../test/parity/corpus";
import { labelTree, type Label, type OracleLanguage, parser, pinned, type Step } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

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

// ---- Kotlin's scopes, for the parameters' uses: functions, lambdas (`it` when they declare no
// parameters), accessors and constructors; each statement list, loop, `catch` and `when`. A class's
// constructor parameters are visible in its initializers (property initializers, `init`), not in
// its functions (a `class` scope): there a `val`/`var` parameter is the property. A local is
// visible after its declaration (`val a = a`). Properties aren't tracked: a parameter hides one.

const FUNCTIONS = new Set([
  "function_declaration",
  "anonymous_function",
  "lambda_literal",
  "getter",
  "setter",
  "secondary_constructor",
]);
// (a function type's `(x: Int) -> Int`: parameters of no code)
const BLOCKS = new Set([
  "statements",
  "for_statement",
  "catch_block",
  "when_expression",
  "function_type",
]);

const SCOPES: ScopeRules = {
  names: new Set(["simple_identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (BLOCKS.has(node.type)) return "block";
    if (node.type === "class_declaration" || node.type === "object_declaration") return "class";
    return undefined;
  },
  implicit: (scope) =>
    scope.type === "lambda_literal" &&
    !scope.namedChildren.some((c) => c?.type === "lambda_parameters")
      ? ["it"]
      : [],
  declares(path) {
    const p = up(path)!;
    // a setter's `set(v)`, a `catch (e: E)`: (not parameter declarations to the labeller)
    if (p.type === "parameter_with_optional_type" || p.type === "catch_block") return true;
    if (p.type !== "variable_declaration") return undefined;
    let decl = up(path, 1)!;
    if (decl.type === "multi_variable_declaration") decl = up(path, 2)!;
    if (decl.type === "property_declaration") {
      const body = decl.node.parent?.type;
      return body === "class_body" || body === "enum_class_body" ? undefined : { after: decl.node };
    }
    if (decl.type === "when_subject") return { after: decl.node };
    if (decl.type === "for_statement") return true;
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Kotlin",
  reference: `tree-sitter-kotlin ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("kotlin")).map((file) => ({ file, language: "kotlin" })),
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
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "callable reference",
    "member access",
    "class property",
    "parameter decl",
    "parameter use",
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
    "parameter use": 0.99,
    "named argument": 0.95,
    other: 0.99,
  },
};

export default language;
