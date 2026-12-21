// Julia, labelled by tree-sitter-julia's syntax tree (a pinned release of tree-sitter's grammar):
// each identifier's row is what the tree says it is (a call, a parameter, a type annotation, a
// field read, a keyword argument, …), and the colour it should have is the one Opal gives that
// kind in JavaScript and Python: calls, types and field reads the function colour (`function`,
// `class-name`, `property-access`), parameters, keyword arguments and fields the property colour.
// The grammar's tree has no parameter nodes: a definition's signature is a call (`f(x::T, y=1)`),
// so the labeller finds them from where the call is. nvim-treesitter's highlight query over the
// same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v0.25.0";
const SHA256 = "b20da9dc7d7334e2cae034ca4974dd09c94be8c0a524df1fc194b545bc2f49f5";
const wasm = () => releaseWasm("julia", TAG, SHA256);

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;
const first = (n: Node) => n.namedChild(0);
const last = (n: Node) => n.namedChild(n.namedChildCount - 1);

/** A call that is a definition's signature: `function f(…)`, `f(…) = …`, `macro m(…)`. */
function definition(call: Node): boolean {
  let n = call;
  // `f(…)::T`, `f(…) where T`
  while (
    (n.parent?.type === "typed_expression" || n.parent?.type === "where_expression") &&
    same(first(n.parent), n)
  )
    n = n.parent;
  const p = n.parent;
  if (!p) return false;
  if (p.type === "signature") return true;
  return (
    p.type === "assignment" &&
    same(first(p), n) &&
    p.children.some((c) => c?.type === "operator" && c.text === "=")
  );
}

/** The names a parameter node declares: `x`, `x::T`, `x = 1`, `x...`, `(a, b)`. */
function parameterNames(node: Node | null, out: Node[]): void {
  if (!node) return;
  switch (node.type) {
    case "identifier":
      out.push(node);
      return;
    case "typed_expression":
    case "splat_expression":
    case "assignment":
    case "optional_expression":
      parameterNames(first(node), out);
      return;
    case "tuple_expression":
    case "parenthesized_expression":
    case "argument_list":
      for (const c of node.namedChildren) parameterNames(c, out);
      return;
  }
}

