// Odin, labelled by tree-sitter-odin's syntax tree (tree-sitter-grammars' grammar, built from
// source at the revision nvim-treesitter pins): each identifier's row is what the tree says it is
// (a type, a member read, a parameter, a struct's field, a literal's key, a named argument, …), and
// the colour it should have is the one Opal gives that kind in JavaScript, Go and Python: types,
// calls and member reads the function colour (`class-name`, `function`, `property-access`),
// parameters, named arguments, fields and keys the property colour. The grammar's tree has few
// fields: a name's role comes from its parent and its place among the parent's children.
// nvim-treesitter's highlight query over the same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REPO = "https://github.com/tree-sitter-grammars/tree-sitter-odin";
const REV = "d2ca8efb4487e156a60d5bd6db2598b872629403";
const SHA256 = "e910223a5c246e7a79f018fa6b693794bb50d7d935bf83f5ed3b0fded48e3c50";
const wasm = () => sourceWasm("odin", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];
/** A member read: Opal's `property-access` (the function colour), or a field's. */
const M = ["function", "property"];

const IDS = new Set(["identifier"]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;
const first = (n: Node) => n.namedChild(0);
/** A declaration's name: its first identifier (after its attributes, `@(private)`). */
const declName = (n: Node) => n.namedChildren.find((c) => c?.type === "identifier") ?? null;

/** Declarations of a type: `Name :: struct {…}`, `enum`, `union`, `bit_field`. */
const TYPE_DECLS = new Set([
  "struct_declaration",
  "enum_declaration",
  "union_declaration",
  "bit_field_declaration",
]);
/** `Name :: distinct T`, `[2]f32`, `bit_set[E]`, `^T`: a type's declaration too (nvim's). */
const TYPE_VALUES = new Set(["distinct_type", "array_type", "bit_set_type", "pointer_type"]);

/** Whether a token child of this text comes before the child at `index`. */
function tokenBefore(node: Node, index: number, text: string): boolean {
  for (let k = 0; k < index; k++) if (node.child(k)?.type === text) return true;
  return false;
}
function childIndex(node: Node, child: Node): number {
  for (let k = 0; k < node.childCount; k++) if (same(node.child(k), child)) return k;
  return -1;
}

/** Whether a node is inside a `type` (or a polymorphic `$T`'s) before reaching `stop`. */
function inType(path: Step[]): boolean {
  for (let i = path.length - 2; i >= 0; i--) {
    const t = path[i]!.type;
    if (t === "type" || t === "field_type") return true;
    if (
      t === "block" ||
      t === "struct" ||
      t === "call_expression" ||
      t === "parameter" ||
      t === "field" ||
      t === "procedure" ||
      t === "source_file"
    )
      return false;
  }
  return false;
}

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const me = path.at(-1)!;
  const node = me.node;
  // (a name tree-sitter made up for a missing one)
  if (node.startIndex === node.endIndex) return undefined;
  const p = up(path)!;
  const pn = p.node;
  const t = p.type;
  const isFirst = same(first(pn), node);
  const isName = same(declName(pn), node);
  if (t === "package_declaration") return ["package", [null]];
  if (t === "import_declaration") return ["import", [null, "function"]];
  if (t === "label_statement" || t === "break_statement" || t === "continue_statement")
    return ["label", [null]];
  if (t === "attribute" || t === "attributes") return ["attribute", [null, "function"]];
  if (t === "field_type") {
    // `pkg.T`: a package, its type
    return isFirst && pn.namedChildCount > 1
      ? ["package in a type", [null, ...F]]
      : ["type use", F];
  }
  if (t === "type") return ["type use", F];
  if (TYPE_DECLS.has(t) && isName) return ["type decl", F];
  if (t === "polymorphic_parameters") return ["type parameter", F];
  if (t === "enum_declaration") return ["enum field", P];
  if (t === "procedure_declaration" || t === "overloaded_procedure_declaration")
    return isName ? ["function decl", F] : ["other", [null]];
  if (t === "const_declaration" && isName) {
    const value = pn.namedChild(pn.namedChildCount - 1);
    if (value && (TYPE_VALUES.has(value.type) || value.type === "type")) return ["type decl", F];
    return ["constant decl", [null]];
  }
  if (t === "parameter" || t === "default_parameter" || t === "named_type") {
    // `proc(int, string)`: a parameter of no name is its type
    if (t === "parameter" && !pn.children.some((c) => c?.type === ":" || c?.type === ":="))
      return ["type use", F];
    return ["parameter decl", P];
  }
  if (t === "bit_set" || t === "bit_set_type") return ["type use", F];
  // `[N]T`: the length (a constant)
  if (t === "array_type") return ["array length", [null]];
  // `x.(T)`: a type assertion
  if (t === "parenthesized_expression" && up(path, 1)?.type === "member_expression")
    return ["type use", F];
  // `switch v in u { case T: }`: a type switch's types
  if (
    t === "switch_case" &&
    me.field === "condition" &&
    pn.parent?.childForFieldName("condition")?.type === "in_expression"
  )
    return ["type use", F];
  if (t === "field" || t === "struct_type") return ["field decl", P];
  if (t === "struct" && isFirst) return ["type use", F];
  if (t === "struct_field") {
    const k = childIndex(pn, node);
    if (k === 0 && pn.childCount > 2 && pn.child(1)?.type === "=") return ["literal key", P];
    return ["other", [null]];
  }
  if (t === "call_expression") {
    if (me.field === "function") return ["call", F];
    if (me.field === "argument") {
      const k = childIndex(pn, node);
      // `new(T)`, `make(T, n)`: a type
      const fn = pn.childForFieldName("function");
      if (
        (fn?.text === "new" || fn?.text === "make") &&
        same(pn.childForFieldName("argument"), node)
      )
        return ["type use", F];
      if (pn.child(k + 1)?.type === "=") return ["named argument", P];
    }
    return ["other", [null]];
  }
  if (t === "member_expression") {
    // `x.y`, `.Red` (an implicit selector); the call in `x.f()` is a call_expression
    if (isFirst && pn.namedChildCount > 1) return ["other", [null]];
    if (pn.namedChildCount === 1)
      return pn.child(0)?.type === "." ? ["enum literal", M] : ["other", [null]];
    return ["member", M];
  }
  if (t === "assignment_statement" || t === "var_declaration" || t === "variable_declaration") {
    const k = childIndex(pn, node);
    const declaration = t !== "assignment_statement" || pn.children.some((c) => c?.type === ":=");
    if (
      declaration &&
      !tokenBefore(pn, k, "=") &&
      !tokenBefore(pn, k, ":=") &&
      !tokenBefore(pn, k, ":")
    )
      return ["variable decl", [null]];
    return ["other", [null]];
  }
  if (inType(path)) return ["type use", F];
  return ["other", [null]];
}

