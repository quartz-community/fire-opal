// Go, labelled by tree-sitter-go's syntax tree (a pinned release): each name's row is what the
// tree says it is (a type, a parameter, a field, a selector, a composite literal's key, …), and the
// colour it should have is the one Opal gives that kind in JavaScript and TypeScript: types, calls
// and functions the function colour (`class-name`, `function`, `property-access`), parameters,
// fields and literal keys the property colour, selectors either. nvim-treesitter's highlight query
// over the same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";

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
    "literal key": 0.95,
    other: 0.99,
  },
};

export default language;