/** Every parameter name in a file (by start), from definitions, arrows and `do` blocks. */
function parametersOf(root: Node): Set<number> {
  const out: Node[] = [];
  const cursor = root.walk();
  let done = false;
  while (!done) {
    const n = cursor.currentNode;
    if (n.type === "call_expression" && definition(n)) {
      const args = n.namedChildren.find((c) => c?.type === "argument_list");
      if (args) for (const a of args.namedChildren) parameterNames(a, out);
      // `(f::F)(x) = …`: a functor's object is a parameter too
      const object = first(n);
      if (object?.type === "parenthesized_expression") parameterNames(first(object), out);
    } else if (n.type === "arrow_function_expression") {
      parameterNames(first(n), out);
    } else if (n.type === "do_clause") {
      for (const c of n.namedChildren) if (c?.type !== "block") parameterNames(c, out);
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
  return new Set(out.map((n) => n.startIndex));
}

/** Whether a node is in a type's place: after `::`, in `{…}` of a type, `where`, `<:`. */
function inType(node: Node): boolean {
  const p = node.parent;
  if (!p) return false;
  switch (p.type) {
    case "typed_expression":
      return same(last(p), node) && !same(first(p), node);
    case "unary_typed_expression":
      return same(last(p), node);
    case "parametrized_type_expression":
      return true;
    case "curly_expression":
      return (
        p.parent?.type === "parametrized_type_expression" || p.parent?.type === "where_expression"
      );
    case "where_expression":
      return !same(first(p), node);
    case "binary_expression": {
      // `T <: S`: `S`; `T` in a type's parameters, `where` or a type's definition (else a
      // variable that holds a type: `if t <: Number`)
      const op = p.children.find((c) => c?.type === "operator")?.text;
      if (op !== "<:" && op !== ">:") return false;
      if (!same(first(p), node)) return true;
      const g = p.parent?.type;
      return g === "curly_expression" || g === "where_expression" || g === "type_head";
    }
    case "unary_expression": {
      const op = p.children.find((c) => c?.type === "operator")?.text;
      return op === "<:" || op === ">:";
    }
    case "field_expression":
      return same(last(p), node) && inType(p);
    case "type_head":
      return true;
  }
  return false;
}

/** Whether a node is a type's name in its definition (`struct P{T} <: A`: `P`). */
function typeDecl(node: Node): boolean {
  let n = node;
  if (n.parent?.type === "parametrized_type_expression" && same(first(n.parent), n)) n = n.parent;
  if (n.parent?.type === "binary_expression" && same(first(n.parent), n)) n = n.parent;
  return n.parent?.type === "type_head";
}

/** The callee a call has: `f(…)`, `a.f(…)`, `f.(…)`. */
const callee = (call: Node) => first(call);

/** The identifier's row, and the colours it may have. */
function kind(node: Node, params: Set<number>): [string, Array<string | null>] {
  const p = node.parent!;
  if (p.type === "macro_identifier") return ["macro", F];
  if (p.type === "quote_expression") return ["symbol", [null]];
  if (params.has(node.startIndex)) return ["parameter decl", P];
  if (typeDecl(node)) return ["type decl", F];
  if (inType(node)) return ["type", F];
  // a call's callee, or the last name of a dotted callee
  let c: Node = node;
  if (p.type === "field_expression") {
    if (!same(last(p), node)) return ["other", [null, "property"]];
    c = p;
  }
  const g = c.parent;
  if (
    g &&
    (g.type === "call_expression" || g.type === "broadcast_call_expression") &&
    same(callee(g), c)
  ) {
    if (g.type === "call_expression" && definition(g)) return ["function decl", F];
    return [c === node ? "call" : "method call", F];
  }
  if (p.type === "signature") return ["function decl", F];
  if (c !== node) return ["field read", ["function", "property"]];
  // `f(x; k = 1)`, `@m(k = 1)`: a keyword argument; `(a = 1, b = 2)`: a named tuple's key
  if (p.type === "assignment" && same(first(p), node)) {
    const g = p.parent;
    if (
      g?.type === "argument_list" &&
      g.parent &&
      (g.parent.type === "call_expression" ||
        g.parent.type === "broadcast_call_expression" ||
        g.parent.type === "macrocall_expression")
    )
      return ["keyword argument", P];
    if (g?.type === "tuple_expression") return ["named tuple key", [null, "property"]];
  }
  // a struct's field: `x`, `x::T`, `x::T = 1`, `const x::T`
  let f: Node = node;
  if (
    (f.parent?.type === "typed_expression" || f.parent?.type === "assignment") &&
    same(first(f.parent), f)
  )
    f = f.parent;
  if (f.parent?.type === "assignment" && same(first(f.parent), f)) f = f.parent;
  if (f.parent?.type === "const_statement") f = f.parent;
  if (f.parent?.type === "block" && f.parent.parent?.type === "struct_definition")
    return ["field decl", P];
  // any other name (a variable, a module, a loop variable): no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- Julia's scopes, for the parameters' uses: functions (definitions, arrows, `do` blocks)
// see the names around them; loops, `let`, comprehensions and `catch` make new variables.
// `x = …` assigns a visible `x` (a parameter around a closure too): only `local x`, a loop's
// variables, `let x = …` (after its binding: the `x` on the right is the one around it), a
// comprehension's and `catch e` make one.

/** A short definition `f(x) = …`: its assignment. */
const shortDefinition = (node: Node) => {
  if (node.type !== "assignment") return false;
  let n = first(node);
  while (n && (n.type === "typed_expression" || n.type === "where_expression")) n = first(n);
  return n?.type === "call_expression" && definition(n);
};

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    switch (node.type) {
      case "function_definition":
      case "macro_definition":
      case "arrow_function_expression":
      case "do_clause":
        return "function";
      case "for_statement":
      case "while_statement":
      case "let_statement":
      case "catch_clause":
      case "comprehension_expression":
      case "generator":
      case "struct_definition":
        return "block";
    }
    return shortDefinition(node) ? "function" : undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path);
    if (!p) return undefined;
    // `local x`, `local x = 1`, `local x::T`
    let k = 0;
    while (
      up(path, k) &&
      (up(path, k)!.type === "assignment" ||
        up(path, k)!.type === "typed_expression" ||
        up(path, k)!.type === "tuple_expression") &&
      same(first(up(path, k)!.node), path.at(-1 - k)!.node)
    )
      k++;
    if (up(path, k)?.type === "local_statement") return true;
    // a loop's (or a comprehension's) variables
    for (let j = 0; j < 3; j++) {
      const s = up(path, j);
      if (!s) break;
      if (s.type === "for_binding")
        return same(first(s.node), path.at(-1 - j)!.node) ? true : undefined;
      if (s.type !== "tuple_expression" && s.type !== "typed_expression") break;
    }
    if (p.type === "catch_clause") return true;
    if (p.type === "assignment" && same(first(p.node), id.node)) {
      if (up(path, 1)?.type === "let_statement") return { after: p.node };
      return { after: p.node, reuse: "visible" };
    }
    if (p.type === "let_statement") return true;
    return undefined;
  },
  ignore(path) {
    const id = path.at(-1)!.node;
    const p = up(path)!;
    if (p.type === "field_expression" && !same(first(p.node), id)) return true;
    return p.type === "quote_expression" || p.type === "macro_identifier";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Julia",
  reference: `tree-sitter-julia ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("julia")).map((file) => ({ file, language: "julia" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const params = parametersOf(tree.rootNode);
      const out: Label[] = [];
      const cursor = tree.walk();
      // every identifier (iteratively: deep trees overflow a recursion)
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        if (n.type === "identifier" && n.parent) {
          const [row, expect] = kind(n, params);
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "julia") };
  },
  rows: [
    "function decl",
    "call",
    "method call",
    "macro",
    "field read",
    "type decl",
    "type",
    "parameter decl",
    "keyword argument",
    "field decl",
    "parameter use",
    "named tuple key",
    "symbol",
    "other",
  ],
  thresholds: {
    // (the misses are names Prism split: `2x`, `approxπ`, `$x`; and code in files the grammar
    // can't parse, whose labels are off)
    "function decl": 0.98,
    call: 0.99,
    "method call": 0.99,
    macro: 0.98,
    "field read": 0.98,
    "type decl": 0.98,
    type: 0.99,
    "parameter decl": 0.98,
    "keyword argument": 0.99,
    "field decl": 0.97,
    "parameter use": 0.98,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "named tuple key": 0.99,
    symbol: 0.99,
    other: 0.99,
  },
};

export default language;
