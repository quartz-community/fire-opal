// F#, labelled by tree-sitter-fsharp's syntax tree (ionide's grammar, a pinned release): each
// name's row is what the tree says it is (a type, a module, a union case, a function's or a
// member's definition, a call, a field, a parameter, …), and the colour it should have is the one
// Opal gives that kind in OCaml and JavaScript: types, modules, union cases, functions and calls
// the function colour (`class-name`, `function`), parameters and fields the property colour,
// members read either. nvim-treesitter's highlight query over the same tree is scored too, for
// comparison with an editor. (The grammar can't parse a fifth of RosettaCode's files: names in an
// `ERROR` are left out.)
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import {
  type Label,
  labelTree,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  pinned,
  type Step,
} from "./lib";
import { type Declaration, type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "0.3.13";
const SHA256 = "31e2c3fbe50f124ca1b56cf9ce6ae2313a44f34aca1be74b1aa659aed4b44f4c";
const wasm = () =>
  pinned(
    `https://github.com/ionide/tree-sitter-fsharp/releases/download/${TAG}/tree-sitter-fsharp.wasm`,
    `tree-sitter/tree-sitter-fsharp-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];

/** Nodes of a type (a name in one is a type). */
const TYPES = new Set([
  "simple_type",
  "generic_type",
  "postfix_type",
  "atomic_type",
  "function_type",
  "compound_type",
  "list_type",
  "type_argument",
  "type_argument_defn",
  "static_type",
  "constrained_type",
  "flexible_type",
  "anon_record_type",
  "paren_type",
]);

/** Nodes a pattern is made of (looking up from a name to what the pattern belongs to). */
const PATTERNS = new Set([
  "identifier_pattern",
  "long_identifier_or_op",
  "long_identifier",
  "typed_pattern",
  "paren_pattern",
  "repeat_pattern",
  "cons_pattern",
  "list_pattern",
  "array_pattern",
  "record_pattern",
  "field_pattern",
  "as_pattern",
  "optional_pattern",
  "disjunct_pattern",
  "conjunct_pattern",
  "attribute_pattern",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/**
 * A pattern's name: the node its pattern belongs to (argument_patterns, value_declaration_left, a
 * rule, …) and the pattern's top node, or undefined for a name that binds nothing (a union case
 * `Some x`, a record pattern's field, a type, a path) or that is no pattern's (an expression's).
 */
function patternOwner(node: Node): { owner: Node; top: Node } | undefined {
  let n: Node = node;
  for (let p = node.parent; p; n = p, p = p.parent) {
    if (!PATTERNS.has(p.type)) {
      // an expression's name is a long_identifier_or_op of its own
      const bare = n.type === "long_identifier_or_op" || n.type === "long_identifier";
      if (bare && p.type !== "argument_patterns" && p.type !== "value_declaration_left")
        return undefined;
      if (p.type === "rule" && !same(p.childForFieldName("pattern"), n)) return undefined;
      if (p.type === "method_or_prop_defn" && !same(p.childForFieldName("args"), n))
        return undefined;
      if (p.type === "for_expression" && !same(p.namedChild(0), n)) return undefined;
      return { owner: p, top: n };
    }
    if (p.type === "long_identifier" && p.namedChildCount > 1) return undefined;
    // `Some x`: the case; `{ X = a }`: the field
    if (
      (p.type === "identifier_pattern" || p.type === "field_pattern") &&
      p.namedChildCount > 1 &&
      same(p.namedChild(0), n)
    )
      return undefined;
    if (p.type === "typed_pattern" && !same(p.namedChild(0), n)) return undefined;
  }
  return undefined;
}

/** Nodes whose patterns are a function's parameters. */
const PARAMETERS = new Set(["argument_patterns", "primary_constr_args", "method_or_prop_defn"]);

/** The name's row, and the colours it may have. */
function kind(path: Step[]): [string, Array<string | null>] {
  const node = path.at(-1)!.node;
  const p = node.parent!;
  const g = p.parent;
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "attribute" || n.type === "attributes")
      return ["attribute", [null, "property", "function"]];
    if (n.type === "file") break;
  }
  if (p.type === "type_name") return ["type decl", F];
  if (TYPES.has(p.type) || (p.type === "long_identifier" && g && TYPES.has(g.type)))
    return ["type use", F];
  if (p.type === "union_type_case") return ["union case", F];
  if (p.type === "union_type_field") return ["field decl", P];
  if (p.type === "record_field" && same(p.namedChild(0), node)) return ["field decl", P];
  if (p.type === "long_identifier" && g?.type === "field_initializer") return ["record field", P];
  if (p.type === "function_declaration_left" && same(p.namedChild(0), node))
    return ["function decl", F];
  if (p.type === "property_or_ident") {
    if (same(p.childForFieldName("instance"), node)) return ["self", P];
    const defn = g;
    const args = defn?.type === "method_or_prop_defn" && !!defn.childForFieldName("args");
    return ["member decl", args ? F : [...F, ...P]];
  }
  if (p.type === "member_signature" && same(p.namedChild(0), node)) return ["member decl", F];
  if (
    p.type === "long_identifier" &&
    (g?.type === "import_decl" || g?.type === "named_module" || g?.type === "namespace")
  )
    return ["module", F];
  if (p.type === "module_defn") return ["module", F];
  // `let f = fun x -> …`, `let f = function …`: a function
  if (p.type === "long_identifier_or_op" && g?.type === "identifier_pattern") {
    const left = g.parent;
    const body =
      left?.type === "value_declaration_left" ? left.parent?.childForFieldName("body") : null;
    if (
      g.namedChildCount === 1 &&
      (body?.type === "fun_expression" || body?.type === "function_expression")
    )
      return ["function decl", F];
  }
  // a pattern's name: a parameter, a name it binds, or a case
  if (PATTERNS.has(p.type) && !(p.type === "long_identifier" && p.namedChildCount > 1)) {
    const o = patternOwner(node);
    if (o && PARAMETERS.has(o.owner.type)) return ["parameter decl", P];
    if (o) return ["pattern variable", [null, "property"]];
    // a union case in a pattern (`Some x`, `None`)
    let n: Node | null = p;
    while (n && (n.type === "long_identifier_or_op" || n.type === "long_identifier")) n = n.parent;
    if (n && PATTERNS.has(n.type)) return ["case pattern", [null, "function"]];
  }
  // a path: `a.b.c` (a value's members), `List.map` (a module's)
  const lid = p.type === "long_identifier" ? p : undefined;
  if (lid && lid.namedChildCount > 1) {
    const last = same(lid.namedChild(lid.namedChildCount - 1), node);
    const head = lid.namedChild(0)!;
    const value = /^[\p{Ll}_]/u.test(head.text);
    const lop = lid.parent;
    const called =
      lop?.type === "long_identifier_or_op" &&
      lop.parent?.type === "application_expression" &&
      same(lop.parent.namedChild(0), lop);
    if (last && called) return ["call", F];
    if (same(head, node))
      return value ? ["other", [null, "property"]] : ["qualifier", [null, "function"]];
    if (value) return ["member read", ["function", "property"]];
    return ["qualified", [null, "function", "property"]];
  }
  // `n.Controls.AddRange(…)`: a long_identifier_or_op of a value's long_identifier and a member
  if (p.type === "long_identifier_or_op" && p.namedChildCount > 1 && !same(p.namedChild(0), node)) {
    const value = /^[\p{Ll}_]/u.test(p.namedChild(0)!.text);
    return value
      ? ["member read", ["function", "property"]]
      : ["qualified", [null, "function", "property"]];
  }
  if (
    p.type === "long_identifier_or_op" &&
    g?.type === "application_expression" &&
    same(g.namedChild(0), p)
  )
    return ["call", F];
  if (
    p.type === "long_identifier_or_op" &&
    g?.type === "dot_expression" &&
    same(g.childForFieldName("field"), p)
  )
    return ["member read", ["function", "property"]];
  return ["other", [null, "property"]];
}

// ---- F#'s scopes, for the parameters' uses: a function's parameters bind in it (`let f x =`,
// `fun x ->`, a member, a class's primary constructor in its members), a `let` binds its names in
// the code after it (`in`, or the lines after it in its block), a match rule's pattern in the
// rule, a `for`'s pattern in the loop.

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl", "self"]),
  uses: { other: "parameter use" },
  scope(node) {
    const t = node.type;
    if (t === "function_or_value_defn" || t === "fun_expression") return "function";
    if (t === "method_or_prop_defn" || t === "anon_type_defn") return "function";
    if (t === "declaration_expression" || t === "rule" || t === "for_expression") return "block";
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    // a function's name: around its definition, after it (a `let rec`'s at once)
    if (p.type === "function_declaration_left" && same(p.node.namedChild(0), id.node)) {
      const defn = up(path, 1)!.node;
      const rec = defn.parent?.children.some((c) => c?.type === "rec") ?? false;
      return rec ? { out: 1 } : ({ out: 1, after: defn } as Declaration);
    }
    if (!/^[\p{Ll}_]/u.test(id.node.text)) return undefined;
    let a = path.length - 1;
    while (a > 0 && PATTERNS.has(path[a - 1]!.type)) a--;
    const owner = path[a - 1];
    const o = patternOwner(id.node);
    if (!owner || !o || o.owner.id !== owner.node.id) return undefined;
    if (owner.type === "value_declaration_left") {
      const defn = path[a - 2]!.node;
      return { out: 1, after: defn };
    }
    if (owner.type === "rule" || owner.type === "for_expression") return true;
    return undefined;
  },
  ignore(path) {
    // a member of a value (`a.b`: `b`), a module's (`M.x`)
    const p = up(path)!;
    if (
      p.type === "long_identifier" &&
      p.node.namedChildCount > 1 &&
      !same(p.node.namedChild(0), path.at(-1)!.node)
    )
      return true;
    return p.type === "field_initializer" || p.type === "type_name";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "F#",
  reference: `tree-sitter-fsharp ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("fsharp")).map((file) => ({ file, language: "fsharp" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = labelTree(tree, SCOPES.names, (path) => {
        const n = path.at(-1)!.node;
        // (`_`: no name)
        if (n.startIndex === n.endIndex || n.text === "_") return undefined;
        return kind(path);
      });
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "fsharp") };
  },
  rows: [
    "module",
    "type decl",
    "type use",
    "union case",
    "function decl",
    "member decl",
    "self",
    "call",
    "field decl",
    "record field",
    "member read",
    "qualifier",
    "qualified",
    "parameter decl",
    "parameter use",
    "pattern variable",
    "case pattern",
    "attribute",
    "other",
  ],
  thresholds: {
    module: 0.99,
    "type use": 0.85,
    "union case": 0.95,
    "function decl": 0.99,
    self: 0.95,
    // (an application whose function ends its line, or comes after `|>` in golfed code, is
    // left plain)
    call: 0.95,
    "field decl": 0.95,
    // (Prism takes `f {` for a computation expression: its fields are code)
    "record field": 0.85,
    "member read": 0.9,
    "parameter decl": 0.97,
    // (a name a pattern or a `let` binds makes a parameter plain for the rest of its function)
    "parameter use": 0.9,
    "pattern variable": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision. The misses are
    // applications tree-sitter-fsharp parses as infix expressions (`x |> printfn "%d"`,
    // `n * fact (n - 1)`), FSI transcripts and Makefiles in RosettaCode's files
    other: 0.93,
  },
};

export default language;