// ---- Odin's scopes, for the parameters' uses: a procedure's parameters (and named results) are
// visible in its body; blocks, `if`, `for`, `switch` and each case are scopes; a declaration
// (`x := …`, `x: T = …`, `x :: …`) hides a parameter after its statement (`x := x`: the `x` on
// the right is the parameter), a loop's names (`for v, i in xs`) in the loop.
const BLOCKS = new Set([
  "block",
  "if_statement",
  "when_statement",
  "for_statement",
  "switch_statement",
  "switch_case",
]);

const SCOPES: ScopeRules = {
  names: IDS,
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (node.type === "procedure") return "function";
    if (BLOCKS.has(node.type)) return "block";
    return undefined;
  },
  declares(path) {
    const p = up(path)!;
    const node = path.at(-1)!.node;
    const pn = p.node;
    const k = childIndex(pn, node);
    if (p.type === "assignment_statement") {
      if (pn.children.some((c) => c?.type === ":=") && !tokenBefore(pn, k, ":="))
        return { after: pn };
      return undefined;
    }
    if (p.type === "var_declaration" || p.type === "variable_declaration") {
      if (!tokenBefore(pn, k, ":") && !tokenBefore(pn, k, ":=") && !tokenBefore(pn, k, "="))
        return { after: pn };
      return undefined;
    }
    if (p.type === "const_declaration" && k === 0) return true;
    if (TYPE_DECLS.has(p.type) && k === 0) return true;
    if (p.type === "procedure_declaration" && k === 0) return true;
    // `for v, i in xs`: the names before `in`
    // (after the loop's range: `for x in x.xs`)
    if (p.type === "for_statement" && !tokenBefore(pn, k, "in")) {
      const at = pn.children.findIndex((c) => c?.type === "in");
      const range = at >= 0 ? pn.child(at + 1) : null;
      return range ? { after: range } : undefined;
    }
    // `switch v in u`
    if (p.type === "in_expression" && k === 0 && up(path, 1)?.type === "switch_statement")
      return true;
    return undefined;
  },
  ignore(path) {
    const p = up(path)!;
    const pn = p.node;
    const node = path.at(-1)!.node;
    // (`x.y`, `.Red`: the name after `.`)
    if (p.type === "member_expression") return pn.child(0)?.id !== node.id;
    if (p.type === "struct_field")
      return childIndex(pn, node) === 0 && pn.child(1)?.type === "=" && pn.childCount > 2;
    if (p.type === "call_expression") return pn.child(childIndex(pn, node) + 1)?.type === "=";
    return (
      p.type === "field" ||
      p.type === "enum_declaration" ||
      p.type === "label_statement" ||
      p.type === "break_statement" ||
      p.type === "continue_statement" ||
      p.type === "attribute" ||
      p.type === "field_type"
    );
  },
};

let parse: ((code: string) => ReturnType<typeof labelTree>) | undefined;

const language: OracleLanguage = {
  name: "Odin",
  reference: `tree-sitter-odin ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("odin")).map((file) => ({ file, language: "odin" })),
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
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "odin") };
  },
  rows: [
    "type decl",
    "type use",
    "package in a type",
    "type parameter",
    "function decl",
    "call",
    "member",
    "enum literal",
    "field decl",
    "enum field",
    "literal key",
    "named argument",
    "parameter decl",
    "parameter use",
    "variable decl",
    "constant decl",
    "array length",
    "attribute",
    "label",
    "import",
    "package",
    "other",
  ],
  thresholds: {
    "type decl": 0.98,
    // (the misses: comments' words the grammar reads as code, `^$Q/Stack($T)`)
    "type use": 0.97,
    "type parameter": 0.95,
    "function decl": 0.95,
    member: 0.99,
    "enum literal": 0.99,
    "field decl": 0.99,
    "enum field": 0.99,
    "literal key": 0.98,
    "named argument": 0.99,
    // (the misses: a `proc` type's results, which the grammar reads as parameters)
    "parameter decl": 0.98,
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "variable decl": 0.99,
    "constant decl": 0.99,
    "array length": 0.95,
    attribute: 0.99,
    label: 0.95,
    package: 0.99,
    other: 0.99,
  },
};

export default language;
