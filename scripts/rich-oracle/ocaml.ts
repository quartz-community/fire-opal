// OCaml, labelled by tree-sitter-ocaml's syntax tree (a pinned release): each name's row is what
// the tree says it is (a module, a constructor, a type, a function's definition, a call, a field,
// a parameter, …), and the colour it should have is the one Opal gives that kind in JavaScript and
// Rust: modules, constructors, types, functions and calls the function colour (`class-name`,
// `function`), parameters and fields the property colour, field reads either. nvim-treesitter's
// highlight query over the same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import {
  type Label,
  labelTree,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  releaseWasm,
  type Step,
} from "./lib";
import { type Declaration, type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v0.26.0";
const SHA256 = "bfa3eef92b9d3cc1117aa486d46ecb06c98a3a28c1747660aaa5851df5e4530c";

const F = ["function"];
const P = ["property"];

/** The names tree-sitter-ocaml has. */
const NAMES = new Set([
  "value_name",
  "value_pattern",
  "type_constructor",
  "field_name",
  "constructor_name",
  "module_name",
  "module_type_name",
  "method_name",
  "class_name",
  "class_type_name",
  "label_name",
  "instance_variable_name",
]);

/** Nodes a pattern is made of (looking up from a name to what the pattern belongs to). */
const PATTERNS = new Set([
  "parenthesized_pattern",
  "tuple_pattern",
  "typed_pattern",
  "constructor_pattern",
  "tag_pattern",
  "alias_pattern",
  "or_pattern",
  "cons_pattern",
  "list_pattern",
  "array_pattern",
  "record_pattern",
  "field_pattern",
  "lazy_pattern",
  "polymorphic_variant_pattern",
  "local_open_pattern",
  "exception_pattern",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** What a pattern's name belongs to: the node whose pattern it is (a parameter, a match case, …). */
function patternOwner(node: Node): { owner: Node; field: string | null } | undefined {
  let n: Node = node;
  for (let p = node.parent; p; n = p, p = p.parent) {
    if (!PATTERNS.has(p.type)) {
      const i = p.children.findIndex((c) => same(c, n));
      return { owner: p, field: i >= 0 ? p.fieldNameForChild(i) : null };
    }
    // `{ x = a }`: `x` is the field; `(a : t)`: `t` is a type; `M.(…)`: the module
    if (p.type === "typed_pattern" && !same(p.childForFieldName("pattern"), n)) return undefined;
  }
  return undefined;
}

/** Whether a function's body is a function (`let f = fun x -> …`). */
const isFun = (n: Node | null) => n?.type === "fun_expression" || n?.type === "function_expression";

/** The name's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] {
  const t = node.type;
  const p = node.parent!;
  const g = p.parent;
  for (let n: Node | null = p; n; n = n.parent) {
    if (
      n.type === "attribute" ||
      n.type === "item_attribute" ||
      n.type === "floating_attribute" ||
      n.type === "extension" ||
      n.type === "item_extension"
    )
      return ["attribute", [null, "property", "function"]];
    if (n.type === "compilation_unit") break;
  }
  if (t === "module_name" || t === "module_type_name") return ["module", F];
  if (t === "constructor_name") return ["constructor", F];
  if (t === "class_name" || t === "class_type_name") return ["class", F];
  if (t === "type_constructor") {
    if (p.type === "type_binding" && same(p.childForFieldName("name"), node))
      return ["type decl", F];
    return ["type use", F];
  }
  if (t === "method_name") {
    if (p.type === "method_invocation") return ["method call", F];
    return ["method decl", F];
  }
  if (t === "field_name") {
    if (p.type === "field_declaration") return ["field decl", P];
    if (p.type === "field_path") {
      if (g?.type === "field_get_expression") return ["field read", ["function", "property"]];
      if (g?.type === "field_expression")
        return g.childForFieldName("body") ? ["record field", P] : ["punned field", [null, P[0]!]];
      if (g?.type === "field_pattern")
        return g.childForFieldName("pattern")
          ? ["record field", P]
          : ["punned field", [null, P[0]!]];
    }
    return ["other", [null, "property"]];
  }
  if (t === "label_name" || t === "instance_variable_name") return ["label", [null, "property"]];
  // (a `let`'s tuple pattern has value_names: `let a, b = …`)
  if (t === "value_pattern" || PATTERNS.has(p.type)) {
    const o = patternOwner(node);
    if (o && o.owner.type === "parameter" && o.field === "pattern") return ["parameter decl", P];
    return ["pattern variable", [null, "property"]];
  }
  // value_name
  if (p.type === "let_binding" && same(p.childForFieldName("pattern"), node)) {
    const params = p.children.some((c) => c?.type === "parameter");
    if (params || isFun(p.childForFieldName("body"))) return ["function decl", F];
    return ["let name", [null, "property"]];
  }
  if (p.type === "value_specification" || p.type === "external")
    return ["val decl", p.childForFieldName("type")?.type === "function_type" ? F : [null]];
  if (
    p.type === "value_path" &&
    g?.type === "application_expression" &&
    same(g.childForFieldName("function"), p)
  )
    return ["call", F];
  return ["other", [null, "property"]];
}

// ---- OCaml's scopes, for the parameters' uses: a function's parameters bind in it (`let f x =`,
// `fun x ->`, a method, a class), `let … in` binds its names in the expression after `in` (a
// `let rec`'s in its own bindings too), a match case's pattern in the case, a `for`'s variable in
// the loop. Item-level `let`s bind for the items after them (no parameter is visible there).

const SCOPES: ScopeRules = {
  names: new Set(["value_name", "value_pattern"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    const t = node.type;
    if (t === "let_binding" || t === "fun_expression") return "function";
    if (t === "method_definition" || t === "class_binding") return "function";
    if (t === "let_expression" || t === "match_case" || t === "for_expression") return "block";
    if (t === "object_expression" || t === "structure" || t === "let_module_expression")
      return "block";
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    // a `let`'s name (or pattern): in the scope around its binding, after the definition (a
    // `let rec`'s at once)
    const letOf = (owner: Step | undefined, index: number): Declaration | undefined => {
      if (owner?.type !== "let_binding" || path[index]!.field !== "pattern") return undefined;
      const def = path[index - 2];
      const rec = def?.node.children.some((c) => c?.type === "rec");
      return rec ? { out: 1 } : { out: 1, after: def!.node };
    };
    if (id.type === "value_name" && !PATTERNS.has(p.type)) return letOf(p, path.length - 1);
    // value_pattern
    let a = path.length - 1;
    while (a > 0 && PATTERNS.has(path[a - 1]!.type)) {
      const f = path[a]!.field;
      if (path[a - 1]!.type === "typed_pattern" && f === "type") return undefined;
      a--;
    }
    const owner = path[a - 1];
    if (!owner) return undefined;
    const l = letOf(owner, a);
    if (l) return l;
    if (owner.type === "match_case" || owner.type === "for_expression") return true;
    if (owner.type === "object_expression") return true;
    return undefined;
  },
  ignore(path) {
    const p = up(path)!.type;
    return p === "value_specification" || p === "external";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "OCaml",
  reference: `tree-sitter-ocaml ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("ocaml")).map((file) => ({ file, language: "ocaml" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("ocaml", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = labelTree(tree, NAMES, (path) =>
        path.at(-1)!.node.startIndex < path.at(-1)!.node.endIndex
          ? kind(path.at(-1)!.node)
          : undefined,
      );
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    const wasm = await releaseWasm("ocaml", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "ocaml") };
  },
  rows: [
    "module",
    "constructor",
    "class",
    "type decl",
    "type use",
    "function decl",
    "val decl",
    "method decl",
    "call",
    "method call",
    "field decl",
    "record field",
    "punned field",
    "field read",
    "parameter decl",
    "parameter use",
    "pattern variable",
    "let name",
    "label",
    "attribute",
    "other",
  ],
  thresholds: {
    module: 0.99,
    "type decl": 0.99,
    "type use": 0.99,
    "function decl": 0.99,
    "val decl": 0.95,
    // (an application whose function ends its line is left plain)
    call: 0.95,
    "field decl": 0.95,
    "record field": 0.95,
    "field read": 0.99,
    "parameter decl": 0.99,
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision (the misses are
    // toplevel transcripts' output, `- : int = 3`, and Makefiles in RosettaCode's files)
    other: 0.98,
  },
};

export default language;
