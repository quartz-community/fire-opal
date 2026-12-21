// Rust, labelled by tree-sitter-rust's syntax tree (a pinned release): each name's row is what the
// tree says it is (a parameter, a field, a field access, a type, …), and the colour it should have
// is the one Opal gives that kind in JavaScript and TypeScript: types, calls and functions the
// function colour (`class-name`, `function`, `property-access`), parameters and fields the
// property colour, field accesses either, a path's last name not called (`String::from`) the
// function colour. Names in macro invocations are token trees to
// tree-sitter (no roles): any colour counts. nvim-treesitter's highlight query over the same tree
// is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v0.24.2";
const SHA256 = "24c89bd9252255e4aebbcbd7d2d308bd92c86dd95a130fdc80efa49577b8d738";

const F = ["function"];
const P = ["property"];

/** The names tree-sitter-rust has. */
const NAMES = new Set([
  "identifier",
  "type_identifier",
  "field_identifier",
  "shorthand_field_identifier",
]);

/** Nodes a pattern doesn't reach past (looking up from a binding to its parameter). */
const PATTERNS = new Set([
  "tuple_pattern",
  "slice_pattern",
  "ref_pattern",
  "mut_pattern",
  "reference_pattern",
  "tuple_struct_pattern",
  "struct_pattern",
  "field_pattern",
  "or_pattern",
  "captured_pattern",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** Whether a name is a binding in a function's or a closure's parameter pattern. */
function parameter(node: Node): boolean {
  let n: Node = node;
  for (let up = node.parent; up; n = up, up = up.parent) {
    if (up.type === "closure_parameters") return true;
    if (up.type === "parameter") return same(up.childForFieldName("pattern"), n);
    if (!PATTERNS.has(up.type)) return false;
    // `Point { x: a }`: `x` is the field, `a` the binding; `Wrapper(a)`: `Wrapper` is the type
    if (up.type === "field_pattern" && same(up.childForFieldName("name"), n)) return false;
    if (
      (up.type === "tuple_struct_pattern" || up.type === "struct_pattern") &&
      same(up.childForFieldName("type"), n)
    )
      return false;
  }
  return false;
}

/** The name's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] {
  const t = node.type;
  const p = node.parent!;
  const g = p.parent;
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "token_tree") return ["in a macro", [null, "property", "function"]];
    if (n.type === "use_declaration") return ["use", [null, "function"]];
    if (n.type === "attribute_item" || n.type === "inner_attribute_item")
      return ["attribute", [null, "string", "function"]];
    if (n.type === "block" || n.type === "source_file") break;
  }
  if (t === "type_identifier") {
    const decl = ["struct_item", "enum_item", "union_item", "type_item", "trait_item"];
    if (decl.includes(p.type) && same(p.childForFieldName("name"), node)) return ["type decl", F];
    return ["type use", F];
  }
  if (t === "shorthand_field_identifier") return ["shorthand field", [null, "property"]];
  if (t === "field_identifier") {
    if (p.type === "field_declaration") return ["field decl", P];
    if (p.type === "field_initializer") return ["literal field", P];
    if (p.type === "field_pattern") return ["pattern field", P];
    if (p.type === "field_expression") {
      if (g?.type === "call_expression" && same(g.childForFieldName("function"), p))
        return ["call", F];
      return ["field access", ["function", "property"]];
    }
    return ["other", [null, "property"]];
  }
  // identifier
  if (parameter(node)) return ["parameter decl", P];
  if (
    (p.type === "function_item" || p.type === "function_signature_item") &&
    same(p.childForFieldName("name"), node)
  )
    return ["function decl", F];
  if (p.type === "call_expression" && same(p.childForFieldName("function"), node))
    return ["call", F];
  if (
    p.type === "scoped_identifier" &&
    same(p.childForFieldName("name"), node) &&
    g?.type === "call_expression" &&
    same(g.childForFieldName("function"), p)
  )
    return ["call", F];
  if (p.type === "macro_invocation") return ["macro", ["property", "function"]];
  if (p.type === "scoped_identifier" && same(p.childForFieldName("name"), node)) {
    // `crate::m!(…)`: a macro
    if (g?.type === "macro_invocation" && same(g.childForFieldName("macro"), p))
      return ["macro", ["property", "function"]];
    // `Type::method`, `str::parse`, `mem::drop` in an expression, not called: a function (or a
    // lower-case constant) by reference, as JavaScript's `obj.attr` (not a path's module, a
    // pattern's constant, a visibility's module)
    if (
      /^[\p{Ll}_]/u.test(node.text) &&
      g &&
      !(
        (g.type === "scoped_identifier" || g.type === "scoped_type_identifier") &&
        same(g.childForFieldName("path"), p)
      ) &&
      !g.type.endsWith("_pattern") &&
      g.type !== "visibility_modifier" &&
      g.type !== "generic_function"
    )
      return ["path member", F];
  }
  if (p.type === "shorthand_field_initializer") return ["shorthand field", [null, "property"]];
  return ["other", [null, "property"]];
}

// ---- Rust's scopes, for the parameters' uses: a `fn` sees none of the names around it (a gate:
// an inner `fn` captures nothing), a closure sees them all; blocks, `match` arms, `if let`,
// `while let` and `for` are scopes. `let x = x` declares after the statement, `if let Some(x) = x`
// after its condition, `for x in x` after the value; a pattern's lowercase names bind (not `None`,
// `E::V`, a struct pattern's field). Names in a macro's arguments are looked up too (`println!("{}",
// x)`): "parameter use in a macro".

const BLOCKS = new Set([
  "block",
  "match_arm",
  "if_expression",
  "while_expression",
  "for_expression",
  // `fn(x: i32)`: parameters of no code
  "function_type",
]);
/** Nodes a pattern is made of (looking up from a name to what the pattern belongs to). */
const PATTERN_PARTS = new Set([...PATTERNS, "match_pattern"]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier", "shorthand_field_identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use", "in a macro": "parameter use in a macro" },
  scope(node) {
    if (node.type === "function_item" || node.type === "function_signature_item") return "gate";
    if (node.type === "closure_expression") return "function";
    if (BLOCKS.has(node.type)) return "block";
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    if (!/^[\p{Ll}_]/u.test(id.node.text)) return undefined;
    let a = path.length - 1;
    while (a > 0 && PATTERN_PARTS.has(path[a - 1]!.type)) {
      const f = path[a]!.field;
      // a struct pattern's type, a field's name (`Point { x: a }`: `a` binds), a guard
      if (f === "type" || f === "condition") return undefined;
      if (
        path[a - 1]!.type === "field_pattern" &&
        f === "name" &&
        id.type !== "shorthand_field_identifier"
      )
        return undefined;
      a--;
    }
    const owner = path[a - 1];
    if (!owner || path[a]!.field !== "pattern") return undefined;
    if (owner.type === "let_declaration" || owner.type === "let_condition")
      return { after: owner.node };
    if (owner.type === "for_expression")
      return { after: owner.node.childForFieldName("value") ?? owner.node };
    if (owner.type === "match_arm" || owner.type === "parameter") return true;
    return undefined;
  },
  ignore(path) {
    const p = up(path)!.type;
    return p === "label" || p === "scoped_identifier" || p === "scoped_type_identifier";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Rust",
  reference: `tree-sitter-rust ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("rust")).map((file) => ({ file, language: "rust" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("rust", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        // (`_` is a placeholder, no name: `Vec<_>`, `let _ = …`)
        if (
          NAMES.has(n.type) &&
          n.parent &&
          !(n.endIndex - n.startIndex === 1 && code[n.startIndex] === "_")
        ) {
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
    const wasm = await releaseWasm("rust", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "rust") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "macro",
    "field access",
    "path member",
    "field decl",
    "literal field",
    "pattern field",
    "shorthand field",
    "parameter decl",
    "parameter use",
    "parameter use in a macro",
    "in a macro",
    "attribute",
    "use",
    "other",
  ],
  thresholds: {
    "type use": 0.95,
    "field access": 0.95,
    "path member": 0.95,
    "field decl": 0.95,
    "literal field": 0.95,
    "pattern field": 0.95,
    "parameter decl": 0.95,
    "parameter use": 0.99,
    "parameter use in a macro": 0.99,
    other: 0.99,
  },
};

export default language;
