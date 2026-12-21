// Nim, labelled by tree-sitter-nim's syntax tree (alaviss's grammar, built from source at the
// revision nvim-treesitter pins): each identifier's row is what the tree says it is (a type, a
// field, a parameter, a call, a member, …), and the colour it should have is the one Opal gives
// that kind in JavaScript and Python: types, calls and members the function colour (`class-name`,
// `function`, `property-access`), parameters, keyword arguments and fields the property colour.
// nvim-treesitter's highlight query over the same tree is scored too, for comparison with an
// editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, sourceWasm } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REPO = "https://github.com/alaviss/tree-sitter-nim";
const REV = "ac72ba30d16edf0be021588a9301ede4accd6cf4";
const SHA256 = "8d82af4d13efa2973348b6bb3f7997843a39669e533ec979457a0606857955f2";
const wasm = () => sourceWasm("nim", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

const ROUTINES = new Set([
  "proc_declaration",
  "func_declaration",
  "method_declaration",
  "iterator_declaration",
  "converter_declaration",
  "template_declaration",
  "macro_declaration",
]);
const LAMBDAS = new Set([
  "proc_expression",
  "func_expression",
  "iterator_expression",
  "converter_expression",
  "do_block",
]);

/** Nodes a type doesn't reach past (looking up from an identifier). */
const STOP = new Set([
  "statement_list",
  "source_file",
  "parameter_declaration",
  "field_declaration",
  "variable_declaration",
]);

/** The node a name stands for: itself, or the `name*` / `` `name` `` around it. */
function outerName(node: Node): Node {
  let n = node;
  while (n.parent && (n.parent.type === "exported_symbol" || n.parent.type === "accent_quoted"))
    n = n.parent;
  return n;
}

/** The identifier's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] {
  for (let n: Node | null = node.parent; n; n = n.parent) {
    const t = n.type;
    if (
      t === "import_statement" ||
      t === "import_from_statement" ||
      t === "include_statement" ||
      t === "export_statement"
    )
      return ["import", [null, "function"]];
    if (t === "pragma_list") return ["pragma", [null]];
    if (t === "statement_list" || t === "source_file") break;
  }
  if (node.parent?.type === "accent_quoted") return ["quoted", [null, "function", "property"]];
  const n = outerName(node);
  const p = n.parent!;
  const g = p.parent;
  if (p.type === "symbol_declaration" && same(p.childForFieldName("name"), n)) {
    const list = g?.type === "symbol_declaration_list" ? g.parent : g;
    switch (list?.type) {
      case "parameter_declaration":
        if (list.parent?.type === "generic_parameter_list") return ["generic parameter", F];
        return ["parameter decl", P];
      case "field_declaration":
      case "variant_discriminator_declaration":
        return ["field decl", P];
      case "enum_field_declaration":
        return ["enum value", [null]];
      default:
        return ["variable decl", [null]];
    }
  }
  if (p.type === "type_symbol_declaration") return ["type decl", F];
  if (ROUTINES.has(p.type) && same(p.childForFieldName("name"), n)) return ["function decl", F];
  // a type: in a type expression, after `is`, an exception's type
  for (let c: Node = n, up = p; up; c = up, up = up.parent!) {
    if (up.type === "type_expression") return ["type", F];
    if (up.type === "infix_expression" && same(up.childForFieldName("right"), c)) {
      const op = up.childForFieldName("operator")?.text;
      if (op === "is" || op === "isnot") return ["type", F];
      if (op === "as") break;
    }
    if (up.type === "except_branch") {
      if (same(up.childForFieldName("values"), c)) return ["exception", F];
      break;
    }
    if (up.type === "expression_list" && up.parent?.type === "except_branch") continue;
    if (STOP.has(up.type)) break;
  }
  // a call: `f(x)`, `f x`, `a.f(x)`, `a.f x`, `f[T](x)`, `x.f[T]()`
  const callee = (c: Node) => {
    const call = c.parent;
    return (
      (call?.type === "call" || call?.type === "dot_generic_call") &&
      same(call.childForFieldName("function"), c)
    );
  };
  if (callee(n)) return ["call", F];
  if (p.type === "bracket_expression" && same(p.childForFieldName("left"), n) && callee(p))
    return ["call", F];
  if (p.type === "dot_expression" && same(p.childForFieldName("right"), n)) {
    if (callee(p)) return ["call", F];
    if (g?.type === "bracket_expression" && same(g.childForFieldName("left"), p) && callee(g))
      return ["call", F];
    return ["member", ["property", "function"]];
  }
  if (p.type === "equal_expression" && same(p.childForFieldName("left"), n)) {
    if (g?.type === "argument_list") return ["keyword argument", P];
  }
  if (p.type === "colon_expression" && same(p.childForFieldName("left"), n)) {
    if (g?.type === "argument_list" && g.parent?.type === "call")
      return ["constructor field", [null, "property"]];
    if (g?.type === "tuple_construction") return ["tuple field", [null, "property"]];
  }
  if (p.type === "block" || p.type === "break_statement") return ["label", [null]];
  return ["other", [null]];
}

// ---- Nim's scopes, for the parameter uses: a routine's or lambda's parameters are visible in its
// body (and the routines nested there: closures); every statement list is a scope; `var`, `let`
// and `const` declare from their declaration's end (`let x = x`: the right is the parameter), a
// loop's variables and `except … as e` in their branch.

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (ROUTINES.has(node.type) || LAMBDAS.has(node.type)) return "function";
    switch (node.type) {
      case "statement_list":
      case "for":
      case "except_branch":
      // (a proc type's parameters name nothing in the code around it)
      case "proc_type":
      case "iterator_type":
        return "block";
    }
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!.node;
    const n = outerName(id);
    const p = n.parent!;
    if (p.type === "symbol_declaration" && same(p.childForFieldName("name"), n)) {
      for (let k: Node | null = p.parent; k; k = k.parent) {
        if (k.type === "variable_declaration") return { after: k };
        // a loop's variables: from its iterable's end (`for x in x.items`)
        if (k.type === "for") {
          const right = k.childForFieldName("right");
          return right ? { after: right } : true;
        }
        if (k.type === "symbol_declaration_list" || k.type === "tuple_deconstruct_declaration")
          continue;
        // (a field's, an enum value's, a generic parameter's name: no variable)
        if (k.type !== "symbol_declaration_list") break;
      }
      return undefined;
    }
    // `except E as e`
    if (
      p.type === "infix_expression" &&
      p.childForFieldName("operator")?.text === "as" &&
      same(p.childForFieldName("right"), n) &&
      up(path, 1)?.type === "expression_list"
    )
      return true;
    // a routine's name
    if (ROUTINES.has(p.type) && same(p.childForFieldName("name"), n)) return true;
    return undefined;
  },
  ignore(path) {
    const id = path.at(-1)!.node;
    const n = outerName(id);
    const p = n.parent!;
    if (p.type === "dot_expression" && same(p.childForFieldName("right"), n)) return true;
    if (
      (p.type === "colon_expression" || p.type === "equal_expression") &&
      same(p.childForFieldName("left"), n) &&
      (p.parent?.type === "argument_list" || p.parent?.type === "tuple_construction")
    )
      return true;
    return p.type === "type_symbol_declaration" || p.type === "symbol_declaration";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Nim",
  reference: `tree-sitter-nim ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("nim")).map((file) => ({ file, language: "nim" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      // every identifier outside an ERROR (iteratively: deep trees overflow a recursion)
      let errors = 0;
      for (;;) {
        const n = cursor.currentNode;
        if (n.type === "ERROR") errors++;
        if (n.type === "identifier" && n.parent && errors === 0) {
          const [row, expect] = kind(n);
          out.push({ from: n.startIndex, to: n.endIndex, row, expect });
        }
        if (cursor.gotoFirstChild()) continue;
        let done = false;
        for (;;) {
          if (cursor.currentNode.type === "ERROR") errors--;
          if (cursor.gotoNextSibling()) break;
          if (!cursor.gotoParent()) {
            done = true;
            break;
          }
        }
        if (done) break;
      }
      cursor.delete();
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "nim") };
  },
  rows: [
    "type decl",
    "type",
    "generic parameter",
    "exception",
    "function decl",
    "call",
    "member",
    "field decl",
    "parameter decl",
    "keyword argument",
    "parameter use",
    "constructor field",
    "tuple field",
    "variable decl",
    "enum value",
    "label",
    "pragma",
    "import",
    "quoted",
    "other",
  ],
  thresholds: {
    "type decl": 0.99,
    type: 0.98,
    // (the misses: generic parameters in a `function` token Prism ends early, `[T: A[B]]`)
    "generic parameter": 0.8,
    exception: 0.93,
    "function decl": 0.98,
    // (the misses: command calls in a bracket or after an operator, `f(T x)`, `a or b c`)
    call: 0.95,
    member: 0.99,
    "field decl": 0.99,
    "parameter decl": 0.99,
    "keyword argument": 0.95,
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "constructor field": 0.99,
    "tuple field": 0.99,
    "variable decl": 0.99,
    "enum value": 0.99,
    label: 0.99,
    pragma: 0.99,
    import: 0.99,
    quoted: 0.99,
    other: 0.99,
  },
};

export default language;
