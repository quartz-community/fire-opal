// Haskell, labelled by tree-sitter-haskell's syntax tree (a pinned release): each name's row is
// what the tree says it is (a function's definition or signature, a call, a record's field, a
// parameter, a pattern's variable, a type variable, …), and the colour it should have is the one
// Opal gives that kind in OCaml and JavaScript: functions and calls the function colour,
// parameters and fields the property colour. nvim-treesitter's highlight query over the same tree
// is scored too, for comparison with an editor.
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
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v0.24.1";
const SHA256 = "ea89cb1199b1ca2102e273b27239e795baff17248128a9bcd3c3825ac17d8cc0";

const F = ["function"];
const P = ["property"];

/** Nodes a pattern is made of (looking up from a name to what the pattern belongs to). */
const PATTERNS = new Set([
  "patterns",
  "parens",
  "tuple",
  "unboxed_tuple",
  "list",
  "infix",
  "apply",
  "as",
  "strict",
  "irrefutable",
  "record",
  "field_pattern",
  "signature",
  "view_pattern",
  "negation",
]);

/** Nodes (and the fields of a node) whose names are types'. */
const TYPES = new Set([
  "type_params",
  "type_patterns",
  "quantified_variables",
  "data_constructors",
  "gadt_constructors",
  "deriving",
  "type_family",
  "type_synomym",
  "type_instance",
  "kind_signature",
  "fundeps",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** What a pattern's name belongs to, and in which of its fields (or undefined: no pattern). */
function patternOwner(path: Step[]): { owner: Step; field: string | null; via: Step } | undefined {
  for (let k = path.length - 1; k > 0; k--) {
    const step = path[k]!;
    const parent = path[k - 1]!;
    if (PATTERNS.has(parent.type)) {
      // an expression's parts: `f x` (apply), `(x)`, … are patterns only under a pattern
      if (parent.type === "signature" && step.field !== "pattern") return undefined;
      if (parent.type === "view_pattern" && step.field !== "pattern") return undefined;
      if (parent.type === "field_pattern" && step.field !== "pattern") return undefined;
      continue;
    }
    return { owner: parent, field: step.field, via: step };
  }
  return undefined;
}

/** Whether a pattern's name is a function's or a lambda's parameter. */
function parameter(path: Step[]): boolean | undefined {
  const o = patternOwner(path);
  if (!o) return undefined;
  const t = o.owner.type;
  if (t === "function")
    return o.field !== "name" && o.field !== "match" && o.field !== "binds" ? true : undefined;
  if (t === "lambda") return o.field === "patterns" ? true : undefined;
  if (
    (t === "alternative" ||
      t === "generator" ||
      t === "pattern_guard" ||
      t === "bind" ||
      t === "let") &&
    o.field === "pattern"
  )
    return false;
  return undefined;
}

/** A type with its `forall`s and contexts taken off. */
function bareType(n: Node | null): Node | null {
  while (n && (n.type === "forall" || n.type === "context" || n.type === "implicit_parameter"))
    n = n.childForFieldName("type");
  return n;
}

/** The names a block's signatures give a function's type. */
const functionSigs = new WeakMap<object, Set<string>>();
function sigs(block: Node): Set<string> {
  const key = block as unknown as object;
  let s = functionSigs.get(key);
  if (s) return s;
  s = new Set();
  for (const c of block.namedChildren) {
    if (c?.type !== "signature") continue;
    if (bareType(c.childForFieldName("type"))?.type !== "function") continue;
    const name = c.childForFieldName("name");
    if (name) s.add(name.text);
    for (const v of c.childForFieldName("names")?.namedChildren ?? []) if (v) s.add(v.text);
  }
  functionSigs.set(key, s);
  return s;
}

/** The name's row, and the colours it may have. */
function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const node = path.at(-1)!.node;
  const p = node.parent!;
  if (node.type === "module_id") {
    // a qualified value's module (`M.f`): a part of its name
    const q = p.parent;
    return p.type === "module" &&
      q?.type === "qualified" &&
      q.childForFieldName("id")?.type === "variable"
      ? ["qualifier", [null, "function"]]
      : undefined;
  }
  for (let k = path.length - 2; k >= 0; k--) {
    const s = path[k]!;
    if (s.type === "exports" || s.type === "import" || s.type === "header")
      return ["export or import", [null]];
    if (s.type === "pragma" || s.type === "quasiquote" || s.type === "splice")
      return ["other", [null, "function", "property"]];
  }
  if (p.type === "field_name") {
    const g = p.parent!;
    if (g.type === "field") return ["field decl", P];
    if (g.type === "field_update") return ["record field", P];
    if (g.type === "field_pattern")
      return g.childForFieldName("pattern")
        ? ["record field", P]
        : parameter(path.slice(0, -2)) // (a punned field: a name it binds too)
          ? ["parameter decl", P]
          : ["punned field", [null, "property"]];
    return ["field read", [null, "function", "property"]];
  }
  if (p.type === "infix_id") return ["infix operator", [null, "operator"]];
  for (let k = path.length - 1; k > 0; k--) {
    const s = path[k]!;
    const parent = path[k - 1]!;
    if (TYPES.has(parent.type) || s.field === "type" || s.field === "context" || s.field === "kind")
      return ["type variable", [null]];
    if (parent.type === "class" || parent.type === "instance") {
      if (s.field !== "declarations") return ["type variable", [null]];
      break;
    }
    if (parent.type === "data_type" || parent.type === "newtype") return ["type variable", [null]];
  }
  if (p.type === "signature" || (p.type === "binding_list" && p.parent?.type === "signature")) {
    const sig = p.type === "signature" ? p : p.parent!;
    if (!sig.childForFieldName("pattern") && !sig.childForFieldName("expression"))
      return bareType(sig.childForFieldName("type"))?.type === "function"
        ? ["signature", F]
        : ["signature (value)", [null]];
  }
  if (p.type === "function" && same(p.childForFieldName("name"), node)) return ["function decl", F];
  if (p.type === "bind" && same(p.childForFieldName("name"), node)) {
    const body = p.childForFieldName("match")?.childForFieldName("expression");
    const fn = body?.type === "lambda" || (p.parent ? sigs(p.parent).has(node.text) : false);
    return fn ? ["bind (function)", F] : ["bind", [null]];
  }
  const param = parameter(path);
  if (param === true) return ["parameter decl", P];
  if (param === false) return ["pattern variable", [null, "property"]];
  // a call: the function of an application (`f x`, `M.f x`)
  const target = p.type === "qualified" ? p : node;
  const g = target.parent;
  if (g?.type === "apply" && same(g.childForFieldName("function"), target)) return ["call", F];
  if (p.type === "qualified") return ["qualified", [null, "function"]];
  return ["other", [null]];
}

// ---- Haskell's scopes, for the parameters' uses: a function's parameters (and its `where`'s
// names) are visible in all of its equation, a lambda's in its body, a case alternative's
// pattern in the alternative, `let`'s names in the `let`, a `do`'s `x <-` in the statements
// after it, a generator's in the qualifiers after it. (Names a `where` or a generator binds after
// a use are seen from there on only: an in-order walk.)

const SCOPES: ScopeRules = {
  names: new Set(["variable"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    const t = node.type;
    if (t === "function" || t === "lambda" || t === "bind") return "function";
    if (t === "alternative" || t === "let_in" || t === "do" || t === "list_comprehension")
      return "block";
    if (t === "match") return "block";
    return undefined;
  },
  declares(path) {
    const node = path.at(-1)!.node;
    const p = up(path)!;
    if ((p.type === "function" || p.type === "bind") && path.at(-1)!.field === "name")
      return { out: 1 };
    const o = patternOwner(path);
    if (!o) return undefined;
    const t = o.owner.type;
    if (o.field !== "pattern") return undefined;
    if (t === "alternative") return true;
    if (t === "bind") {
      // a statement's `x <- e` (after it); a binding's pattern `(a, b) = e`
      const stmt = o.owner.node.parent?.type === "do" || o.owner.node.parent?.type === "statement";
      return stmt ? { after: o.owner.node } : { out: 1 };
    }
    if (t === "generator" || t === "pattern_guard") return { after: o.owner.node };
    if (t === "let") return true;
    void node;
    return undefined;
  },
  ignore(path) {
    const p = up(path)!.type;
    if (p === "field_name" || p === "qualified" || p === "infix_id") return true;
    if ((p === "signature" && path.at(-1)!.field === "name") || p === "binding_list") return true;
    for (let k = path.length - 1; k > 0; k--) {
      const s = path[k]!;
      const parent = path[k - 1]!;
      if (TYPES.has(parent.type) || s.field === "type" || s.field === "context") return true;
      if (parent.type === "exports" || parent.type === "import") return true;
    }
    return false;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const NAMES = new Set(["variable", "module_id"]);

const language: OracleLanguage = {
  name: "Haskell",
  reference: `tree-sitter-haskell ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("haskell")).map((file) => ({ file, language: "haskell" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("haskell", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = labelTree(tree, NAMES, (path) =>
        path.at(-1)!.node.startIndex < path.at(-1)!.node.endIndex ? kind(path) : undefined,
      );
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    const wasm = await releaseWasm("haskell", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "haskell") };
  },
  rows: [
    "function decl",
    "signature",
    "signature (value)",
    "bind (function)",
    "bind",
    "call",
    "qualifier",
    "qualified",
    "field decl",
    "record field",
    "punned field",
    "field read",
    "parameter decl",
    "parameter use",
    "pattern variable",
    "type variable",
    "infix operator",
    "export or import",
    "other",
  ],
  thresholds: {
    "function decl": 0.99,
    signature: 0.99,
    "bind (function)": 0.99,
    // (an application whose arguments a TemplateHaskell quote or a view pattern holds stays plain)
    call: 0.98,
    "field decl": 0.99,
    "record field": 0.99,
    "field read": 0.99,
    "parameter decl": 0.99,
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "signature (value)": 0.99,
    bind: 0.99,
    "pattern variable": 0.99,
    "type variable": 0.99,
    "export or import": 0.99,
    other: 0.99,
  },
};

export default language;
