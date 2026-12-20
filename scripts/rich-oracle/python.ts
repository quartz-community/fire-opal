// Python, labelled by tree-sitter-python's syntax tree (a pinned release): each identifier's row
// is what the tree says it is (a parameter, a type in an annotation, a base class, a call, an
// attribute, a class field, …), and the colour it should have is the one Opal gives that kind in
// JavaScript and TypeScript: types, calls and functions the function colour (`class-name`,
// `function`, `property-access`), parameters, keyword arguments and fields the property colour,
// attributes either. nvim-treesitter's highlight query over the same tree is scored too, for
// comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";

const TAG = "v0.25.0";
const SHA256 = "16108b50df4ee9a30168794252ab55e7c93bfc5765d7fa0aa3e335752c515f47";

const F = ["function"];
const P = ["property"];

/** Nodes a type, base or exception doesn't reach past (looking up from an identifier). */
const STOP = new Set([
  "argument_list",
  "keyword_argument",
  "block",
  "module",
  "expression_statement",
  "lambda",
  "parameters",
  "default_parameter",
  "typed_default_parameter",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** The identifier's row, and the colours it may have; undefined to leave it out. */
function kind(node: Node): [string, Array<string | null>] {
  const p = node.parent!;
  const g = p.parent;
  // imports: left alone by the rich tokens
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "import_statement" || n.type === "import_from_statement")
      return ["import", [null, "function"]];
    if (n.type === "block" || n.type === "module") break;
  }
  // f-strings: left alone by the rich tokens
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "interpolation") return ["in f-string", [null]];
    if (n.type === "block" || n.type === "module") break;
  }
  // `case Point(x=0)`: the class
  if (p.type === "dotted_name" && g?.type === "class_pattern") return ["class pattern", F];
  if (p.type === "keyword_argument" && same(p.childForFieldName("name"), node))
    return ["keyword argument", P];
  const params = (n: Node | null) => n?.type === "parameters" || n?.type === "lambda_parameters";
  if (
    params(p) ||
    ((p.type === "default_parameter" || p.type === "typed_default_parameter") &&
      same(p.childForFieldName("name"), node)) ||
    (p.type === "typed_parameter" && !same(p.childForFieldName("type"), node)) ||
    ((p.type === "list_splat_pattern" || p.type === "dictionary_splat_pattern") &&
      (params(g) || g?.type === "typed_parameter"))
  )
    return ["parameter decl", P];
  if (p.type === "function_definition" && same(p.childForFieldName("name"), node))
    return ["function decl", F];
  if (p.type === "class_definition" && same(p.childForFieldName("name"), node))
    return ["type decl", F];
  if (p.type === "call" && same(p.childForFieldName("function"), node)) return ["call", F];
  if (
    p.type === "attribute" &&
    same(p.childForFieldName("attribute"), node) &&
    g?.type === "call" &&
    same(g.childForFieldName("function"), p)
  )
    return ["call", F];
  // a type (annotation, return type), a base class, an exception
  for (let n: Node = node, up = p; up; n = up, up = up.parent!) {
    if (up.type === "type") return ["type use", F];
    if (up.type === "class_definition") {
      if (same(up.childForFieldName("superclasses"), n)) return ["base class", F];
      break;
    }
    if (up.type === "argument_list" && up.parent?.type === "class_definition")
      return ["base class", F];
    if (up.type === "except_clause") {
      if (same(up.childForFieldName("value"), n)) return ["exception", F];
      break;
    }
    if (up.type === "as_pattern_target" || up.type === "as_pattern_alias") break;
    if (up.type === "as_pattern" && same(up.childForFieldName("alias"), n)) break;
    if (STOP.has(up.type)) break;
  }
  if (p.type === "attribute" && same(p.childForFieldName("attribute"), node))
    return ["attribute", ["property", "function"]];
  // a class field: `x = …`, `x: T = …` directly in a class body
  if (
    p.type === "assignment" &&
    same(p.childForFieldName("left"), node) &&
    g?.type === "expression_statement" &&
    g.parent?.type === "block" &&
    g.parent.parent?.type === "class_definition"
  )
    return ["class field", P];
  // any other name (a variable, a parameter's use): no colour, or the property colour
  return ["other", [null, "property"]];
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Python",
  reference: `tree-sitter-python ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("python")).map((file) => ({ file, language: "python" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("python", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      // every identifier (iteratively: deep trees overflow a recursion)
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        if (n.type === "identifier" && n.parent) {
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
    const wasm = await releaseWasm("python", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "python") };
  },
  rows: [
    "type decl",
    "type use",
    "base class",
    "exception",
    "function decl",
    "call",
    "attribute",
    "class field",
    "parameter decl",
    "keyword argument",
    "import",
    "in f-string",
    "class pattern",
    "other",
  ],
  thresholds: {
    "type use": 0.95,
    "base class": 0.95,
    exception: 0.95,
    call: 0.95,
    attribute: 0.95,
    "class field": 0.9,
    "parameter decl": 0.95,
    "keyword argument": 0.95,
    // names that aren't any of these keep Obsidian's colour (none): precision
    other: 0.99,
  },
};

export default language;
