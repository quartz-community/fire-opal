// PHP, labelled by tree-sitter-php's syntax tree (a pinned release; the grammar with markup): each
// name's row is what the tree says it is (a class before `::`, a named argument, a type, a call,
// …), and the colour it should have is the one Opal gives that kind in JavaScript and Python:
// types and calls the function colour, named arguments the property colour. Prism colours most
// PHP names already; the rich tokens only reach classes before `::`, named arguments and traits.
// nvim-treesitter's highlight query over the same tree is scored too, for comparison with an
// editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";

const TAG = "v0.25.2";
const SHA256 = "481279390e8643a5072d86662c393961102ee97f69feaedf34082a3a88f223ec";

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** Expressions with a class before `::`. */
const SCOPED = new Set([
  "scoped_call_expression",
  "scoped_property_access_expression",
  "class_constant_access_expression",
]);

/** Where a type's name is (a `named_type`, `extends`, `implements`, `new`, `instanceof`, …). */
const TYPES = new Set([
  "named_type",
  "base_clause",
  "class_interface_clause",
  "object_creation_expression",
  "catch_clause",
  "type_list",
]);

/** The name's row, and the colours it may have; undefined to leave it out. */
function kind(node: Node): [string, Array<string | null>] | undefined {
  const p = node.parent!;
  // a variable (`$x`): Prism's, exact
  if (p.type === "variable_name") return undefined;
  // a name in a qualified name: the qualified name's role
  let at: Node = node;
  while (at.parent && (at.parent.type === "namespace_name" || at.parent.type === "qualified_name"))
    at = at.parent;
  const up = at.parent!;
  if (
    up.type === "namespace_definition" ||
    up.type === "namespace_use_clause" ||
    up.type === "namespace_use_declaration"
  )
    return ["namespace", [null, "function"]];
  // a trait a class uses (`use A, \B\C;` in its body)
  if (up.type === "use_declaration") return ["trait use", F];
  if (SCOPED.has(up.type)) {
    const scope = up.childForFieldName("scope") ?? up.namedChild(0);
    if (same(scope, at)) return ["class before ::", F];
    if (up.type === "class_constant_access_expression") return ["class constant", ["tag"]];
    return ["static member", F];
  }
  if (p.type === "argument" && same(p.childForFieldName("name"), node))
    return ["named argument", P];
  if (TYPES.has(up.type)) return ["type use", F];
  if (
    (up.type === "function_definition" || up.type === "method_declaration") &&
    same(up.childForFieldName("name"), at)
  )
    return ["function decl", F];
  if (
    (up.type === "class_declaration" ||
      up.type === "interface_declaration" ||
      up.type === "trait_declaration" ||
      up.type === "enum_declaration") &&
    same(up.childForFieldName("name"), at)
  )
    return ["type decl", F];
  if (
    (up.type === "function_call_expression" && same(up.childForFieldName("function"), at)) ||
    (up.type === "member_call_expression" && same(up.childForFieldName("name"), at))
  )
    return ["call", F];
  if (up.type === "member_access_expression" && same(up.childForFieldName("name"), at))
    return ["property read", ["property", "function"]];
  // any other name (a constant, a label, a ternary's bare name): no colour, or Prism's
  return ["other", [null, "tag", "property", "function", "keyword"]];
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "PHP",
  reference: `tree-sitter-php ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("php")).map((file) => ({ file, language: "php" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("php", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      // every name (iteratively: deep trees overflow a recursion)
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        // (a name tree-sitter made up to recover from an error is empty)
        if (n.type === "name" && n.parent && n.endIndex > n.startIndex) {
          const k = kind(n);
          if (k) out.push({ from: n.startIndex, to: n.endIndex, row: k[0], expect: k[1] });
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
    const wasm = await releaseWasm("php", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "php") };
  },
  rows: [
    "type decl",
    "type use",
    "trait use",
    "function decl",
    "call",
    "property read",
    "class before ::",
    "static member",
    "class constant",
    "named argument",
    "namespace",
    "other",
  ],
  thresholds: {
    "type use": 0.95,
    "trait use": 0.95,
    "class before ::": 0.95,
    "named argument": 0.95,
    // names that aren't any of these keep Obsidian's colour (none): precision
    other: 0.99,
  },
};

export default language;
