// Go, labelled by tree-sitter-go's syntax tree (a pinned release): each name's row is what the
// tree says it is (a type, a parameter, a field, a selector, a composite literal's key, …), and the
// colour it should have is the one Opal gives that kind in JavaScript and TypeScript: types, calls
// and functions the function colour (`class-name`, `function`, `property-access`), parameters,
// fields and literal keys the property colour, selectors either. nvim-treesitter's highlight query
// over the same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v0.25.0";
const SHA256 = "9504573f352b20be7f2f1911754d710622aedc15afff16d5ed8fb5645681aee7";

const F = ["function"];
const P = ["property"];

/** The names tree-sitter-go has. */
const NAMES = new Set([
  "identifier",
  "type_identifier",
  "field_identifier",
  "package_identifier",
  "label_name",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** The composite literal a `literal_value` belongs to (through elided element literals). */
function literalType(value: Node): Node | null {
  const p = value.parent;
  if (p?.type === "composite_literal") return p.childForFieldName("type");
  return null; // an element's literal with its type left out
}

/** The name's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] {
  const t = node.type;
  const p = node.parent!;
  const g = p.parent;
  // imports and the package clause: left alone
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "import_declaration" || n.type === "package_clause")
      return ["import", [null, "function"]];
    if (n.type === "source_file" || n.type === "block") break;
  }
  if (t === "label_name") return ["label", [null]];
  if (t === "package_identifier") {
    if (p.type === "qualified_type") return ["package in a type", [null, "function"]];
    return ["other", [null, "property"]];
  }
  if (t === "type_identifier") {
    if (
      (p.type === "type_spec" || p.type === "type_alias") &&
      same(p.childForFieldName("name"), node)
    )
      return ["type decl", F];
    return ["type use", F];
  }
  if (t === "field_identifier") {
    if (p.type === "field_declaration") return ["field decl", P];
    if (
      (p.type === "method_declaration" || p.type === "method_elem") &&
      same(p.childForFieldName("name"), node)
    )
      return ["function decl", F];
    if (p.type === "selector_expression" && same(p.childForFieldName("field"), node)) {
      if (g?.type === "call_expression" && same(g.childForFieldName("function"), p))
        return ["call", F];
      return ["selector", ["function", "property"]];
    }
    return ["other", [null, "property"]];
  }
  // identifier
  if (p.type === "type_parameter_declaration") return ["type parameter", F];
  if (p.type === "parameter_declaration" || p.type === "variadic_parameter_declaration")
    return ["parameter decl", P];
  if (p.type === "function_declaration" && same(p.childForFieldName("name"), node))
    return ["function decl", F];
  if (p.type === "call_expression" && same(p.childForFieldName("function"), node))
    return ["call", F];
  // a composite literal's key: a field, or a map's key / an array's index
  if (
    p.type === "literal_element" &&
    g?.type === "keyed_element" &&
    same(g.childForFieldName("key"), p)
  ) {
    const type = literalType(g.parent!);
    if (
      type &&
      type.type !== "type_identifier" &&
      type.type !== "qualified_type" &&
      type.type !== "generic_type"
    )
      return ["map key or index", [null, "property"]];
    return ["literal key", P];
  }
  return ["other", [null, "property"]];
}

// ---- Go's scopes, for the parameters' uses: a function's parameters and its body's top level
// are one block (so `x, err := …` there assigns the parameter `x`: `:=` declares only the names
// its block doesn't have yet); `if`, `for`, `switch`, `select` and each case are blocks of their
// own (and a function type's or an interface method's parameters, which name nothing). A name declared with `:=`, `var` or
// `const` is visible after its declaration (`x := x`).

const FUNCTIONS = new Set(["function_declaration", "method_declaration", "func_literal"]);
const BLOCKS = new Set([
  "if_statement",
  "for_statement",
  "expression_switch_statement",
  "type_switch_statement",
  "select_statement",
  "expression_case",
  "type_case",
  "default_case",
  "communication_case",
]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (node.type === "block") return FUNCTIONS.has(node.parent?.type ?? "") ? undefined : "block";
    if (BLOCKS.has(node.type)) return "block";
    // `f func(x int)`, an interface's `M(x int)`: parameters of no code, names of nothing
    if (node.type === "parameter_list" && !FUNCTIONS.has(node.parent?.type ?? "")) return "block";
    return undefined;
  },
  declares(path) {
    const p = up(path)!;
    // `a, b := …`, `for k, v := range …`, `case v := <-ch:`: names its block doesn't have yet
    if (p.type === "expression_list" && p.field === "left") {
      const stmt = up(path, 1)!.node;
      if (
        stmt.type === "short_var_declaration" ||
        ((stmt.type === "range_clause" || stmt.type === "receive_statement") &&
          stmt.children.some((c) => c?.type === ":="))
      )
        return { after: stmt, reuse: "scope" };
    }
    // `switch v := x.(type)`: after `x`
    if (p.type === "expression_list" && p.field === "alias")
      return { after: up(path, 1)!.node.childForFieldName("value") ?? undefined };
    if ((p.type === "var_spec" || p.type === "const_spec") && path.at(-1)!.field === "name")
      return { after: p.node };
    if (p.type === "function_declaration" && path.at(-1)!.field === "name") return true;
    if (p.type === "type_parameter_declaration") return true;
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Go",
  reference: `tree-sitter-go ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("go")).map((file) => ({ file, language: "go" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("go", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        if (NAMES.has(n.type) && n.parent) {
          const [row, expect] = kind(n);
          out.push({ from: n.startIndex, to: n.endIndex, row, expect });
        }
        if (cursor.gotoFirstChild()) continue;
        while (!cursor.gotoNextSibling()) {
          if (!cursor.gotoParent()) {
            done = true;
            break;
          }
        }
      }
      cursor.delete();
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    const wasm = await releaseWasm("go", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "go") };
  },
  rows: [
    "type decl",
    "type use",
    "package in a type",
    "type parameter",
    "function decl",
    "call",
    "selector",
    "field decl",
    "parameter decl",
    "parameter use",
    "literal key",
    "map key or index",
    "label",
    "import",
    "other",
  ],
  thresholds: {
    "type decl": 0.95,
    "type use": 0.95,
    "type parameter": 0.95,
    selector: 0.95,
    "field decl": 0.95,
    "parameter decl": 0.95,
    "parameter use": 0.99,
    "literal key": 0.95,
    other: 0.99,
  },
};

export default language;
