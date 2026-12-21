// Objective-C, labelled by tree-sitter-objc's syntax tree (a pinned release; it extends
// tree-sitter-c) with C's labeller (scripts/rich-oracle/c.ts) and rows for what Objective-C adds:
// classes' and protocols' names (`@interface Foo : Bar <P>`: types), a method's selector parts
// (`- (void)run:(int)n with:(id)x`: function) and parameters, a message's selector parts (`[a
// run:1 with:x]`: function), `@property` names (property). A category's name, `@synthesize`'s
// names, a message's receiver and property attributes (`nonatomic`) may stay plain. nvim-treesitter's
// objc query labels every identifier a member in web-tree-sitter, which ignores its
// `#has-ancestor?` predicates: no editor column.
import type { Node } from "web-tree-sitter";
import { C_THRESHOLDS, treeOracle } from "./c";
import { pinned, type Step } from "./lib";

const F = ["function"];
const P = ["property"];
const CLASSES = new Set([
  "class_interface",
  "class_implementation",
  "category_interface",
  "category_implementation",
  "protocol_declaration",
  "class_declaration",
  "protocol_forward_declaration",
]);
const METHODS = new Set(["method_declaration", "method_definition"]);

function kind(path: Step[]): [string, Array<string | null>] | null | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  if (id.type !== "identifier" && id.type !== "type_identifier") return undefined;
  const p = path[k - 1];
  if (p === undefined) return undefined;
  if (CLASSES.has(p.type)) {
    if (id.field === "category") return ["category", [null, ...F]];
    return [id.field === "superclass" ? "type use" : "class decl", F];
  }
  if (p.type === "protocol_reference_list" || p.type === "parameterized_arguments")
    return ["type use", F];
  if (METHODS.has(p.type)) return ["method decl", F];
  if (p.type === "method_parameter") return ["parameter decl", P];
  if (p.type === "message_expression") {
    if (id.field === "method") return ["selector", F];
    if (id.field === "receiver") return ["receiver", [null, "property"]];
  }
  if (p.type === "keyword_argument" || p.type === "keyword_declarator")
    return id.field === "keyword" ? ["selector", F] : undefined;
  if (p.type === "property_attribute") return ["property attribute", [null]];
  if (p.type === "property_implementation") return ["synthesize", [null, ...P]];
  // `@property T *name;`: up through its declarators
  let a = k - 1;
  while (a > 0 && /declarator$/.test(path[a]!.type) && path[a]!.type !== "struct_declarator") a--;
  if (path[a]?.type === "struct_declarator" && path[a - 1]?.type === "struct_declaration") {
    if (path[a - 2]?.type === "property_declaration") return ["property decl", P];
    if (path[a - 2]?.type === "instance_variable") return ["ivar decl", P];
  }
  // `for (T *x in xs)`
  if (forIn(path)) return ["variable decl", [null]];
  // `@catch (NSException *e)`
  if (path.some((s) => s.type === "catch_clause") && inCatchType(path))
    return ["parameter decl", P];
  return undefined;
}

/** The name a `for (T *x in xs)` declares (tree-sitter-objc: the loop's child before `in`). */
function forIn(path: Step[]): boolean {
  let a = path.length - 1;
  while (a > 0 && /declarator$/.test(path[a - 1]!.type)) a--;
  const n = path[a]!.node;
  return path[a - 1]?.type === "for_statement" && n.nextSibling?.type === "in";
}

/** A name declared in a `@catch (T *e)`'s type_name. */
function inCatchType(path: Step[]): boolean {
  for (let a = path.length - 2; a > 0; a--) {
    const t = path[a]!.type;
    if (t === "type_name")
      return path[a - 1]!.type === "catch_clause" && path.at(-1)!.field === "declarator";
    if (!/declarator$/.test(t)) return false;
  }
  return false;
}

const SCOPED = new Set(["method_definition", "block_literal"]);

export default treeOracle({
  name: "Objective-C",
  language: "objectivec",
  wasm: () =>
    pinned(
      "https://github.com/tree-sitter-grammars/tree-sitter-objc/releases/download/v3.0.2/tree-sitter-objc.wasm",
      "tree-sitter/tree-sitter-objc-v3.0.2.wasm",
      "155bf61fc94941fa9d07c86cd46895f14dfb2549fb7f646faeb83765af05c970",
    ),
  reference: "tree-sitter-objc v3.0.2's syntax tree",
  // (Objective-C++, `.mm`: tree-sitter-objc can't parse its C++)
  skip: (file) => file.endsWith(".mm"),
  // (15% of the files have a parse error; tree-sitter-objc's recovery takes methods for
  // expressions, `- (void)f` a subtraction)
  clean: true,
  kind,
  // (a block's parameters are its body's)
  scope: (node: Node) =>
    SCOPED.has(node.type)
      ? "function"
      : node.type === "method_declaration" // (a declaration's parameters name nothing)
        ? "block"
        : node.type === "parameter_list" && node.parent?.type === "block_literal"
          ? null
          : undefined,
  thresholds: {
    ...C_THRESHOLDS,
    "class decl": 0.99,
    "method decl": 0.99,
    selector: 0.99,
    receiver: 0.995,
    "property decl": 0.95,
    "ivar decl": 0.95,
  },
  rows: [
    "class decl",
    "category",
    "method decl",
    "selector",
    "receiver",
    "property decl",
    "ivar decl",
    "property attribute",
    "synthesize",
  ],
});
